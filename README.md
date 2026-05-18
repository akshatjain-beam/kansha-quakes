# Kansha Quake Monitor

Continuous earthquake monitoring + alerting system, built around the [USGS Earthquake GeoJSON feeds](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php). Founding-engineer assignment for [Kansha Care](mailto:contact@kansha.care).

- 🤖 **Telegram bot:** `@<bot-username>` — *shared separately with the reviewer; message `/start` to subscribe.*
- ⚡ **Local quickstart (~10 min):** [`docs/QUICKSTART.md`](./docs/QUICKSTART.md)
- 📐 **Architecture (≤2 pages):** [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)
- 📊 **Metric / field strategy:** [`docs/METRICS.md`](./docs/METRICS.md)
- ⚠️ **No live URL** — see [Why there's no live deployment](#why-theres-no-live-deployment) below.

> Note on assignment numbering: the assignment jumps from section 2 → 4 (no section 3). Section 4 is "Alerting via Telegram"; we treat it as section 3 throughout.

## What it does

1. **Backfill:** on first boot, fetches the `all_month` feed and loads ~10–15k events into Postgres.
2. **Live polling:** every 60s, fetches `all_hour`, identifies new + revised events (USGS does revise events post-publication), upserts with a `WHERE excluded.updated > earthquakes.updated` watermark.
3. **Dashboard** ([Section A — Global](./apps/web/src/components/GlobalView.tsx)):
   - Map (MapLibre) + table with magnitude / PAGER / tsunami encoding.
   - Time window 1h / 24h / 7d / 30d, configurable min-magnitude.
   - Auto-refresh every 30s.
   - **System Health card** (always visible): last successful poll, success rate over the last hour, consecutive failures, backfill status.
4. **Per-location view** ([Section B](./apps/web/src/components/LocationsView.tsx)):
   - Up to 3 saved locations.
   - **Risk score** (0–100, energy × distance² × time-decay; see [`risk.ts`](./packages/shared/src/risk.ts)) with a "Why this score?" tooltip listing top contributors.
   - 24h / 7d / 30d activity counts + largest nearby event.
   - Mini-map with a radius ring and nearby events.
   - Editable thresholds shown back to the user ("Alerts fire when M ≥ 4.0 within 500 km").
5. **Telegram alerts:**
   - **High-severity:** any M ≥ 5.0 globally, or M ≥ 4.0 within 500 km of a saved location.
   - **Swarm:** > 5 events in any 30-min window within 200 km.
   - **Source silence:** the USGS feed has not been polled successfully for > 10 min.
   - All idempotent via deterministic `dedup_key` + UNIQUE constraint.
6. **Daily summary** at the user's local 09:00 (configurable via `/timezone`): total events, magnitude bands, top 3 active regions, alerts fired, current risk scores, system health.

## Architecture in 60 seconds

```mermaid
flowchart LR
  USGS --> Worker
  subgraph VM["Single VM (Docker Compose)"]
    Caddy --> Web
    Web <--> PG[("Postgres + PostGIS")]
    Worker <--> PG
    Worker <--> Redis[("Redis (BullMQ)")]
    Web <--> Redis
  end
  Worker --> TG[Telegram]
  TG --> Caddy
  User --> Caddy
```

Two processes, one repo, one language. They share zero in-memory state and communicate only through Postgres and Redis, so either can restart independently.

## Repository layout

```
kansha-quakes/
├─ apps/
│  ├─ web/                  Next.js 15 (UI + API routes + Telegram webhook)
│  └─ worker/               Node + BullMQ (backfill + poll + alerts + summary)
├─ packages/
│  ├─ shared/               USGS Zod schemas + risk score + dedup keys + region bucketing
│  ├─ db/                   Drizzle schema + migrations
│  └─ telegram/             grammy bot + MarkdownV2 templates
├─ infra/
│  ├─ docker-compose.yml    web + worker + postgres+postgis + redis + caddy
│  └─ Caddyfile
├─ docs/
│  ├─ QUICKSTART.md         Local dev in ~10 min (incl. Telegram bot testing)
│  ├─ ARCHITECTURE.md       System diagram + scaling + failure modes + non-goals
│  └─ METRICS.md            USGS field-by-field reasoning (what we surface vs ignore)
└─ __fixtures__/            Captured USGS samples for tests / dry runs
```

## Local run

For the full step-by-step walkthrough — including local Telegram-bot testing in long-polling mode and the on-demand alert harness — see **[`docs/QUICKSTART.md`](./docs/QUICKSTART.md)**.

TL;DR (Node 22+, pnpm 10+, Docker required):

```bash
cp .env.example .env
docker compose -f infra/docker-compose.yml --env-file .env up -d postgres redis
pnpm install
pnpm --filter @kansha/shared --filter @kansha/db --filter @kansha/telegram build
pnpm db:migrate

# two terminals:
pnpm dev:worker      # backfill + every-60s polling + alerts
pnpm dev:web         # dashboard at http://localhost:3000
```

### Telegram (local, no public URL needed)

```bash
# add TELEGRAM_BOT_TOKEN to .env (from @BotFather), restart pnpm dev:worker once
pnpm tg:poll                  # bot in long-polling mode → talk to it from Telegram
pnpm tg:test all              # fire all five alert types end-to-end (high, location, swarm, silence, summary)
pnpm tg:test clean            # remove synthetic test data when done (scoped — won't touch real alerts)
pnpm tg:test help             # see what each subcommand does
```

The `location` test uses **your first saved location** (whichever you created first at `/locations`) and pins the synthetic quake 50 km north of it with magnitude `min_alert_mag + 1`, so it always crosses your threshold regardless of how you've tuned it. Add a location first if you haven't.

The bot uses the same command implementations from [`packages/telegram/src/commands.ts`](./packages/telegram/src/commands.ts) whether running via long-polling locally ([`apps/worker/src/scripts/bot-poll.ts`](./apps/worker/src/scripts/bot-poll.ts)) or via webhook in production ([`apps/web/src/app/api/telegram/webhook/route.ts`](./apps/web/src/app/api/telegram/webhook/route.ts)).

### Tests

```bash
pnpm -r test          # vitest across all workspaces
pnpm -r typecheck     # workspace TypeScript check
pnpm -r lint          # eslint
```

### Dry-run (no DB / no network needed)

```bash
pnpm --filter @kansha/worker ingest:dry
```

Parses the captured `__fixtures__/` files end-to-end (Zod schema → normalize → region bucket → top-N report). Useful when verifying schema or regions offline.

## Why there's no live deployment

The assignment asks for a live URL, and I'd planned to deliver one. After surveying the realistic free-tier options I concluded that **none of the truly free paths could be stood up without either handing over payment information or accepting a guarantee the dashboard would silently break the alerting**. Since the alerting is the load-bearing part of the assignment, I chose to leave the live URL out rather than ship something that *looks* deployed but fails the source-silence and swarm rules. The application is fully ready to deploy (multi-arch Docker images, `infra/docker-compose.yml` with a `prod` profile, Caddy auto-TLS, GHCR CI pipeline already wired). I'm happy to bring it up during the interview against any host you can grant me a short-lived account on.

What I tried, in order, and the specific reason each was rejected:

1. **Oracle Cloud Free Tier (Ampere A1)** — the *intended* target ([decision documented inline in `infra/docker-compose.yml`](./infra/docker-compose.yml) and at the top of [`ARCHITECTURE.md`](./docs/ARCHITECTURE.md)). Always-Free 4 OCPU / 24 GB ARM VM, ideal for our 5-container compose. **Blocker:** Oracle's signup flow requires an international credit card for "identity verification" (they state they won't bill an Always-Free workload, but the card is mandatory at signup). I do not have an international card that Oracle accepts; my Indian-issued cards were rejected during the signup attempt on 17 May 2026. This is a well-documented friction point — see e.g. [this Oracle community thread](https://forums.oracle.com/ords/apexds/post/oracle-free-tier-credit-card-issue-4030).
2. **Fly.io** — would have been a clean fit (Postgres add-on + Redis Upstash add-on + two `fly.toml` apps for web/worker). **Blocker:** since Oct 2024, Fly requires a credit card up front even for the "Hobby" tier; the free allowances now sit behind a paid plan with a $5/month minimum after a $5 trial credit. See <https://fly.io/docs/about/pricing/> — "Add a credit card to access machines".
3. **Render** — free web service tier exists, but containers sleep after 15 minutes of inactivity. That kills our 60-second USGS polling loop *and* the source-silence alert (which is supposed to fire after 10 min of no successful poll — it would fire constantly on every wake-up). The free background-worker tier was discontinued in 2024.
4. **Railway** — $5 of one-time trial credit, then card required; after the trial, the cheapest plan is $5/mo. Same gating mechanism as Fly.
5. **Vercel + Neon + Upstash + GitHub Actions cron** — Vercel Hobby disallows long-running processes (we'd need to move the worker out). Vercel Cron on the Hobby plan caps at **once per day** ([docs](https://vercel.com/docs/cron-jobs/usage-and-pricing)), so we can't poll every minute. GitHub Actions cron has a minimum granularity of 5 minutes and is explicitly "best-effort, not guaranteed" — runs are often skipped during high load ([docs](https://docs.github.com/en/actions/using-workflows/events-that-trigger-workflows#schedule)). That breaks both the 60-second polling requirement and the 10-minute silence-detection window.
6. **AWS Lightsail / EC2 Free Tier / GCP free e2-micro / Azure free B1s** — all permanently-free or 12-month-free options require a credit card at signup with the same justification as Oracle. Same blocker as item 1.
7. **Self-host on my laptop + Cloudflare Tunnel** — technically possible (and Cloudflare Tunnel is genuinely free with no card), but my laptop is not online 24/7, which would itself trip the source-silence alert during normal sleep/lunch/commute hours and make the assignment's reliability story dishonest.

The system runs end-to-end **locally** (dashboard at `http://localhost:3000`, real USGS data flowing in every 60 s, all five Telegram alert types verified via the `pnpm tg:test` harness — see [`docs/QUICKSTART.md`](./docs/QUICKSTART.md)). The Telegram bot username is shared separately; once you `/start` it from your Telegram account and I have the worker running locally for an hour, you'll receive any high-severity events that occur in that window, plus a daily summary on request.

If you can spin up a small VM in your own account and share SSH access, deployment from there is **~10 minutes** end-to-end:

```bash
git clone <this repo>
cp .env.example .env  # add TELEGRAM_BOT_TOKEN, PUBLIC_HOSTNAME
docker compose -f infra/docker-compose.yml --env-file .env --profile prod up -d
# Caddy auto-issues TLS on first request; pnpm tg:setup registers the webhook.
```

CI ([`.github/workflows/ci.yml`](./.github/workflows/ci.yml)) builds multi-arch (`linux/arm64,linux/amd64`) images via GitHub Actions on every push to `main` and pushes to GHCR; the VM only needs `docker compose pull && up -d` to roll forward.

## Status of unit + integration tests

- **Shared package** (`packages/shared`): 28 tests — risk score (table-driven scenarios + saturation), USGS Zod parser against fixture, dedup-key determinism.
- **Telegram package** (`packages/telegram`): 9 tests — every alert template asserts the assignment-required fields are present.
- **Worker** (`apps/worker`): 1 test — fetcher fails gracefully on bad URL.
- **Web app** (`apps/web`): typecheck-only; the API routes are thin shells over PostgreSQL queries that are tested via the worker's PostGIS queries.

Run with `pnpm -r test`. CI runs the full suite + Next.js production build on every PR.

## What we deliberately did not build

See the "What we deliberately did NOT do" section of [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md). TL;DR: no auth (assignment is single-user; the `locations.user_id` column is already in place for the trivial migration when it's needed), no SMS/email (Telegram covers the "phone push" channel for free), no ML anomaly detection (explainable rules > opaque models for a safety product without labelled outcomes), no per-event detail enrichment, no native mobile app, no multi-region HA, no WebSockets (`refetchInterval: 30s` is sufficient for a human reading a dashboard), and no self-hosted geocoder (we proxy OSM Nominatim through `apps/web/src/app/api/geocode/route.ts` for forward + reverse lookups).

## License & contact

Single-author founding-engineer assignment. Submitting against the brief from [contact@kansha.care](mailto:contact@kansha.care).
