import {
  pgTable,
  text,
  doublePrecision,
  integer,
  bigint,
  bigserial,
  boolean,
  timestamp,
  jsonb,
  uuid,
  customType,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * PostGIS geography(Point, 4326) custom type. We store/read it as WKT
 * text from JS code; PostGIS handles parsing.
 */
export const geographyPoint = customType<{
  data: { lon: number; lat: number };
  driverData: string;
  default: false;
}>({
  dataType() {
    return 'geography(Point, 4326)';
  },
  fromDriver(value: string) {
    // we don't decode WKB -> just return the raw string; callers that need
    // (lon, lat) should query ST_X / ST_Y explicitly. Most reads project
    // those as separate columns in the SELECT.
    return { lon: 0, lat: 0 };
  },
  toDriver(value: { lon: number; lat: number }) {
    return `SRID=4326;POINT(${value.lon} ${value.lat})`;
  },
});

export const earthquakes = pgTable(
  'earthquakes',
  {
    id: text('id').primaryKey(),
    mag: doublePrecision('mag'),
    place: text('place'),
    time: timestamp('time', { withTimezone: true }).notNull(),
    updated: timestamp('updated', { withTimezone: true }).notNull(),
    felt: integer('felt'),
    cdi: doublePrecision('cdi'),
    mmi: doublePrecision('mmi'),
    alert: text('alert'),
    status: text('status').notNull(),
    tsunami: boolean('tsunami').notNull().default(false),
    sig: integer('sig').notNull().default(0),
    magType: text('mag_type'),
    type: text('type').notNull().default('earthquake'),
    url: text('url'),
    detailUrl: text('detail_url'),
    depthKm: doublePrecision('depth_km'),
    geom: geographyPoint('geom').notNull(),
    raw: jsonb('raw'),
    revisedCount: integer('revised_count').notNull().default(0),
    ingestedAt: timestamp('ingested_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    timeIdx: index('idx_eq_time').on(t.time),
    magIdx: index('idx_eq_mag').on(t.mag),
    updatedIdx: index('idx_eq_updated').on(t.updated),
    // GIST index on geom is created in the post-migration SQL hook because
    // drizzle-kit doesn't natively emit USING GIST in 0.28.
  }),
);

export const locations = pgTable(
  'locations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull().default('default'),
    name: text('name').notNull(),
    lat: doublePrecision('lat').notNull(),
    lon: doublePrecision('lon').notNull(),
    geom: geographyPoint('geom').notNull(),
    radiusKm: integer('radius_km').notNull().default(500),
    minAlertMag: doublePrecision('min_alert_mag').notNull().default(4.0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    userIdIdx: index('idx_loc_user').on(t.userId),
  }),
);

export const systemEvents = pgTable(
  'system_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    at: timestamp('at', { withTimezone: true }).notNull().default(sql`now()`),
    kind: text('kind').notNull(),
    latencyMs: integer('latency_ms'),
    eventsNew: integer('events_new'),
    eventsUpdated: integer('events_updated'),
    error: text('error'),
    meta: jsonb('meta'),
  },
  (t) => ({
    atKindIdx: index('idx_se_at_kind').on(t.at, t.kind),
  }),
);

export const alerts = pgTable(
  'alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    at: timestamp('at', { withTimezone: true }).notNull().default(sql`now()`),
    kind: text('kind').notNull(),
    severity: text('severity').notNull().default('info'),
    eqId: text('eq_id'),
    payload: jsonb('payload').notNull(),
    dedupKey: text('dedup_key').notNull(),
    chatIds: jsonb('chat_ids'),
  },
  (t) => ({
    dedupIdx: uniqueIndex('uq_alert_dedup').on(t.dedupKey),
    atIdx: index('idx_alert_at').on(t.at),
  }),
);

export const telegramChats = pgTable(
  'telegram_chats',
  {
    chatId: bigint('chat_id', { mode: 'number' }).primaryKey(),
    username: text('username'),
    firstName: text('first_name'),
    isActive: boolean('is_active').notNull().default(true),
    mutedUntil: timestamp('muted_until', { withTimezone: true }),
    timezone: text('timezone').notNull().default('UTC'),
    summaryHourLocal: integer('summary_hour_local').notNull().default(9),
    startedAt: timestamp('started_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => ({
    activeIdx: index('idx_tg_active').on(t.isActive),
  }),
);

export const kv = pgTable('kv', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export type Earthquake = typeof earthquakes.$inferSelect;
export type NewEarthquake = typeof earthquakes.$inferInsert;
export type Location = typeof locations.$inferSelect;
export type NewLocation = typeof locations.$inferInsert;
export type SystemEvent = typeof systemEvents.$inferSelect;
export type Alert = typeof alerts.$inferSelect;
export type TelegramChat = typeof telegramChats.$inferSelect;
