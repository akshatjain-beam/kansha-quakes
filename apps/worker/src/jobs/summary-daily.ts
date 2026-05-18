import { sql } from 'drizzle-orm';
import { getDb } from '@kansha/db';
import {
  computeRiskScore,
  regionFor,
  summaryKey,
  type RiskEvent,
} from '@kansha/shared';
import { dailySummaryMessage, sendWithRetry, createBot } from '@kansha/telegram';
import { logger } from '../logger.js';

const baseUrl = (process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');

interface ChatRow extends Record<string, unknown> {
  chat_id: number;
  timezone: string;
  summary_hour_local: number;
}

interface QuakeRow extends Record<string, unknown> {
  mag: number | null;
  place: string | null;
  time: Date;
  lat: number;
  lon: number;
}

interface LocationRow extends Record<string, unknown> {
  id: string;
  name: string;
  lat: number;
  lon: number;
  radius_km: number;
}

function bandsFromMags(rows: QuakeRow[]): { label: string; count: number }[] {
  const buckets = [
    { label: '<2', test: (m: number) => m < 2 },
    { label: '2-3', test: (m: number) => m >= 2 && m < 3 },
    { label: '3-4', test: (m: number) => m >= 3 && m < 4 },
    { label: '4-5', test: (m: number) => m >= 4 && m < 5 },
    { label: '5-6', test: (m: number) => m >= 5 && m < 6 },
    { label: '6+', test: (m: number) => m >= 6 },
  ];
  return buckets.map((b) => ({
    label: b.label,
    count: rows.filter((r) => r.mag != null && b.test(r.mag!)).length,
  }));
}

function topRegions(rows: QuakeRow[]): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const region = regionFor(r.lat, r.lon, r.place).name;
    counts.set(region, (counts.get(region) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
}

function isoDate(d: Date, tz: string): string {
  // YYYY-MM-DD in the given tz; fall back to UTC.
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: tz,
    });
    return fmt.format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function localHour(d: Date, tz: string): number {
  try {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      hour12: false,
      timeZone: tz,
    });
    return Number(fmt.format(d));
  } catch {
    return d.getUTCHours();
  }
}

/**
 * Build the summary content for a chat. Pure function: easy to test.
 */
