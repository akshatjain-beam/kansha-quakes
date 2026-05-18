import { sql } from 'drizzle-orm';
import { getDb, telegramChats } from '@kansha/db';
import {
  highSeverityGlobalMessage,
  highSeverityLocationMessage,
  swarmMessage,
  sourceSilenceMessage,
  sendWithRetry,
  createBot,
} from '@kansha/telegram';
import { logger } from '../logger.js';

const baseUrl = (process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');

interface AlertRow extends Record<string, unknown> {
  id: string;
  kind: string;
  payload: any;
  at: Date;
}

export async function dispatchAlert(input: { alertId: string; kind: string }): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    logger.warn({ alertId: input.alertId }, '[dispatch] TELEGRAM_BOT_TOKEN unset; skipping');
    return;
  }

  const db = getDb();
  const rows = await db.execute<AlertRow>(sql`
    SELECT id::text AS id, kind, payload, at
    FROM alerts
    WHERE id = ${input.alertId}::uuid
  `);
  const alert = (rows as unknown as AlertRow[])[0];
  if (!alert) {
    logger.warn({ alertId: input.alertId }, '[dispatch] alert not found');
    return;
  }

  // Find active, non-muted recipients.
  const chatRows = await db.execute<{ chat_id: number }>(sql`
    SELECT chat_id FROM telegram_chats
    WHERE is_active = true
      AND (muted_until IS NULL OR muted_until < now())
  `);
  const chats = chatRows as unknown as Array<{ chat_id: number }>;
  if (chats.length === 0) {
    logger.info({ alertId: input.alertId, kind: alert.kind }, '[dispatch] no recipients');
    return;
  }

  let text: string;
  switch (alert.kind) {
    case 'high_severity_global': {
      const p = alert.payload;
      text = highSeverityGlobalMessage(
        {
          id: p.id,
          mag: p.mag,
          place: p.place,
          time: new Date(p.time),
          depthKm: p.depth_km ?? p.depthKm ?? null,
          alert: p.alert,
          felt: p.felt,
          url: p.url,
        },
        { baseUrl },
      );
      break;
    }
    case 'high_severity_location': {
      const p = alert.payload;
      // Re-query the location's current thresholds so the alert message reflects
      // the user's actual config (they may have edited it after we recorded the
      // alert). Falls back to defaults if the location was deleted between
      // record-time and dispatch-time.
      const locRows = (await db.execute(sql`
        SELECT min_alert_mag, radius_km
        FROM locations
        WHERE id = ${p.locationId}::uuid
      `)) as unknown as Array<{ min_alert_mag: number; radius_km: number }>;
      const loc = locRows[0];
      text = highSeverityLocationMessage(
        {
          id: p.id,
          mag: p.mag,
          place: p.place,
          time: new Date(p.time),
          depthKm: p.depth_km ?? p.depthKm ?? null,
          alert: p.alert,
          felt: p.felt,
          url: p.url,
        },
        {
          id: p.locationId,
          name: p.locationName,
          thresholdMag: loc?.min_alert_mag ?? 4.0,
          radiusKm: loc?.radius_km ?? 500,
        },
        p.distanceKm ?? 0,
        { baseUrl },
      );
      break;
    }
    case 'swarm': {
      const p = alert.payload;
      text = swarmMessage(
        {
          countWithin30min: p.count,
          centroidLat: p.centroidLat,
          centroidLon: p.centroidLon,
          largestMag: p.largestMag,
          smallestMag: p.smallestMag,
          placeHint: p.placeHint ?? null,
        },
        { baseUrl },
      );
      break;
    }
    case 'source_silence': {
      const p = alert.payload;
      text = sourceSilenceMessage(
        p.lastOkAt ? new Date(p.lastOkAt) : null,
        p.ageMin,
        { baseUrl },
      );
      break;
    }
    default:
      logger.warn({ kind: alert.kind }, '[dispatch] unknown alert kind');
      return;
  }

  const bot = createBot({ token });
  const successChatIds: number[] = [];

  for (const c of chats) {
    const res = await sendWithRetry(bot, c.chat_id, text);
    if (res.ok) {
      successChatIds.push(c.chat_id);
    } else {
      if (res.reason === 'blocked') {
        await db.execute(
          sql`UPDATE telegram_chats SET is_active = false, updated_at = now() WHERE chat_id = ${c.chat_id}`,
        );
        logger.info({ chatId: c.chat_id }, '[dispatch] chat blocked, deactivated');
      } else {
        logger.warn({ chatId: c.chat_id, reason: res.reason }, '[dispatch] send failed');
      }
    }
    // Spread sends slightly to respect Telegram's global 30 msg/s limit.
    await new Promise((r) => setTimeout(r, 50));
  }

  await db.execute(sql`
    UPDATE alerts SET chat_ids = ${JSON.stringify(successChatIds)}::jsonb
    WHERE id = ${alert.id}::uuid
  `);

  logger.info(
    { alertId: alert.id, kind: alert.kind, sent: successChatIds.length, attempted: chats.length },
    '[dispatch] complete',
  );
}
