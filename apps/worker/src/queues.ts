import { Queue } from 'bullmq';
import { getRedis } from './redis.js';

export const QUEUE_NAMES = {
  poll: 'poll-live',
  backfill: 'backfill',
  alerts: 'evaluate-alerts',
  silence: 'silence-watch',
  summary: 'summary-daily',
  tgSend: 'tg-send',
} as const;

let _queues: Record<keyof typeof QUEUE_NAMES, Queue> | null = null;

export function getQueues() {
  if (_queues) return _queues;
  const conn = getRedis();
  _queues = {
    poll: new Queue(QUEUE_NAMES.poll, { connection: conn }),
    backfill: new Queue(QUEUE_NAMES.backfill, { connection: conn }),
    alerts: new Queue(QUEUE_NAMES.alerts, { connection: conn }),
    silence: new Queue(QUEUE_NAMES.silence, { connection: conn }),
    summary: new Queue(QUEUE_NAMES.summary, { connection: conn }),
    tgSend: new Queue(QUEUE_NAMES.tgSend, { connection: conn }),
  };
  return _queues;
}

export async function closeQueues(): Promise<void> {
  if (_queues) {
    for (const q of Object.values(_queues)) {
      await q.close();
    }
    _queues = null;
  }
}
