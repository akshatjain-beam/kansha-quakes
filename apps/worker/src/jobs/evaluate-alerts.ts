import { sql } from 'drizzle-orm';
import { getDb, alerts as alertsTable } from '@kansha/db';
import {
  highSeverityGlobalKey,
  highSeverityLocationKey,
  swarmKey,
} from '@kansha/shared';
import { logger } from '../logger.js';
import { getQueues } from '../queues.js';

interface QuakeRow extends Record<string, unknown> {
  id: string;
  mag: number | null;
  place: string | null;
  // `time` and `updated` arrive as whatever postgres-js gives back for
  // timestamptz — depending on driver config that's a JS Date OR a string like
  // "2026-05-18 11:25:30.45+00". We don't `.getTime()` on these directly; the
  // numeric `time_ms` field below is the canonical source for epoch math, and
  // the dispatch worker always normalises via `new Date(p.time)`.
  time: Date | string;
  updated: Date | string;
  /** Epoch ms, computed by Postgres so it's always a number we can do math on. */
  time_ms: number;
  alert: string | null;
  felt: number | null;
  url: string | null;
  depth_km: number | null;
  revised_count: number;
  lat: number;
  lon: number;
}

interface LocationRow extends Record<string, unknown> {
  id: string;
  name: string;
  lat: number;
  lon: number;
  radius_km: number;
  min_alert_mag: number;
  distance_km: number;
}

async function loadQuakes(ids: string[]): Promise<QuakeRow[]> {
  if (ids.length === 0) return [];
  const db = getDb();
  // postgres-js doesn't auto-cast a JS string[] to a Postgres text[] when
  // passed to ANY($1). Build an explicit IN-list of bound parameters instead;
  // Postgres handles thousands without breaking a sweat and we keep params
  // safely escaped.
  const idList = sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );
  const rows = await db.execute<QuakeRow>(sql`
    SELECT
      id, mag, place, time, updated, alert, felt, url, depth_km, revised_count,
      (extract(epoch from time) * 1000)::bigint AS time_ms,
      ST_Y(geom::geometry) AS lat,
      ST_X(geom::geometry) AS lon
    FROM earthquakes
    WHERE id IN (${idList})
  `);
  // postgres-js returns `bigint` columns as JS BigInt; coerce to Number so
  // arithmetic with Math.floor works downstream (safe up to year 287396 AD).
  return (rows as unknown as QuakeRow[]).map((r) => ({
    ...r,
    time_ms: typeof r.time_ms === 'bigint' ? Number(r.time_ms) : Number(r.time_ms),
  }));
}

async function findCoveringLocations(
  quake: QuakeRow,
): Promise<LocationRow[]> {
  if (quake.mag == null) return [];
  const db = getDb();
  const rows = await db.execute<LocationRow>(sql`
    SELECT
      id::text AS id,
      name,
      lat,
      lon,
      radius_km,
      min_alert_mag,
      ST_Distance(geom, ST_SetSRID(ST_MakePoint(${quake.lon}, ${quake.lat}), 4326)::geography) / 1000.0 AS distance_km
    FROM locations
    WHERE ${quake.mag} >= min_alert_mag
      AND ST_DWithin(
        geom,
        ST_SetSRID(ST_MakePoint(${quake.lon}, ${quake.lat}), 4326)::geography,
        radius_km * 1000
      )
  `);
  return rows as unknown as LocationRow[];
}

async function recordAlert(input: {
  kind: string;
  severity: string;
  eqId: string | null;
  payload: unknown;
  dedupKey: string;
}): Promise<boolean> {
  const db = getDb();
  // ON CONFLICT DO NOTHING returns 0 rows when dedup absorbs.
  const rows = await db.execute<{ id: string }>(sql`
    INSERT INTO alerts (kind, severity, eq_id, payload, dedup_key)
    VALUES (${input.kind}, ${input.severity}, ${input.eqId}, ${JSON.stringify(input.payload)}::jsonb, ${input.dedupKey})
    ON CONFLICT (dedup_key) DO NOTHING
    RETURNING id
  `);
  const arr = rows as unknown as Array<{ id: string }>;
  return arr.length > 0;
}

async function enqueueDispatch(alertId: string, kind: string): Promise<void> {
  await getQueues().tgSend.add(
    'dispatch',
    { alertId, kind },
    { removeOnComplete: 200, removeOnFail: 100, attempts: 3, backoff: { type: 'exponential', delay: 1000 } },
  );
}

/**
 * Detect a swarm centred on the new event: count earthquakes within 200 km
 * over the last 30 minutes, including the new event itself.
 */
