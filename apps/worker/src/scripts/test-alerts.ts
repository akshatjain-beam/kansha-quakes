/**
 * One-shot Telegram alert test harness.
 *
 * Each subcommand inserts the right rows / enqueues the right jobs to make
 * the running worker fire ONE real alert through the production pipeline
 * (evaluate-alerts -> alerts table -> tg-send queue -> dispatch-alert ->
 * Telegram). All artifacts are tagged "test-..." and cleaned up on `clean`.
 *
 *   pnpm tg:test high          # M5.5 global high-severity
 *   pnpm tg:test location      # M(min+1) ~50 km north of YOUR first saved location
 *   pnpm tg:test swarm         # 7 small quakes near Greece
 *   pnpm tg:test silence       # source-silence (>10 min)
 *   pnpm tg:test summary       # forces today's daily summary
 *   pnpm tg:test all           # run all five in sequence
 *   pnpm tg:test clean         # remove test events + their alerts (scoped to test prefix + recency)
 */
import { config as loadEnv } from 'dotenv';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: join(__dirname, '..', '..', '..', '..', '.env') });
loadEnv();

import { sql } from 'drizzle-orm';
import { Queue } from 'bullmq';
import { getDb, closeDb } from '@kansha/db';

const TEST_PREFIX = 'test-tg-';
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';

function redisConn() {
  // ioredis URL parsing
  const url = new URL(REDIS_URL);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.password ? { password: url.password } : {}),
  };
}

async function ensureRecipient() {
  const db = getDb();
  const rows = (await db.execute(sql`
    SELECT count(*)::int AS n FROM telegram_chats
    WHERE is_active = true AND (muted_until IS NULL OR muted_until < now())
  `)) as unknown as Array<{ n: number }>;
  const n = rows[0]?.n ?? 0;
  if (n === 0) {
    console.error(
      '✗ No active Telegram chats found. Send /start to your bot first, then re-run.',
    );
    process.exit(1);
  }
  console.log(`✓ ${n} active chat(s) will receive the alert.`);
}

async function fireGlobal() {
  console.log('\n→ Firing high-severity GLOBAL (M5.5, off the coast of nowhere)...');
  const db = getDb();
  const id = `${TEST_PREFIX}global-${Date.now()}`;

  await db.execute(sql`
    INSERT INTO earthquakes
      (id, mag, place, time, updated, status, tsunami, sig, mag_type, type, url,
       depth_km, geom, raw)
    VALUES
      (${id}, 5.5, '120 km W of Test Island (synthetic)',
       now() - interval '2 minutes', now(),
       'reviewed', false, 600, 'Mw', 'earthquake',
       'https://earthquake.usgs.gov/earthquakes/eventpage/test',
       12,
       ST_SetSRID(ST_MakePoint(-150.0, 0.0), 4326)::geography,
       '{"synthetic":true}'::jsonb)
  `);

  const q = new Queue('evaluate-alerts', { connection: redisConn() });
  await q.add('evaluate', { newIds: [id], revisedIds: [] });
  await q.close();
  console.log(`  enqueued evaluate for id=${id}`);
}

async function fireLocation() {
  const db = getDb();

  // Pick the user's first configured location so the synthetic quake is
  // guaranteed to be within range. The earlier hardcoded "Tokyo" was a footgun:
  // if the user didn't have Tokyo saved, the alert silently never fired because
  // PostGIS ST_DWithin filtered it out.
  const locs = (await db.execute(sql`
    SELECT id::text AS id, name, lat, lon, radius_km, min_alert_mag
    FROM locations
    ORDER BY created_at ASC
    LIMIT 1
  `)) as unknown as Array<{
    id: string;
    name: string;
    lat: number;
    lon: number;
    radius_km: number;
    min_alert_mag: number;
  }>;
  if (locs.length === 0) {
    console.error('  ✗ No locations configured. Add one at /locations first.');
    return;
  }
  const loc = locs[0]!;

  // Place the synthetic quake ~50 km north of the location so it's well inside
  // any sane radius (default 500 km). 1° latitude ≈ 111 km, so 0.45° ≈ 50 km.
  const quakeLat = loc.lat + 0.45;
  const quakeLon = loc.lon;
  // Pin the magnitude 1.0 above the location's own threshold so the alert
  // ALWAYS fires regardless of how the user has tuned `min_alert_mag`.
  const mag = Math.min(8.5, Math.max(4.2, loc.min_alert_mag + 1.0));

  console.log(
    `\n→ Firing high-severity LOCATION (M${mag.toFixed(1)}, ~50 km N of "${loc.name}")...`,
  );

  const id = `${TEST_PREFIX}loc-${Date.now()}`;
  await db.execute(sql`
    INSERT INTO earthquakes
      (id, mag, place, time, updated, status, tsunami, sig, mag_type, type, url,
       depth_km, geom, raw)
    VALUES
      (${id}, ${mag}, ${`50 km N of ${loc.name} (synthetic)`},
       now() - interval '1 minute', now(),
       'reviewed', false, 250, 'mb', 'earthquake',
       'https://earthquake.usgs.gov/earthquakes/eventpage/test',
       30,
       ST_SetSRID(ST_MakePoint(${quakeLon}, ${quakeLat}), 4326)::geography,
       '{"synthetic":true}'::jsonb)
  `);

  const q = new Queue('evaluate-alerts', { connection: redisConn() });
  await q.add('evaluate', { newIds: [id], revisedIds: [] });
  await q.close();
  console.log(`  enqueued evaluate for id=${id} at (${quakeLat.toFixed(4)}, ${quakeLon.toFixed(4)})`);
}

