import { sql } from 'drizzle-orm';
import type { Bot } from 'grammy';
import { computeRiskScore, type RiskEvent } from '@kansha/shared';
import { welcomeMessage } from './templates.js';

/**
 * Database access surface needed by bot commands. We accept this as an
 * argument so this module can be used from both the Next.js webhook route
 * (apps/web) and a long-polling script (apps/worker) without either having
 * to depend on the other's `getDb()`.
 *
 * Loose typing here on purpose: drizzle's PostgresJsDatabase has a more
 * specific `execute` signature than we need; this lets either caller pass
 * its own getDb() result without coercion.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CommandDb = { execute: (query: any) => Promise<any> };

export interface RegisterCommandsOptions {
  db: CommandDb;
  baseUrl: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function exec<T>(db: CommandDb, q: any): Promise<T[]> {
  const r = await db.execute(q);
  return (Array.isArray(r) ? r : (r?.rows ?? [])) as T[];
}

/**
 * Register all bot commands. Shared between webhook mode (production) and
 * long-polling mode (local dev / no-public-URL). Pure: doesn't read process.env.
 */
export function registerCommands(bot: Bot, opts: RegisterCommandsOptions): void {
  const { db, baseUrl } = opts;

  bot.command('start', async (ctx) => {
    if (!ctx.chat) return;
    await db.execute(sql`
      INSERT INTO telegram_chats (chat_id, username, first_name, is_active)
      VALUES (
        ${ctx.chat.id},
        ${ctx.from?.username ?? null},
        ${ctx.from?.first_name ?? null},
        true
      )
      ON CONFLICT (chat_id) DO UPDATE SET
        username = EXCLUDED.username,
        first_name = EXCLUDED.first_name,
        is_active = true,
        updated_at = now()
    `);
    await ctx.reply(welcomeMessage({ baseUrl }), {
      parse_mode: 'MarkdownV2',
      link_preview_options: { is_disabled: true },
    });
  });

  bot.command('stop', async (ctx) => {
    if (!ctx.chat) return;
    await db.execute(sql`
      UPDATE telegram_chats SET is_active = false, updated_at = now()
      WHERE chat_id = ${ctx.chat.id}
    `);
    await ctx.reply('Unsubscribed. Send /start to re-enable alerts.');
  });

  bot.command('help', async (ctx) => {
    await ctx.reply(welcomeMessage({ baseUrl }), {
      parse_mode: 'MarkdownV2',
      link_preview_options: { is_disabled: true },
    });
  });

  bot.command('mute', async (ctx) => {
    if (!ctx.chat) return;
    const arg = ctx.match?.trim() ?? '';
    const hours = Number(arg);
    if (!arg || !Number.isFinite(hours) || hours <= 0 || hours > 168) {
      await ctx.reply('Usage: /mute <hours>  (1..168)');
      return;
    }
    await db.execute(sql`
      UPDATE telegram_chats
      SET muted_until = now() + ${`${hours} hours`}::interval, updated_at = now()
      WHERE chat_id = ${ctx.chat.id}
    `);
    await ctx.reply(`Muted for ${hours} hour(s).`);
  });

  bot.command('timezone', async (ctx) => {
    if (!ctx.chat) return;
    const tz = ctx.match?.trim();
    if (!tz) {
      await ctx.reply('Usage: /timezone <IANA>   e.g. Asia/Kolkata');
      return;
    }
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: tz }).format(new Date());
    } catch {
      await ctx.reply(`Unknown timezone: ${tz}`);
      return;
    }
    await db.execute(sql`
      UPDATE telegram_chats SET timezone = ${tz}, updated_at = now()
      WHERE chat_id = ${ctx.chat.id}
    `);
    await ctx.reply(`Timezone set to ${tz}. Daily summary will arrive at your local 09:00.`);
  });

  bot.command('health', async (ctx) => {
    const rows = await exec<{ last_ok: string | null; ok1h: number; tot1h: number }>(
      db,
      sql`
        SELECT
          (SELECT max(at) FROM system_events WHERE kind='poll_ok') AS last_ok,
          (SELECT count(*) FILTER (WHERE kind='poll_ok')::int FROM system_events WHERE at > now() - interval '1 hour') AS ok1h,
          (SELECT count(*)::int FROM system_events WHERE at > now() - interval '1 hour' AND kind IN ('poll_ok','poll_fail')) AS tot1h
      `,
    );
    const row = rows[0];
    const lastOk = row?.last_ok ? new Date(row.last_ok) : null;
    const age = lastOk ? Math.round((Date.now() - lastOk.getTime()) / 1000) : null;
    const rate = row && row.tot1h > 0 ? ((row.ok1h / row.tot1h) * 100).toFixed(1) : '–';
    await ctx.reply(
      `System: ${age != null ? age + 's since last successful poll' : 'no poll yet'}\n` +
        `Success last hour: ${rate}% (${row?.ok1h ?? 0}/${row?.tot1h ?? 0})`,
    );
  });

  bot.command('locations', async (ctx) => {
    const locs = await exec<{
      name: string;
      lat: number;
      lon: number;
      radius_km: number;
      min_alert_mag: number;
    }>(
      db,
      sql`SELECT name, lat, lon, radius_km, min_alert_mag FROM locations ORDER BY created_at ASC`,
    );
    if (locs.length === 0) {
      await ctx.reply(`No locations yet. Open ${baseUrl}/locations to add up to 3.`);
      return;
    }
    const lines = ['Your locations:'];
    for (const l of locs) {
      lines.push(
        `  • ${l.name} (${l.lat.toFixed(2)}°, ${l.lon.toFixed(2)}°) — alert ≥ M${l.min_alert_mag} within ${l.radius_km} km`,
      );
    }
    await ctx.reply(lines.join('\n'));
  });

  bot.command('risk', async (ctx) => {
    const locs = await exec<{
      id: string;
      name: string;
      lat: number;
      lon: number;
      radius_km: number;
    }>(
      db,
      sql`SELECT id::text AS id, name, lat, lon, radius_km FROM locations`,
    );
    if (locs.length === 0) {
      await ctx.reply(`No locations yet. Open ${baseUrl}/locations to add up to 3.`);
      return;
    }
    const events = await exec<{ mag: number; lat: number; lon: number; t: number }>(
      db,
      sql`
        SELECT mag, ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lon, extract(epoch from time)*1000 AS t
        FROM earthquakes
        WHERE time > now() - interval '30 days' AND mag IS NOT NULL
      `,
    );
    const lines = ['Current risk scores:'];
    for (const loc of locs) {
      const r = computeRiskScore(
        { lat: loc.lat, lon: loc.lon },
        loc.radius_km,
        events.map<RiskEvent>((e) => ({
          mag: e.mag,
          lat: e.lat,
          lon: e.lon,
          timeMs: Number(e.t),
        })),
      );
      lines.push(`  • ${loc.name}: ${r.score.toFixed(0)}/100 (${r.eventsConsidered} events)`);
    }
    await ctx.reply(lines.join('\n'));
  });
}
