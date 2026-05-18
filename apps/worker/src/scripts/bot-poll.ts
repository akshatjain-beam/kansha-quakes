/**
 * Local-only Telegram bot runner using long-polling.
 *
 * Useful when you don't have a public HTTPS URL (Telegram won't deliver
 * webhooks to localhost). In production we use webhooks via the Next.js
 * API route at /api/telegram/webhook.
 *
 * Usage:
 *   pnpm --filter @kansha/worker tg:poll
 *
 * Requires TELEGRAM_BOT_TOKEN in .env. Stops cleanly on Ctrl-C.
 */
import { config as loadEnv } from 'dotenv';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: join(__dirname, '..', '..', '..', '..', '.env') });
loadEnv();

import { createBot, registerCommands } from '@kansha/telegram';
import { getDb, closeDb } from '@kansha/db';

async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.error('TELEGRAM_BOT_TOKEN is required.');
    process.exit(1);
  }
  const baseUrl = (process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');

  const bot = createBot({ token });
  registerCommands(bot, { db: getDb(), baseUrl });

  // If a webhook is configured (production) it will block long-polling. Clear
  // it for local-dev use; setup-telegram-webhook.ts re-installs it for prod.
  await bot.api.deleteWebhook({ drop_pending_updates: false }).catch(() => undefined);

  const me = await bot.api.getMe();
  console.log(`Bot online as @${me.username}. Open https://t.me/${me.username} and send /start.`);
  console.log('Press Ctrl-C to stop.');

  process.on('SIGINT', async () => {
    console.log('\nStopping...');
    await bot.stop();
    await closeDb();
    process.exit(0);
  });
  process.on('SIGTERM', async () => {
    await bot.stop();
    await closeDb();
    process.exit(0);
  });

  await bot.start({
    drop_pending_updates: true,
    onStart: () => console.log('Polling for updates.'),
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
