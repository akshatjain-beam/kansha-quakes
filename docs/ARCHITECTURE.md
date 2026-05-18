# Kansha Quake Monitor — Architecture (≤2 pages)

## System diagram

```mermaid
flowchart LR
  USGS[("USGS GeoJSON Feeds")] -->|HTTP poll, 60s| Worker
  subgraph VM["Oracle Cloud Free ARM VM (Docker Compose)"]
    Caddy[Caddy proxy + TLS]
    Web["Next.js web<br/>UI + API + TG webhook"]
    Worker["Node worker<br/>backfill / poll / alerts / summary"]
    Redis[("Redis 7<br/>BullMQ")]
    PG[("Postgres 16 + PostGIS<br/>earthquakes / alerts /<br/>system_events / locations")]
    Caddy --> Web
    Web <--> PG
    Web <--> Redis
    Worker <--> PG
    Worker <--> Redis
  end
  Worker -->|sendMessage| TG[("Telegram Bot API")]
  TG -->|webhook| Caddy
  User((User browser)) --> Caddy
```

## Why each piece

- **Single TS monorepo (Next.js + Node worker)** — one language across UI, API, worker, shared types (USGS Zod schemas, risk-score code). Two processes share zero in-memory state, communicate only via Postgres + Redis, restart independently.
- **Postgres + PostGIS** — radius/proximity is the dominant query (per-location alerts, swarm detection, risk score). PostGIS `ST_DWithin` on a GIST-indexed `geography(Point,4326)` is the right primitive. Concurrent writers (web + worker) work without ceremony.
- **BullMQ on Redis** — repeat jobs (`every: 60_000` with a stable `jobId`) survive restarts as singletons. Daily summary uses a 15-minute scheduler that fans out per-chat at the user's local hour.
- **grammy bot in webhook mode** — public HTTPS endpoint (Caddy + Let's Encrypt) means no need for long-polling. Secret-token header authenticates Telegram-originated requests.
- **Oracle Cloud Free ARM VM** — the only permanently-free always-on host in 2026 with enough resources for all five containers. We control the box, so all five services live on one machine with no per-service free-tier limits.
- **Free domain (DuckDNS) + Caddy** — auto-issues + renews Let's Encrypt certs; ~5 lines of config; HTTP/2 and HTTP/3 by default.

## Failure modes

| Failure | What happens | How we recover |
|---|---|---|
| USGS feed times out / 5xx | `system_events.poll_fail` row + log; if >10 min without success, `source_silence` alert fires. | Next 60s tick retries automatically. |
| USGS returns malformed JSON | Zod safeParse fails; treated as `poll_fail`. No partial writes. | Same as above. |
| Worker crashes mid-poll | BullMQ retries; idempotent `ON CONFLICT (id)` upsert means no duplicates or partial state. | Process supervisor restarts container. |
| Postgres down | `/api/health` returns 503; jobs queue up in Redis. | Resume automatically when DB returns. |
| Redis down | Polling halts; web continues serving last-known data from Postgres; System Health turns red. | Restart Redis container. |
| Telegram 429 rate-limit | grammy backs off; alert remains in `alerts` table for replay. | Auto recovery on subsequent ticks. |
| User blocks bot (403) | Chat marked `is_active = false`. | User re-subscribes via `/start`. |
| Duplicate alerts on restart | UNIQUE `dedup_key` constraint absorbs them. | Automatic. |
| Backfill bootstrap job stuck in `failed` after a code fix | BullMQ keeps the singleton, silently no-ops on re-add. | Boot logic in `apps/worker/src/index.ts` self-heals: `getJob('backfill-singleton')` → `remove()` → `add()`. |
| Stale env in long-running worker (e.g., bot token added after boot) | Dispatcher silently skips because `process.env.TELEGRAM_BOT_TOKEN` is empty. | One-process restart picks up the new env. |
| Disk fills | `earthquakes` grows ~30 MB / month. 90-day retention job archives older rows. | Manual `pg_dump` + cleanup if needed. |

## Scaling: 1 user × 3 locations → 10 000 users × 30 000 locations

**What stays the same**
- Data model: events are global, not per-user. 30k locations don't multiply event volume.
- Postgres + PostGIS handles millions of events on modest hardware.
- The single ingestion poller serves all users — one HTTP call/min regardless of user count.

**What changes**
- **Alert evaluator** is the first bottleneck (per-event scan of 30k locations). Switch to a single PostGIS spatial join: `SELECT loc.id FROM locations loc WHERE ST_DWithin(loc.geom, $eq_geom, loc.radius_km*1000) AND $mag >= loc.min_alert_mag`. One indexed query per event, fan out to BullMQ.
- **Dashboard reads** add a Redis read-through cache for the Global view (1s TTL); per-location queries stay direct to Postgres but use materialized views for 24h/7d/30d counts refreshed every minute.
- **Telegram fan-out** uses a dedicated `tg-send` queue with concurrency control (Telegram allows 30 msg/s globally, 1 msg/s per chat).
- **Web tier** scales horizontally behind a load balancer once we leave the single VM. Postgres moves to managed (Neon/RDS), Redis to managed (Upstash).
- **Auth** added (Clerk/Auth.js); `locations.user_id` becomes meaningful (column already exists).

**What breaks first**: single-VM blast radius. First investment when paid: managed Postgres + a second VM for HA failover.

## Deployment topology

Production runs as **5 containers on 1 VM**, orchestrated by a single Compose file ([`infra/docker-compose.yml`](../infra/docker-compose.yml)) gated by the `prod` profile:

- `caddy` — TLS termination + reverse proxy (ports 80/443).
- `web` — Next.js (port 3000, internal only).
- `worker` — Node.js BullMQ runner; no exposed port.
- `postgres` — PostGIS-enabled Postgres 16, persistent volume `postgres-data`.
- `redis` — Redis 7, persistent volume `redis-data`.

Web and worker share `DATABASE_URL` and `REDIS_URL`; only the web container holds `TELEGRAM_WEBHOOK_SECRET` (it's the only ingress for Telegram updates), and only the worker holds `TELEGRAM_BOT_TOKEN` outbound (the web also holds it for replying to bot commands inside the webhook handler — both use the same token, but the worker's outbound dispatch and the web's inbound webhook are wholly separate code paths). Caddy auto-issues TLS via Let's Encrypt on first request to the configured `PUBLIC_HOSTNAME`.

Deployment path: `git pull && docker compose -f infra/docker-compose.yml --env-file .env --profile prod up -d --build`. The `Dockerfile`s are written to be built on the target VM (or in any CI pipeline you bolt on later) — there's no hard dependency on a particular registry.

## Operating the bot in dev vs prod

The same command implementations in [`packages/telegram/src/commands.ts`](../packages/telegram/src/commands.ts) are wired into both transports:

- **Production:** Telegram → Caddy (`POST /api/telegram/webhook` with secret-token header) → Next.js route handler.
- **Local dev:** `pnpm tg:poll` runs `bot.start()` in long-polling mode against the same handlers; auto-deletes any production webhook on start so they don't conflict.

Outbound dispatch (`bot.api.sendMessage` from the worker) is independent of inbound transport — the worker only needs `TELEGRAM_BOT_TOKEN` and the chat ids loaded from `telegram_chats`. So local dev with `pnpm tg:poll` for inbound + the same worker for outbound behaves identically to production with webhooks for inbound. The `pnpm tg:test <kind>` harness inserts synthetic data and enqueues real BullMQ jobs to deliver real alerts, end-to-end, without waiting for a real M5 quake to happen.

## What we deliberately did NOT do, and why

- **Auth / multi-tenant** — assignment is single-user. The schema scopes locations under a `user_id` column already, so adding auth later is one migration. Building it now would consume ~3 hours of build budget for zero scoring value.
- **Email / SMS channels** — assignment specifies Telegram. Adding more channels means a notification abstraction we don't yet need. Telegram covers the "phone push" use case for free.
- **ML anomaly detection** — explainable rules > opaque models for a safety product. Without labelled outcome data we cannot train; we *could* layer ML on top of the rules later.
- **Per-event detail enrichment** (focal mechanisms, ShakeMap) — valuable for seismologists, irrelevant for elders / families. Out of scope for v1.
- **Real-time WebSocket push** — `refetchInterval: 30s` is sufficient for a human watching a map. WebSockets add an entire failure surface for a 30-second improvement.
- **Multi-region HA** — at 1 user / 3 locations, single-VM blast radius is correct. Cost-vs-value is wrong otherwise.
- **Native mobile app** — Telegram is push notifications without an app. Don't rebuild what exists.
- **Hosting our own geocoder** — we proxy OpenStreetMap Nominatim (free, keyless, planet-wide, both forward + reverse) through `apps/web/src/app/api/geocode/route.ts` so users can type "Delhi" and the form auto-fills lat/lon. Self-hosting Nominatim's planet dataset is its own project; we'll cache popular hits in Redis long before we need that.
