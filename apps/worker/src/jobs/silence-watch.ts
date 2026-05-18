import { sql } from 'drizzle-orm';
import { getDb, alerts as alertsTable } from '@kansha/db';
import { sourceSilenceKey } from '@kansha/shared';
import { logger } from '../logger.js';
import { getQueues } from '../queues.js';

const SILENCE_THRESHOLD_MIN = 10;

export async function checkSourceSilence(): Promise<void> {
  const db = getDb();
  const rows = await db.execute<{ at: Date | null }>(sql`
    SELECT max(at) AS at FROM system_events WHERE kind = 'poll_ok'
  `);
  const lastOk = (rows as unknown as Array<{ at: Date | null }>)[0]?.at ?? null;
  const now = Date.now();
  const ageMs = lastOk ? now - new Date(lastOk).getTime() : Number.POSITIVE_INFINITY;
  const ageMin = Math.floor(ageMs / 60_000);

  if (ageMin < SILENCE_THRESHOLD_MIN) return;

  const key = sourceSilenceKey(now);
  const inserted = await db.execute<{ id: string }>(sql`
    INSERT INTO alerts (kind, severity, eq_id, payload, dedup_key)
    VALUES (
      'source_silence',
      'medium',
      NULL,
      ${JSON.stringify({ ageMin, lastOkAt: lastOk })}::jsonb,
      ${key}
    )
    ON CONFLICT (dedup_key) DO NOTHING
    RETURNING id::text
  `);
  const arr = inserted as unknown as Array<{ id: string }>;
  if (arr.length === 0) return;

  logger.warn({ ageMin }, '[silence] alert recorded');
  await getQueues().tgSend.add(
    'dispatch',
    { alertId: arr[0]!.id, kind: 'source_silence' },
    { removeOnComplete: 100, attempts: 3, backoff: { type: 'exponential', delay: 1000 } },
  );
}
