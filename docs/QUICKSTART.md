# Quickstart — local dev in ~10 minutes

This is the fastest path from a fresh clone to a fully-working local instance, including a working Telegram bot delivering real alerts to your phone.

If you want to deploy to production: the application is fully Docker-Composed (`infra/docker-compose.yml` with a `prod` profile, Caddy auto-TLS, multi-arch GHCR images built by [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)). The submission README has a "Why there's no live deployment" section that explains the host-selection trade-offs encountered.

---

## What you'll have at the end

- Dashboard at <http://localhost:3000>, polling USGS every 60s.
- Backfill of ~10–15k quakes from the past month already loaded.
- A Telegram bot you can `/start`, `/risk`, `/locations` etc.
- The ability to fire any of the 5 alert types on demand (no need to wait for a real M5).

---

## 0. Prerequisites

| Tool | Version | Check |
|---|---|---|
| Node | ≥ 22 | `node -v` |
| pnpm | ≥ 10 | `pnpm -v`  (`npm i -g pnpm@10` if missing) |
| Docker + Compose plugin | any recent | `docker version && docker compose version` |
| Telegram account + a chat with [@BotFather](https://t.me/BotFather) | — | optional, only needed for §4–§5 |

If you're on macOS and Docker Desktop is installed but not running, start it first — Compose needs the daemon up.

---

## 1. Clone + env

```bash
git clone https://github.com/<you>/kansha-quakes.git
cd kansha-quakes

cp .env.example .env
```

Defaults in `.env.example` are correct for local dev — only edit if §4 (Telegram) tells you to.

---

## 2. Bring up Postgres + Redis

```bash
docker compose -f infra/docker-compose.yml --env-file .env up -d postgres redis
```

This starts:

- `postgres:16` with PostGIS extensions on `localhost:5432`
- `redis:7` on `localhost:6379`

Verify with:

```bash
docker compose -f infra/docker-compose.yml --env-file .env ps
# both rows should be "healthy"
```

---

## 3. Install + migrate + boot the two processes

```bash
# install once
pnpm install

# build the workspace packages so the worker + web can import them
pnpm --filter @kansha/shared --filter @kansha/db --filter @kansha/telegram build

# create the schema (idempotent)
pnpm db:migrate
```

Now in **two separate terminals**:

```bash
# terminal 1 — the worker (does the backfill + every-60s polling + alerts)
pnpm dev:worker
```

You should see, within ~30 s:

```
[boot] backfill enqueued
[boot] poll-live repeat scheduler armed
[poll] ok 4 new, 0 revised
[poll] ok 0 new, 0 revised
```

```bash
# terminal 2 — the dashboard
pnpm dev:web
```

Open <http://localhost:3000>. The map populates as backfill streams events into Postgres. The "System" badge in the top right should turn green within a minute and tick a fresh "last poll" age every second.

> If `dev:web` complains about `DATABASE_URL` being unset, the `.env` symlink to `apps/web/.env` is missing. Run: `ln -sf "$(pwd)/.env" apps/web/.env`.

---

## 4. Telegram bot — local testing (no public URL needed)

This is the recommended path for local dev. The bot uses **long-polling** instead of webhooks, so you don't need to expose your laptop with `ngrok` or similar.

### 4.1 Create the bot (one-time)

1. Open [@BotFather](https://t.me/BotFather) in Telegram.
2. Send `/newbot`, follow the prompts.
3. Capture the token it returns — looks like `1234567890:ABC-Def...`.

### 4.2 Add the token to `.env`

```bash
# .env  (edit and re-save)
TELEGRAM_BOT_TOKEN=1234567890:ABC-Def...
```

> **Important:** the worker reads `TELEGRAM_BOT_TOKEN` once at boot. If `pnpm dev:worker` is already running, **stop it (Ctrl-C) and start it again** so it picks up the new env. Otherwise the dispatcher will silently skip every alert with `[dispatch] TELEGRAM_BOT_TOKEN unset, skipping`.

### 4.3 Start the bot in long-polling mode

In a **third** terminal (keep the worker + web running):

```bash
pnpm tg:poll
```

Expected output:

```
Bot online as @your_bot_name. Open https://t.me/your_bot_name and send /start.
Press Ctrl-C to stop.
Polling for updates.
```

### 4.4 Talk to the bot

Open `https://t.me/<your-bot-name>` in Telegram and try:

| Command | What you should see |
|---|---|
| `/start` | Welcome message; you are now subscribed. |
| `/help` | Same welcome message — list of commands. |
| `/risk` | Current risk score for each saved location. (Add some at <http://localhost:3000/locations> first.) |
| `/health` | Time since last successful USGS poll + 1h success rate. |
| `/locations` | Lists your saved locations + their thresholds. |
| `/mute 2` | Mute alerts for 2 hours. |
| `/timezone Asia/Kolkata` | Set your local TZ for the daily summary. |
| `/stop` | Unsubscribe. |

If commands hang silently, check the `pnpm tg:poll` terminal for grammy errors.

---

## 5. Outbound alerts — fire them on demand

Real alerts only fire when a real M5 happens, which could be days. To exercise the entire pipeline now, use the test harness:

```bash
pnpm tg:test high       # global high-severity (synthetic M5.5, off the coast of nowhere)
pnpm tg:test location   # per-location alert ~50 km N of YOUR first saved location,
                        # at M(min_alert_mag+1.0) so it always fires regardless of threshold.
                        # Requires at least one location at /locations.
pnpm tg:test swarm      # 7 quakes within 200 km in a 30-min window (synthetic, near Greece)
pnpm tg:test silence    # source-silence (temporarily relabels recent poll_ok rows so the
                        # silence-watch worker sees a >10 min gap; `clean` restores them)
pnpm tg:test summary    # daily summary right now (sets each chat's summary_hour_local
                        # to the current local hour and clears today's dedup row)
pnpm tg:test all        # fire all five sequentially with 6 s gaps
pnpm tg:test clean      # remove synthetic events + their alerts (scoped — won't touch
                        # real production alerts; see `pnpm tg:test help`)
```

Each command:

1. Inserts synthetic events into the `earthquakes` table.
2. Enqueues a real BullMQ alert-evaluation job.
3. The worker picks it up, evaluates rules, builds the message, hits `bot.api.sendMessage` → your Telegram client buzzes within ~5 s.

> Same caveat: the worker must be running with the bot token in its env. If the alert doesn't arrive, the *first* place to look is the worker's stdout — it logs `[dispatch] sent` or `[dispatch] error: …` for every attempt.

When you're done, **always run `pnpm tg:test clean`** so synthetic events don't pollute the real dashboard.

---

## 6. Adding locations (with auto-geocoding)

1. Open <http://localhost:3000/locations>.
2. Either:
   - **Type a place name** ("Delhi", "Bangalore", "Mom's place in Tokyo") — after a 600 ms debounce, lat/lon auto-fill from OpenStreetMap Nominatim, with a green "✨ Found coordinates …" confirmation.
   - **Type lat/lon manually** — a "Suggested name: [San Francisco]" pill appears that you can click to apply, with the full address shown for disambiguation.
   - **Click a preset chip** (Tokyo, Mumbai, San Francisco, Istanbul, Mexico City, Jakarta) for instant fill.
3. Tweak radius (default 500 km) and min alert magnitude (default M4.0).
4. Hit **Add**. The location now drives the per-location risk score, mini-map, and per-location alerts.

You can have up to 3 locations. Geocoding goes through `/api/geocode` (a server-side proxy to OpenStreetMap Nominatim — the proxy is required because Nominatim's usage policy mandates a custom `User-Agent`, which can only be set from a server).

---

## 7. Useful one-shots

```bash
pnpm -r test                        # full test suite (vitest)
pnpm -r typecheck                   # workspace TypeScript check
pnpm -r lint                        # eslint
pnpm --filter @kansha/worker ingest:dry   # parse fixtures end-to-end without DB or network
curl -s http://localhost:3000/api/health | jq   # human-readable system status
```

---

## 8. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `pnpm dev:worker` exits with `DATABASE_URL is not set` | `.env` not loaded (often after `pnpm --filter` changed cwd). | Run from the repo root. The script explicitly loads root `.env`. |
| Health badge stays red | Postgres or Redis container not running. | `docker compose -f infra/docker-compose.yml --env-file .env up -d postgres redis` |
| Backfill seems stuck | A previous run failed all attempts and left the singleton in BullMQ's `failed` set. | Restart the worker — it self-heals on boot (see the boot logic in `apps/worker/src/index.ts`). |
| Bot prints `Bad Request: can't parse entities…` | Edited a MarkdownV2 template without escaping `>`, `.`, `!`, `(`, `)`, etc. | Wrap dynamic strings in `escapeMd()`. |
| `pnpm tg:test` does nothing visible | Worker is running with stale env (no bot token). | Restart `pnpm dev:worker`. |
| Adding a location stores it at (0, 0) | You're on a stale build. | The current code rejects this; pull latest and `pnpm --filter @kansha/shared --filter @kansha/db --filter @kansha/telegram build`. |
| Auto-geocoding never returns | Outbound HTTP to `nominatim.openstreetmap.org` blocked by your network. | Use the city presets, or paste coordinates manually. |

---

## 9. Where to go next

- Architecture overview: [`ARCHITECTURE.md`](./ARCHITECTURE.md)
- USGS field-by-field rationale: [`METRICS.md`](./METRICS.md)
