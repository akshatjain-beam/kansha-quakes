import { sql } from 'drizzle-orm';
import { getDb } from '@kansha/db';
import {
  normalizeFeature,
  type UsgsFeatureCollection,
  type NormalizedQuake,
} from '@kansha/shared';
import { logger } from './logger.js';

export interface UpsertSummary {
  inserted: string[];
  updated: string[];
  skipped: number;
}

/**
 * Bulk upsert with watermark dedup. The WHERE clause prevents older USGS
 * snapshots from overwriting newer ones, even if poll order is shuffled.
 *
 * Returns lists of (inserted, updated) USGS event ids. Used to drive alert
 * evaluation downstream.
 */
export async function upsertQuakes(
  collection: UsgsFeatureCollection,
): Promise<UpsertSummary> {
  const normalized: NormalizedQuake[] = [];
  let skipped = 0;
  for (const f of collection.features) {
    const n = normalizeFeature(f);
    if (!n) {
      skipped++;
      continue;
    }
    // Filter out non-earthquake event types from alerting/risk inputs;
    // we still surface them for inspection if surface decides to widen later.
    // For now, store only earthquakes to keep risk-score honest.
    if (n.type !== 'earthquake') {
      skipped++;
      continue;
    }
    normalized.push(n);
  }

  if (normalized.length === 0) {
    return { inserted: [], updated: [], skipped };
  }

  const db = getDb();
  const inserted: string[] = [];
  const updated: string[] = [];

  // Postgres has a parameter limit (~65k); chunk to keep batches safe.
  const BATCH = 200;
  for (let i = 0; i < normalized.length; i += BATCH) {
    const batch = normalized.slice(i, i + BATCH);

    // Build a VALUES clause; postgres-js handles parameter typing for us.
    // We rely on RETURNING + the (xmax = 0) trick to know what was inserted vs updated.
    const valuesSql = sql.join(
      batch.map(
        (n) => sql`(
          ${n.id},
          ${n.mag},
          ${n.place},
          to_timestamp(${n.time.getTime() / 1000}),
          to_timestamp(${n.updated.getTime() / 1000}),
          ${n.felt},
          ${n.cdi},
          ${n.mmi},
          ${n.alert},
          ${n.status},
          ${n.tsunami},
          ${n.sig},
          ${n.magType},
          ${n.type},
          ${n.url},
          ${n.detailUrl},
          ${n.depthKm},
          ST_SetSRID(ST_MakePoint(${n.lon}, ${n.lat}), 4326),
          ${JSON.stringify(n.raw)}
        )`,
      ),
      sql`, `,
    );

    // Type-coerce every column at the SELECT site. Postgres infers VALUES
    // column types from the first row; if any nullable numeric is NULL there
    // (very common for tiny events with no `mag`), it defaults to text and
    // then INSERT into a typed table blows up. Explicit casts pin types.
    const rows = await db.execute<{ id: string; was_inserted: boolean }>(sql`
      WITH input(id, mag, place, time, updated, felt, cdi, mmi, alert, status,
                 tsunami, sig, mag_type, type, url, detail_url, depth_km, geom, raw) AS (
        VALUES ${valuesSql}
      )
      INSERT INTO earthquakes
        (id, mag, place, time, updated, felt, cdi, mmi, alert, status,
         tsunami, sig, mag_type, type, url, detail_url, depth_km, geom, raw)
      SELECT
        id::text,
        mag::double precision,
        place::text,
        time::timestamptz,
        updated::timestamptz,
        felt::int,
        cdi::double precision,
        mmi::double precision,
        alert::text,
        status::text,
        tsunami::boolean,
        sig::int,
        mag_type::text,
        type::text,
        url::text,
        detail_url::text,
        depth_km::double precision,
        geom::geography(Point, 4326),
        raw::jsonb
      FROM input
      ON CONFLICT (id) DO UPDATE SET
        mag           = EXCLUDED.mag,
        place         = EXCLUDED.place,
        time          = EXCLUDED.time,
        updated       = EXCLUDED.updated,
        felt          = EXCLUDED.felt,
        cdi           = EXCLUDED.cdi,
        mmi           = EXCLUDED.mmi,
        alert         = EXCLUDED.alert,
        status        = EXCLUDED.status,
        tsunami       = EXCLUDED.tsunami,
        sig           = EXCLUDED.sig,
        mag_type      = EXCLUDED.mag_type,
        type          = EXCLUDED.type,
        url           = EXCLUDED.url,
        detail_url    = EXCLUDED.detail_url,
        depth_km      = EXCLUDED.depth_km,
        geom          = EXCLUDED.geom,
        raw           = EXCLUDED.raw,
        revised_count = earthquakes.revised_count + 1
      WHERE EXCLUDED.updated > earthquakes.updated
      RETURNING id, (xmax = 0) AS was_inserted
    `);

    for (const r of rows as Array<{ id: string; was_inserted: boolean }>) {
      if (r.was_inserted) inserted.push(r.id);
      else updated.push(r.id);
    }
  }

  logger.debug(
    { inserted: inserted.length, updated: updated.length, skipped },
    'upsert complete',
  );
  return { inserted, updated, skipped };
}
