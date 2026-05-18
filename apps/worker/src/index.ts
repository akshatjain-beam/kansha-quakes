import { config as loadEnv } from 'dotenv';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Load .env from the repo root (../../.env relative to this file).
// pnpm --filter sets cwd to the package dir, so plain `dotenv/config` misses it.
const __dirname = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: join(__dirname, '..', '..', '..', '.env') });
// Also try cwd as a fallback (e.g., when running from repo root).
loadEnv();

import { Worker } from 'bullmq';
import { getRedis, closeRedis } from './redis.js';
import { getQueues, closeQueues, QUEUE_NAMES } from './queues.js';
import { runPollLive } from './jobs/poll-live.js';
import { runBackfill, getBackfillStatus } from './jobs/backfill.js';
import { evaluateAlerts } from './jobs/evaluate-alerts.js';
import { dispatchAlert } from './jobs/dispatch-alert.js';
import { checkSourceSilence } from './jobs/silence-watch.js';
import { runSummaryDaily } from './jobs/summary-daily.js';
import { closeDb } from '@kansha/db';
import { logger } from './logger.js';

async function scheduleRepeats() {
  const q = getQueues();

  // Live poll every 60s. jobId makes it singleton across restarts.
  await q.poll.add(
    'tick',
    {},
    {
      repeat: { every: 60_000 },
      jobId: 'poll-live-repeat',
      removeOnComplete: 50,
      removeOnFail: 50,
    },
  );

  // Source silence check every 60s.
  await q.silence.add(
    'tick',
    {},
    {
      repeat: { every: 60_000 },
      jobId: 'silence-watch-repeat',
      removeOnComplete: 20,
      removeOnFail: 20,
    },
  );

  // Daily summary scheduler runs every 15 min and decides per-chat.
  await q.summary.add(
    'tick',
    {},
    {
      repeat: { every: 15 * 60_000 },
      jobId: 'summary-daily-repeat',
      removeOnComplete: 20,
      removeOnFail: 20,
    },
  );
}

async function maybeKickoffBackfill() {
  const status = await getBackfillStatus();
  if (status === 'done') {
    logger.info('[boot] backfill already complete');
    return;
  }
  // Self-heal: if a previous boot left a singleton job in failed/completed
  // state (e.g. after a code fix), `add` would silently no-op. Remove any
  // existing job with this id first so we always get a fresh attempt.
  const existing = await getQueues().backfill.getJob('backfill-singleton');
  if (existing) {
    const state = await existing.getState();
    logger.info({ state }, '[boot] removing existing backfill-singleton before re-enqueue');
    await existing.remove();
  }
  logger.info({ status }, '[boot] enqueueing backfill');
  await getQueues().backfill.add('run', {}, {
    jobId: 'backfill-singleton',
    removeOnComplete: 1,
    attempts: 3,
    backoff: { type: 'exponential', delay: 30_000 },
  });
}

function makeWorkers() {
  const conn = getRedis();
  const workers: Worker[] = [];

  workers.push(
    new Worker(QUEUE_NAMES.poll, async () => runPollLive(), {
      connection: conn,
      concurrency: 1,
    }),
  );

  workers.push(
    new Worker(QUEUE_NAMES.backfill, async () => runBackfill(), {
      connection: conn,
      concurrency: 1,
    }),
  );

  workers.push(
    new Worker(
      QUEUE_NAMES.alerts,
      async (job) =>
        evaluateAlerts(
          (job.data ?? { newIds: [], revisedIds: [] }) as {
            newIds: string[];
            revisedIds: string[];
          },
        ),
      { connection: conn, concurrency: 2 },
    ),
  );

  workers.push(
    new Worker(
      QUEUE_NAMES.tgSend,
      async (job) =>
        dispatchAlert(job.data as { alertId: string; kind: string }),
      { connection: conn, concurrency: 1 },
    ),
  );

  workers.push(
    new Worker(QUEUE_NAMES.silence, async () => checkSourceSilence(), {
      connection: conn,
      concurrency: 1,
    }),
  );

  workers.push(
    new Worker(QUEUE_NAMES.summary, async () => runSummaryDaily(), {
      connection: conn,
      concurrency: 1,
    }),
  );

  for (const w of workers) {
    w.on('failed', (job, err) =>
      logger.error({ queue: w.name, jobId: job?.id, err: err.message }, 'job failed'),
    );
  }

  return workers;
}

async function main() {
  logger.info('[boot] starting worker');
  await maybeKickoffBackfill();
  await scheduleRepeats();
  const workers = makeWorkers();
  logger.info({ count: workers.length }, '[boot] workers ready');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, '[shutdown] closing');
    for (const w of workers) {
      try {
        await w.close();
      } catch (e) {
        logger.warn({ err: (e as Error).message }, 'worker close error');
      }
    }
    await closeQueues();
    await closeRedis();
    await closeDb();
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error({ err }, '[boot] fatal');
  process.exit(1);
});