export async function buildSummaryFor(chat: ChatRow): Promise<string> {
  const db = getDb();

  // 24h window (always UTC for the data; chat's timezone affects the "isoDate" key).
  const eq = await db.execute<QuakeRow>(sql`
    SELECT mag, place, time,
           ST_Y(geom::geometry) AS lat,
           ST_X(geom::geometry) AS lon
    FROM earthquakes
    WHERE time > now() - interval '24 hours'
  `);
  const rows = eq as unknown as QuakeRow[];

  // Alerts that fired in the period
  const al = await db.execute<{ kind: string; cnt: number }>(sql`
    SELECT kind, count(*)::int AS cnt
    FROM alerts
    WHERE at > now() - interval '24 hours'
    GROUP BY kind
  `);
  const alertsFired = (al as unknown as Array<{ kind: string; cnt: number }>)
    .map((r) => ({ kind: r.kind, count: r.cnt }));

  // Risk per location (default user; multi-user later)
  const locsRows = await db.execute<LocationRow>(sql`
    SELECT id::text AS id, name, lat, lon, radius_km
    FROM locations
  `);
  const locs = locsRows as unknown as LocationRow[];
  const riskScores: { name: string; score: number }[] = [];
  if (locs.length) {
    const recent = await db.execute<{ mag: number; lat: number; lon: number; t: number }>(sql`
      SELECT mag,
             ST_Y(geom::geometry) AS lat,
             ST_X(geom::geometry) AS lon,
             extract(epoch from time) * 1000 AS t
      FROM earthquakes
      WHERE time > now() - interval '30 days' AND mag IS NOT NULL
    `);
    const events = (recent as unknown as Array<{ mag: number; lat: number; lon: number; t: number }>).map<RiskEvent>(
      (r) => ({ mag: r.mag, lat: r.lat, lon: r.lon, timeMs: Number(r.t) }),
    );
    for (const loc of locs) {
      const r = computeRiskScore(
        { lat: loc.lat, lon: loc.lon },
        loc.radius_km,
        events,
      );
      riskScores.push({ name: loc.name, score: r.score });
    }
  }

  // System health
  const sh = await db.execute<{
    success: number;
    total: number;
    failures: number;
    silence: number;
  }>(sql`
    SELECT
      sum(CASE WHEN kind = 'poll_ok' THEN 1 ELSE 0 END)::int AS success,
      sum(CASE WHEN kind IN ('poll_ok','poll_fail') THEN 1 ELSE 0 END)::int AS total,
      sum(CASE WHEN kind = 'poll_fail' THEN 1 ELSE 0 END)::int AS failures,
      (SELECT count(*)::int FROM alerts WHERE kind = 'source_silence' AND at > now() - interval '24 hours') AS silence
    FROM system_events
    WHERE at > now() - interval '24 hours'
  `);
  const h = (sh as unknown as Array<{ success: number; total: number; failures: number; silence: number }>)[0];
  const successRate = h && h.total > 0 ? h.success / h.total : 1;

  const today = new Date();
  return dailySummaryMessage(
    {
      windowLabel: `Last 24h (until ${isoDate(today, chat.timezone)} ${String(chat.summary_hour_local).padStart(2, '0')}:00 ${chat.timezone})`,
      totalEvents: rows.length,
      bands: bandsFromMags(rows),
      topRegions: topRegions(rows),
      alertsFired,
      riskScores,
      health: {
        pollSuccessRate: successRate,
        pollFailures: h?.failures ?? 0,
        silenceAlerts: h?.silence ?? 0,
      },
    },
    { baseUrl },
  );
}

/**
 * Run every 15 minutes; sends summary to chats whose local hour matches their
 * preferred summary hour and who haven't been sent today.
 */
export async function runSummaryDaily(): Promise<{ sent: number }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    logger.debug('[summary] no bot token; skipping');
    return { sent: 0 };
  }

  const db = getDb();
  const chatRows = await db.execute<ChatRow>(sql`
    SELECT chat_id, timezone, summary_hour_local
    FROM telegram_chats
    WHERE is_active = true
      AND (muted_until IS NULL OR muted_until < now())
  `);
  const chats = chatRows as unknown as ChatRow[];
  if (chats.length === 0) return { sent: 0 };

  const now = new Date();
  const bot = createBot({ token });
  let sent = 0;

  for (const chat of chats) {
    const hourLocal = localHour(now, chat.timezone);
    if (hourLocal !== chat.summary_hour_local) continue;

    const dateKey = isoDate(now, chat.timezone);
    const dedup = summaryKey(chat.chat_id, dateKey);

    // Insert with ON CONFLICT to dedupe per chat+date.
    const inserted = await db.execute<{ id: string }>(sql`
      INSERT INTO alerts (kind, severity, eq_id, payload, dedup_key)
      VALUES ('summary_daily', 'info', NULL, ${JSON.stringify({ date: dateKey, chatId: chat.chat_id })}::jsonb, ${dedup})
      ON CONFLICT (dedup_key) DO NOTHING
      RETURNING id
    `);
    if ((inserted as unknown as Array<unknown>).length === 0) continue;

    const text = await buildSummaryFor(chat);
    const result = await sendWithRetry(bot, chat.chat_id, text);
    if (result.ok) {
      sent++;
    } else if (result.reason === 'blocked') {
      await db.execute(
        sql`UPDATE telegram_chats SET is_active = false WHERE chat_id = ${chat.chat_id}`,
      );
    } else {
      logger.warn({ chatId: chat.chat_id, reason: result.reason }, '[summary] send failed');
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  if (sent > 0) logger.info({ sent }, '[summary] sent');
  return { sent };
}
