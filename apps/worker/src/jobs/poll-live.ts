import { sql } from 'drizzle-orm';
import { getDb, kv as kvTable, systemEvents } from '@kansha/db';
import { fetchUsgs, USGS_HOUR } from '../usgs.js';
import { upsertQuakes } from '../ingest.js';
import { logger } from '../logger.js';
import { getQueues } from '../queues.js';

const KV_KEY = 'usgs:hour:cache';

interface CacheState {
  etag?: string | null;
  lastModified?: string | null;
}

async function readCache(): Promise<CacheState> {
  const db = getDb();
  const rows = await db.execute<{ value: CacheState }>(
    sql`SELECT value FROM kv WHERE key = ${KV_KEY}`,
  );
  return rows[0]?.value ?? {};
}

async function writeCache(s: CacheState): Promise<void> {
  const db = getDb();
  await db.execute(sql`
    INSERT INTO kv (key, value, updated_at)
    VALUES (${KV_KEY}, ${JSON.stringify(s)}::jsonb, now())
    ON CONFLICT (key) DO UPDATE
      SET value = EXCLUDED.value, updated_at = now()
  `);
}

async function logSystemEvent(row: {
  kind: string;
  latencyMs?: number;
  eventsNew?: number;
  eventsUpdated?: number;
  error?: string;
  meta?: unknown;
}) {
  const db = getDb();
  await db.insert(systemEvents).values({
    kind: row.kind,
    latencyMs: row.latencyMs ?? null,
    eventsNew: row.eventsNew ?? null,
    eventsUpdated: row.eventsUpdated ?? null,
    error: row.error ?? null,
    meta: row.meta as never,
  });
}

export async function runPollLive(): Promise<void> {
  const cache = await readCache();
  const result = await fetchUsgs({
    url: USGS_HOUR,
    ifNoneMatch: cache.etag ?? null,
    ifModifiedSince: cache.lastModified ?? null,
    timeoutMs: 10_000,
    retries: 1,
  });

  if (result.status === 304) {
    await logSystemEvent({
      kind: 'poll_ok',
      latencyMs: result.latencyMs,
      eventsNew: 0,
      eventsUpdated: 0,
      meta: { notModified: true },
    });
    logger.debug({ latencyMs: result.latencyMs }, '[poll] not modified');
    return;
  }
  if (result.status === 'error') {
    await logSystemEvent({
      kind: 'poll_fail',
      latencyMs: result.latencyMs,
      error: result.error,
    });
    logger.warn({ error: result.error, latencyMs: result.latencyMs }, '[poll] failed');
    return;
  }

  // Success
  const summary = await upsertQuakes(result.data);
  await writeCache({ etag: result.etag, lastModified: result.lastModified });
  await logSystemEvent({
    kind: 'poll_ok',
    latencyMs: result.latencyMs,
    eventsNew: summary.inserted.length,
    eventsUpdated: summary.updated.length,
    meta: {
      featureCount: result.data.features.length,
      skipped: summary.skipped,
    },
  });

  logger.info(
    {
      latencyMs: result.latencyMs,
      inserted: summary.inserted.length,
      updated: summary.updated.length,
    },
    '[poll] ok',
  );

  // Enqueue alert evaluation for new + revised events.
  if (summary.inserted.length || summary.updated.length) {
    await getQueues().alerts.add(
      'evaluate',
      { newIds: summary.inserted, revisedIds: summary.updated },
      { removeOnComplete: 200, removeOnFail: 100 },
    );
  }
}
