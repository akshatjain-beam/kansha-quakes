import type { Config } from 'drizzle-kit';

const url =
  process.env.DATABASE_URL ??
  process.env.DATABASE_URL_LOCAL ??
  'postgres://kansha:changeme_local@localhost:5432/kansha';

export default {
  schema: './src/schema.ts',
  out: './migrations',
  dialect: 'postgresql',
  dbCredentials: { url },
  strict: true,
  verbose: true,
} satisfies Config;