async function checkSwarm(quake: QuakeRow): Promise<{
  count: number;
  largestMag: number;
  smallestMag: number;
  centroidLat: number;
  centroidLon: number;
} | null> {
  const db = getDb();
  const rows = await db.execute<{
    cnt: number;
    largest: number | null;
    smallest: number | null;
    cx: number | null;
    cy: number | null;
  }>(sql`
    SELECT
      count(*)::int AS cnt,
      max(mag) AS largest,
      min(mag) AS smallest,
      avg(ST_X(geom::geometry)) AS cx,
      avg(ST_Y(geom::geometry)) AS cy
    FROM earthquakes
    WHERE time > now() - interval '30 minutes'
      AND ST_DWithin(
        geom,
        ST_SetSRID(ST_MakePoint(${quake.lon}, ${quake.lat}), 4326)::geography,
        200000
      )
  `);
  const r = (rows as unknown as Array<{
    cnt: number;
    largest: number | null;
    smallest: number | null;
    cx: number | null;
    cy: number | null;
  }>)[0];
  if (!r || r.cnt <= 5) return null;
  return {
    count: r.cnt,
    largestMag: r.largest ?? 0,
    smallestMag: r.smallest ?? 0,
    centroidLat: r.cy ?? quake.lat,
    centroidLon: r.cx ?? quake.lon,
  };
}

export async function evaluateAlerts(input: {
  newIds: string[];
  revisedIds: string[];
}): Promise<{ fired: number }> {
  const allIds = [...input.newIds, ...input.revisedIds];
  if (allIds.length === 0) return { fired: 0 };

  const quakes = await loadQuakes(allIds);
  let fired = 0;

  for (const q of quakes) {
    if (q.mag == null) continue;
    if (!Number.isFinite(q.mag)) continue;

    const isRevision = input.revisedIds.includes(q.id);
    const revSuffix = isRevision ? q.revised_count : 0;

    // Rule 1a: global high-severity (M >= 5)
    if (q.mag >= 5.0) {
      const key = highSeverityGlobalKey(q.id, revSuffix);
      const recorded = await recordAlert({
        kind: 'high_severity_global',
        severity: q.mag >= 6 ? 'high' : 'medium',
        eqId: q.id,
        dedupKey: key,
        payload: q,
      });
      if (recorded) {
        fired++;
        const inserted = await getDb().execute<{ id: string }>(
          sql`SELECT id::text FROM alerts WHERE dedup_key = ${key} LIMIT 1`,
        );
        const row = (inserted as unknown as Array<{ id: string }>)[0];
        if (row) await enqueueDispatch(row.id, 'high_severity_global');
      }
    }

    // Rule 1b: per-location. The SQL inside findCoveringLocations applies each
    // location's own min_alert_mag, so we can't pre-filter on a global floor
    // without breaking users who configure a sub-4 threshold. The query is
    // indexed (GIST on geom) and bounded by ~3 locations, so running it on
    // every event is cheap.
    {
      const covering = await findCoveringLocations(q);
      for (const loc of covering) {
        const key = highSeverityLocationKey(loc.id, q.id, revSuffix);
        const recorded = await recordAlert({
          kind: 'high_severity_location',
          severity: 'medium',
          eqId: q.id,
          dedupKey: key,
          payload: { ...q, locationId: loc.id, locationName: loc.name, distanceKm: loc.distance_km },
        });
        if (recorded) {
          fired++;
          const inserted = await getDb().execute<{ id: string }>(
            sql`SELECT id::text FROM alerts WHERE dedup_key = ${key} LIMIT 1`,
          );
          const row = (inserted as unknown as Array<{ id: string }>)[0];
          if (row) await enqueueDispatch(row.id, 'high_severity_location');
        }
      }
    }

    // Rule 2: swarm (only for new events; revisions don't trigger fresh swarm checks)
    if (!isRevision) {
      const swarm = await checkSwarm(q);
      if (swarm) {
        const key = swarmKey(swarm.centroidLat, swarm.centroidLon, q.time_ms);
        const recorded = await recordAlert({
          kind: 'swarm',
          severity: 'medium',
          eqId: null,
          dedupKey: key,
          payload: { ...swarm, placeHint: q.place },
        });
        if (recorded) {
          fired++;
          const inserted = await getDb().execute<{ id: string }>(
            sql`SELECT id::text FROM alerts WHERE dedup_key = ${key} LIMIT 1`,
          );
          const row = (inserted as unknown as Array<{ id: string }>)[0];
          if (row) await enqueueDispatch(row.id, 'swarm');
        }
      }
    }
  }

  if (fired > 0) {
    logger.info({ fired, considered: quakes.length }, '[alerts] fired');
  }
  return { fired };
}
