import { config as loadEnv } from 'dotenv';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: join(__dirname, '..', '..', '..', '..', '.env') });
loadEnv();

import { runPollLive } from '../jobs/poll-live.js';
import { runBackfill } from '../jobs/backfill.js';
import { closeDb } from '@kansha/db';
import { closeRedis } from '../redis.js';

const arg = process.argv[2] ?? 'poll';

async function main() {
  if (arg === 'backfill') {
    console.log('Running one-shot backfill...');
    await runBackfill();
  } else {
    console.log('Running one live poll...');
    await runPollLive();
  }
  console.log('Done.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await closeRedis();
    await closeDb();
  });
