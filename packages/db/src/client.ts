import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.js';

let _client: ReturnType<typeof postgres> | undefined;
let _db: ReturnType<typeof drizzle<typeof schema>> | undefined;

export function getDbUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL is not set. See .env.example for the expected format.',
    );
  }
  return url;
}

/** Returns a singleton Drizzle client. Safe to call repeatedly. */
export function getDb() {
  if (_db) return _db;
  _client = postgres(getDbUrl(), {
    max: 10,
    idle_timeout: 20,
    prepare: false, // postgres-js prepared statements break with pgbouncer; we may add later
  });
  _db = drizzle(_client, { schema });
  return _db;
}

/** Close the singleton (used in tests + graceful shutdown). */
export async function closeDb(): Promise<void> {
  if (_client) {
    await _client.end({ timeout: 5 });
    _client = undefined;
    _db = undefined;
  }
}

export { schema };
