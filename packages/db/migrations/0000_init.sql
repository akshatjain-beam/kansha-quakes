-- Kansha Quakes initial schema. PostGIS is required.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- earthquakes ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS earthquakes (
    id              text PRIMARY KEY,
    mag             double precision,
    place           text,
    time            timestamptz NOT NULL,
    updated         timestamptz NOT NULL,
    felt            integer,
    cdi             double precision,
    mmi             double precision,
    alert           text,
    status          text NOT NULL,
    tsunami         boolean NOT NULL DEFAULT false,
    sig             integer NOT NULL DEFAULT 0,
    mag_type        text,
    type            text NOT NULL DEFAULT 'earthquake',
    url             text,
    detail_url      text,
    depth_km        double precision,
    geom            geography(Point, 4326) NOT NULL,
    raw             jsonb,
    revised_count   integer NOT NULL DEFAULT 0,
    ingested_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_eq_time ON earthquakes (time DESC);
CREATE INDEX IF NOT EXISTS idx_eq_mag ON earthquakes (mag);
CREATE INDEX IF NOT EXISTS idx_eq_updated ON earthquakes (updated);
CREATE INDEX IF NOT EXISTS idx_eq_geom ON earthquakes USING GIST (geom);

-- locations ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS locations (
    id              uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id         text NOT NULL DEFAULT 'default',
    name            text NOT NULL,
    lat             double precision NOT NULL,
    lon             double precision NOT NULL,
    geom            geography(Point, 4326) NOT NULL,
    radius_km       integer NOT NULL DEFAULT 500,
    min_alert_mag   double precision NOT NULL DEFAULT 4.0,
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_loc_user ON locations (user_id);
CREATE INDEX IF NOT EXISTS idx_loc_geom ON locations USING GIST (geom);

-- system_events --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS system_events (
    id              bigserial PRIMARY KEY,
    at              timestamptz NOT NULL DEFAULT now(),
    kind            text NOT NULL,
    latency_ms      integer,
    events_new      integer,
    events_updated  integer,
    error           text,
    meta            jsonb
);
CREATE INDEX IF NOT EXISTS idx_se_at_kind ON system_events (at DESC, kind);

-- alerts ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS alerts (
    id              uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
    at              timestamptz NOT NULL DEFAULT now(),
    kind            text NOT NULL,
    severity        text NOT NULL DEFAULT 'info',
    eq_id           text,
    payload         jsonb NOT NULL,
    dedup_key       text NOT NULL,
    chat_ids        jsonb
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_alert_dedup ON alerts (dedup_key);
CREATE INDEX IF NOT EXISTS idx_alert_at ON alerts (at DESC);

-- telegram_chats -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS telegram_chats (
    chat_id              bigint PRIMARY KEY,
    username             text,
    first_name           text,
    is_active            boolean NOT NULL DEFAULT true,
    muted_until          timestamptz,
    timezone             text NOT NULL DEFAULT 'UTC',
    summary_hour_local   integer NOT NULL DEFAULT 9,
    started_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tg_active ON telegram_chats (is_active);

-- kv -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kv (
    key         text PRIMARY KEY,
    value       jsonb NOT NULL,
    updated_at  timestamptz NOT NULL DEFAULT now()
);

-- migrations bookkeeping (tracked manually since we don't use drizzle-kit's runner)
CREATE TABLE IF NOT EXISTS _migrations (
    name        text PRIMARY KEY,
    applied_at  timestamptz NOT NULL DEFAULT now()
);
