import { Redis } from 'ioredis';

let _conn: Redis | undefined;

export function getRedis(): Redis {
  if (_conn) return _conn;
  const url = process.env.REDIS_URL ?? 'redis://localhost:6379';
  _conn = new Redis(url, {
    maxRetriesPerRequest: null, // BullMQ requires this
    enableReadyCheck: false,
  });
  return _conn;
}

export async function closeRedis(): Promise<void> {
  if (_conn) {
    await _conn.quit();
    _conn = undefined;
  }
}
