import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';

export const runtime = 'nodejs';
export const revalidate = 0;
export const dynamic = 'force-dynamic';

export async function GET() {
  const db = getDb();
  try {
    // Last successful poll + last poll attempt
    const [statsRaw] = (await db.execute(sql`
      WITH last_hour AS (
        SELECT * FROM system_events
        WHERE at > now() - interval '1 hour'
          AND kind IN ('poll_ok', 'poll_fail')
      )
      SELECT
        (SELECT max(at) FROM system_events WHERE kind = 'poll_ok') AS last_ok_at,
        (SELECT max(at) FROM system_events WHERE kind IN ('poll_ok','poll_fail')) AS last_attempt_at,
        (SELECT count(*) FROM last_hour WHERE kind = 'poll_ok')::int AS ok_1h,
        (SELECT count(*) FROM last_hour)::int AS total_1h,
        (SELECT count(*) FROM last_hour WHERE kind = 'poll_fail')::int AS fail_1h
    `)) as unknown as Array<{
      last_ok_at: string | null;
      last_attempt_at: string | null;
      ok_1h: number;
      total_1h: number;
      fail_1h: number;
    }>;

    // Consecutive failures since last success
    const [consec] = (await db.execute(sql`
      SELECT count(*)::int AS n
      FROM system_events
      WHERE kind = 'poll_fail'
        AND at > COALESCE((SELECT max(at) FROM system_events WHERE kind = 'poll_ok'), '1970-01-01'::timestamptz)
    `)) as unknown as Array<{ n: number }>;

    // Backfill status
    const [bf] = (await db.execute(sql`
      SELECT value FROM kv WHERE key = 'backfill:status'
    `)) as unknown as Array<{ value: { status: string; meta?: unknown } }>;

    // Total events for sanity
    const [count] = (await db.execute(sql`
      SELECT count(*)::int AS n FROM earthquakes
    `)) as unknown as Array<{ n: number }>;

    const lastOk = statsRaw?.last_ok_at ? new Date(statsRaw.last_ok_at) : null;
    const ageMs = lastOk ? Date.now() - lastOk.getTime() : null;
    const successRate =
      statsRaw && statsRaw.total_1h > 0 ? statsRaw.ok_1h / statsRaw.total_1h : null;

    let status: 'green' | 'amber' | 'red' = 'green';
    if (!lastOk || (ageMs !== null && ageMs > 10 * 60_000)) status = 'red';
    else if (ageMs !== null && ageMs > 2 * 60_000) status = 'amber';
    if (successRate !== null && successRate < 0.8) status = 'amber';
    if (successRate !== null && successRate < 0.5) status = 'red';

    return NextResponse.json({
      ok: true,
      status,
      backfill: bf?.value?.status ?? 'pending',
      lastSuccessfulPoll: lastOk?.toISOString() ?? null,
      lastSuccessfulPollAgeSec: ageMs !== null ? Math.round(ageMs / 1000) : null,
      lastAttemptAt: statsRaw?.last_attempt_at ?? null,
      successRateLastHour: successRate,
      pollsLastHour: statsRaw?.total_1h ?? 0,
      failuresLastHour: statsRaw?.fail_1h ?? 0,
      consecutiveFailures: consec?.n ?? 0,
      totalEarthquakes: count?.n ?? 0,
      now: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        status: 'red',
        error: err instanceof Error ? err.message : String(err),
        now: new Date().toISOString(),
      },
      { status: 503 },
    );
  }
}
