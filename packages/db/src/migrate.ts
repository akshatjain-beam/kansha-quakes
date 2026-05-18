/**
 * Hand-rolled migration runner. We use plain SQL files because drizzle-kit
 * 0.28's generator does not emit PostGIS-specific DDL (GIST indexes, the
 * `geography` type) cleanly. Plain SQL is also easier to review.
 */
import postgres from 'postgres';
import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(__dirname, '..', 'migrations');

async function main() {
  const url =
    process.env.DATABASE_URL ??
    process.env.DATABASE_URL_LOCAL ??
    'postgres://kansha:changeme_local@localhost:5432/kansha';

  const sql = postgres(url, { max: 1, prepare: false });

  try {
    await sql`CREATE TABLE IF NOT EXISTS _migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`;

    const files = (await readdir(migrationsDir))
      .filter((f) => f.endsWith('.sql'))
      .sort();

    let applied = 0;
    for (const file of files) {
      const existing = await sql`SELECT 1 FROM _migrations WHERE name = ${file}`;
      if (existing.length > 0) {
        console.log(`[skip] ${file} already applied`);
        continue;
      }
      const text = await readFile(join(migrationsDir, file), 'utf-8');
      console.log(`[apply] ${file} ...`);
      await sql.unsafe(text);
      await sql`INSERT INTO _migrations (name) VALUES (${file})`;
      applied++;
      console.log(`[done]  ${file}`);
    }

    console.log(`Migration complete (${applied} new, ${files.length - applied} skipped).`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
