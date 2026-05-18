import { config as loadEnv } from 'dotenv';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: join(__dirname, '..', '..', '..', '..', '.env') });
loadEnv();

import { createBot } from '@kansha/telegram';

async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const baseUrl = process.env.PUBLIC_BASE_URL;
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;

  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is required');
  if (!baseUrl) throw new Error('PUBLIC_BASE_URL is required');
  if (!secret) throw new Error('TELEGRAM_WEBHOOK_SECRET is required');

  const bot = createBot({ token });
  const url = `${baseUrl.replace(/\/$/, '')}/api/telegram/webhook`;

  console.log(`Setting webhook → ${url}`);
  await bot.api.setWebhook(url, {
    secret_token: secret,
    drop_pending_updates: true,
    allowed_updates: ['message', 'callback_query'],
  });
  const info = await bot.api.getWebhookInfo();
  console.log('Webhook set:', JSON.stringify(info, null, 2));
  const me = await bot.api.getMe();
  console.log(`\nBot username: @${me.username}`);
  console.log(`Public link:   https://t.me/${me.username}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