async function fireSwarm() {
  console.log('\n→ Firing SWARM (7 small quakes within 200 km, last 30 min)...');
  const db = getDb();

  // Cluster around central Greece (38.1°N, 22.4°E), all within 30 min
  const baseLat = 38.1;
  const baseLon = 22.4;
  const ids: string[] = [];
  for (let i = 0; i < 7; i++) {
    const id = `${TEST_PREFIX}swarm-${Date.now()}-${i}`;
    ids.push(id);
    const dLat = (Math.random() - 0.5) * 0.6; // ~±33 km
    const dLon = (Math.random() - 0.5) * 0.6;
    const mag = 2.0 + Math.random() * 1.8; // M2.0..M3.8
    const minutesAgo = Math.floor(Math.random() * 25); // 0..25 min
    await db.execute(sql`
      INSERT INTO earthquakes
        (id, mag, place, time, updated, status, tsunami, sig, mag_type, type, url,
         depth_km, geom, raw)
      VALUES
        (${id}, ${mag}, 'Central Greece (synthetic swarm)',
         now() - (${minutesAgo}::int * interval '1 minute'), now(),
         'reviewed', false, 50, 'mb', 'earthquake',
         'https://earthquake.usgs.gov/earthquakes/eventpage/test',
         8,
         ST_SetSRID(ST_MakePoint(${baseLon + dLon}, ${baseLat + dLat}), 4326)::geography,
         '{"synthetic":true}'::jsonb)
    `);
  }

  // We send ALL ids as new — only the most recent one will trigger the
  // swarm check (which counts neighbours over the last 30 min).
  const q = new Queue('evaluate-alerts', { connection: redisConn() });
  await q.add('evaluate', { newIds: ids, revisedIds: [] });
  await q.close();
  console.log(`  enqueued evaluate for ${ids.length} ids`);
}

async function fireSilence() {
  console.log('\n→ Firing SOURCE-SILENCE (no successful poll for 12 min)...');
  const db = getDb();

  // Push a fake "old success" so checkSourceSilence sees a 12-minute gap.
  // We DO NOT actually break polling; we just back-date the latest poll_ok
  // by inserting a fake one-and-done row that's older than the threshold.
  // The silence-watch worker reads `max(at)` of poll_ok, so we need to make
  // *all* poll_ok rows older than 10 min. Easiest: temporarily relabel.
  await db.execute(sql`
    UPDATE system_events
    SET kind = 'poll_ok_test_paused'
    WHERE kind = 'poll_ok' AND at > now() - interval '20 minutes'
  `);

  const { Queue: BQ } = await import('bullmq');
  const q = new BQ('silence-watch', { connection: redisConn() });
  await q.add('check', {});
  await q.close();
  console.log('  enqueued silence-watch check; alert should fire within ~5s.');
  console.log(
    '  ⚠ Recent poll_ok rows are temporarily renamed; `pnpm tg:test clean` restores them.',
  );
}

async function fireSummary() {
  console.log('\n→ Firing DAILY SUMMARY (forces it for the active chat)...');
  const db = getDb();

  // Set every active chat's summary_hour_local to the current local hour so
  // the next 15-min summary tick will pick them up. Also clear today's
  // dedup key so we can re-fire if needed.
  const today = new Date().toISOString().slice(0, 10);
  await db.execute(sql`
    UPDATE telegram_chats
    SET summary_hour_local = EXTRACT(hour FROM (now() AT TIME ZONE timezone))::int
    WHERE is_active = true
  `);
  await db.execute(sql`
    DELETE FROM alerts WHERE kind = 'summary_daily' AND dedup_key LIKE ${`summary:%:${today}`}
  `);

  const q = new Queue('summary-daily', { connection: redisConn() });
  await q.add('tick', {});
  await q.close();
  console.log('  enqueued summary tick; should arrive within ~5s.');
}

