import { sql } from 'drizzle-orm';
import { getDb, systemEvents } from '@kansha/db';
import { fetchUsgs, USGS_MONTH } from '../usgs.js';
import { upsertQuakes } from '../ingest.js';
import { logger } from '../logger.js';

const KV_KEY = 'backfill:status';

export type BackfillStatus = 'pending' | 'running' | 'done' | 'error';

export async function getBackfillStatus(): Promise<BackfillStatus> {
  const db = getDb();
  const rows = await db.execute<{ value: { status: BackfillStatus } }>(
    sql`SELECT value FROM kv WHERE key = ${KV_KEY}`,
  );
  return rows[0]?.value?.status ?? 'pending';
}

async function setBackfillStatus(status: BackfillStatus, meta?: unknown): Promise<void> {
  const db = getDb();
  const value = JSON.stringify({ status, meta: meta ?? null, at: new Date().toISOString() });
  await db.execute(sql`
    INSERT INTO kv (key, value, updated_at)
    VALUES (${KV_KEY}, ${value}::jsonb, now())
    ON CONFLICT (key) DO UPDATE
      SET value = EXCLUDED.value, updated_at = now()
  `);
}

export async function runBackfill(): Promise<void> {
  const current = await getBackfillStatus();
  if (current === 'done') {
    logger.info('[backfill] already done; skipping');
    return;
  }
  if (current === 'running') {
    logger.warn('[backfill] another run is already marked running; continuing anyway');
  }

  await setBackfillStatus('running');
  const startedAt = Date.now();
  const db = getDb();
  await db.insert(systemEvents).values({ kind: 'backfill_start', meta: {} as never });

  // The all_month feed is large (5-10 MB). Generous timeout, more retries.
  const result = await fetchUsgs({
    url: USGS_MONTH,
    timeoutMs: 30_000,
    retries: 3,
  });

  if (result.status !== 200) {
    await setBackfillStatus('error', { error: 'status' in result ? result.status : 'unknown' });
    await db.insert(systemEvents).values({
      kind: 'backfill_fail',
      latencyMs: 'latencyMs' in result ? result.latencyMs : null,
      error: 'error' in result ? result.error : 'unknown',
    });
    logger.error('[backfill] fetch failed; will retry on next worker boot');
    return;
  }

  logger.info(
    { features: result.data.features.length, latencyMs: result.latencyMs },
    '[backfill] fetched all_month, upserting',
  );

  const summary = await upsertQuakes(result.data);
  const elapsed = Date.now() - startedAt;
  await db.insert(systemEvents).values({
    kind: 'backfill_done',
    latencyMs: elapsed,
    eventsNew: summary.inserted.length,
    eventsUpdated: summary.updated.length,
    meta: {
      featureCount: result.data.features.length,
      skipped: summary.skipped,
    } as never,
  });
  await setBackfillStatus('done', {
    inserted: summary.inserted.length,
    updated: summary.updated.length,
    elapsedMs: elapsed,
  });

  logger.info(
    { inserted: summary.inserted.length, updated: summary.updated.length, elapsedMs: elapsed },
    '[backfill] done',
  );
}