async function clean() {
  console.log('\n→ Cleaning up test artifacts...');
  const db = getDb();

  // 1) High-severity alerts (global + per-location) are linked to test
  //    earthquakes via eq_id — safe, exact match on TEST_PREFIX.
  const highDeleted = (await db.execute(sql`
    DELETE FROM alerts
    WHERE eq_id IN (SELECT id FROM earthquakes WHERE id LIKE ${TEST_PREFIX + '%'})
    RETURNING id
  `)) as unknown as Array<{ id: string }>;

  // 2) Swarm alerts have eq_id=NULL but their centroid sits near a synthetic
  //    cluster. To avoid wiping real swarm alerts, scope to alerts created
  //    within the last 2 hours AND whose centroid is within 500 km of any
  //    still-present synthetic earthquake. (After the high-severity deletion
  //    above runs FIRST, eq_id-linked alerts are already gone; swarm/silence
  //    we attack by recency + payload provenance below.)
  //
  //    Swarms produced by fireSwarm() store the centroid in the payload, so
  //    we can also match by payload->>'placeHint' = 'Central Greece (synthetic swarm)'.
  const swarmDeleted = (await db.execute(sql`
    DELETE FROM alerts
    WHERE kind = 'swarm'
      AND at > now() - interval '2 hours'
      AND payload->>'placeHint' LIKE '%synthetic%'
    RETURNING id
  `)) as unknown as Array<{ id: string }>;

  // 3) Source-silence alerts also have eq_id=NULL. We delete recent ones; the
  //    silence-watch worker will re-fire if real silence is happening.
  const silenceDeleted = (await db.execute(sql`
    DELETE FROM alerts
    WHERE kind = 'source_silence'
      AND at > now() - interval '2 hours'
    RETURNING id
  `)) as unknown as Array<{ id: string }>;

  // 4) Daily summary dedup rows for "today" — so a re-run of `summary` works.
  const summaryDeleted = (await db.execute(sql`
    DELETE FROM alerts
    WHERE kind = 'summary_daily'
      AND at > now() - interval '6 hours'
    RETURNING id
  `)) as unknown as Array<{ id: string }>;

  // 5) The synthetic earthquakes themselves.
  const quakesDeleted = (await db.execute(sql`
    DELETE FROM earthquakes WHERE id LIKE ${TEST_PREFIX + '%'} RETURNING id
  `)) as unknown as Array<{ id: string }>;

  // 6) Restore poll_ok rows that fireSilence() relabeled. The previous version
  //    relied on `db.execute(UPDATE …).count` which is always undefined for
  //    postgres-js without RETURNING. Use RETURNING 1 so we get an actual count.
  const restored = (await db.execute(sql`
    UPDATE system_events SET kind = 'poll_ok'
    WHERE kind = 'poll_ok_test_paused'
    RETURNING 1
  `)) as unknown as Array<unknown>;

  const total =
    highDeleted.length +
    swarmDeleted.length +
    silenceDeleted.length +
    summaryDeleted.length;

  console.log(`  alerts deleted:            ${total}`);
  console.log(`    ├─ high-severity (test eq_id):  ${highDeleted.length}`);
  console.log(`    ├─ swarm (synthetic placeHint): ${swarmDeleted.length}`);
  console.log(`    ├─ source-silence (≤2h old):    ${silenceDeleted.length}`);
  console.log(`    └─ summary_daily (≤6h old):     ${summaryDeleted.length}`);
  console.log(`  synthetic earthquakes deleted: ${quakesDeleted.length}`);
  console.log(`  poll_ok rows restored:        ${restored.length}`);
}

async function main() {
  const cmd = (process.argv[2] ?? 'help').toLowerCase();
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(`
Usage: pnpm tg:test <command>

Commands:
  high       Fire a global high-severity alert (M5.5, off the coast of nowhere)
  location   Fire a per-location alert ~50 km N of YOUR first saved location,
             with a magnitude 1.0 above that location's own min_alert_mag.
  swarm      Fire a swarm alert (7 small quakes within 200 km in 30 min)
  silence    Fire a source-silence alert (>10 min ingestion gap)
  summary    Force today's daily summary to your chat
  all        Run all five sequentially (with 6s gaps so order is clear)
  clean      Remove synthetic events + their alerts. Scoped:
             - high-severity: by eq_id LIKE 'test-tg-%'
             - swarm: by payload->>'placeHint' LIKE '%synthetic%' AND ≤2h old
             - source-silence: ≤2h old (silence-watch will re-fire if real)
             - summary_daily: ≤6h old
             - restores system_events.kind = 'poll_ok' that fireSilence relabeled
`);
    process.exit(0);
  }

  if (cmd !== 'clean') await ensureRecipient();

  switch (cmd) {
    case 'high':     await fireGlobal();   break;
    case 'location': await fireLocation(); break;
    case 'swarm':    await fireSwarm();    break;
    case 'silence':  await fireSilence();  break;
    case 'summary':  await fireSummary();  break;
    case 'all':
      await fireGlobal();   await sleep(6000);
      await fireLocation(); await sleep(6000);
      await fireSwarm();    await sleep(6000);
      await fireSilence();  await sleep(6000);
      await fireSummary();
      break;
    case 'clean':    await clean();        break;
    default:
      console.error(`unknown command: ${cmd}. run \`pnpm tg:test help\``);
      process.exit(1);
  }
  console.log('\nDone. Check your Telegram chat. Run `pnpm tg:test clean` afterward.');
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

main()
  .then(async () => {
    await closeDb();
    process.exit(0);
  })
  .catch(async (e) => {
    console.error(e);
    await closeDb();
    process.exit(1);
  });
