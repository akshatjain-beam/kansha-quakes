import { NextResponse, type NextRequest } from 'next/server';
import { sql } from 'drizzle-orm';
import { computeRiskScore, type RiskEvent } from '@kansha/shared';
import { getDb } from '@/lib/db';

export const runtime = 'nodejs';
export const revalidate = 0;
export const dynamic = 'force-dynamic';

interface LocRow {
  id: string;
  name: string;
  lat: number;
  lon: number;
  radius_km: number;
  min_alert_mag: number;
}

interface QuakeNearRow {
  id: string;
  mag: number | null;
  place: string | null;
  time: string;
  alert: string | null;
  url: string | null;
  lat: number;
  lon: number;
  distance_km: number;
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const db = getDb();

  const [loc] = (await db.execute(sql`
    SELECT id::text AS id, name, lat, lon, radius_km, min_alert_mag
    FROM locations WHERE id = ${id}::uuid
  `)) as unknown as LocRow[];
  if (!loc) return NextResponse.json({ error: 'not found' }, { status: 404 });

  // Counts and largest event for 24h / 7d / 30d.
  const [stats] = (await db.execute(sql`
    SELECT
      count(*) FILTER (WHERE time > now() - interval '24 hours')::int AS c24,
      count(*) FILTER (WHERE time > now() - interval '7 days')::int  AS c7,
      count(*) FILTER (WHERE time > now() - interval '30 days')::int AS c30,
      coalesce(max(mag) FILTER (WHERE time > now() - interval '24 hours'), 0) AS m24,
      coalesce(max(mag) FILTER (WHERE time > now() - interval '7 days'), 0)  AS m7,
      coalesce(max(mag) FILTER (WHERE time > now() - interval '30 days'), 0) AS m30
    FROM earthquakes
    WHERE ST_DWithin(
      geom,
      ST_SetSRID(ST_MakePoint(${loc.lon}, ${loc.lat}), 4326)::geography,
      ${loc.radius_km} * 1000
    )
  `)) as unknown as Array<{
    c24: number;
    c7: number;
    c30: number;
    m24: number;
    m7: number;
    m30: number;
  }>;

  // Nearby events for mini-map (last 30d).
  const nearby = (await db.execute(sql`
    SELECT
      id, mag, place, time, alert, url,
      ST_Y(geom::geometry) AS lat,
      ST_X(geom::geometry) AS lon,
      ST_Distance(geom, ST_SetSRID(ST_MakePoint(${loc.lon}, ${loc.lat}), 4326)::geography) / 1000.0 AS distance_km
    FROM earthquakes
    WHERE time > now() - interval '30 days'
      AND ST_DWithin(
        geom,
        ST_SetSRID(ST_MakePoint(${loc.lon}, ${loc.lat}), 4326)::geography,
        ${loc.radius_km} * 1000
      )
    ORDER BY time DESC
    LIMIT 200
  `)) as unknown as QuakeNearRow[];

  // Risk score: feed all 30d nearby events with magnitude into the formula.
  const events: RiskEvent[] = nearby
    .filter((e) => e.mag != null)
    .map((e) => ({
      mag: e.mag!,
      lat: e.lat,
      lon: e.lon,
      timeMs: new Date(e.time).getTime(),
    }));
  const risk = computeRiskScore(
    { lat: loc.lat, lon: loc.lon },
    loc.radius_km,
    events,
  );

  // Map top contributors back to event details.
  const topReasons = risk.topContributors.map((c) => {
    const e = nearby[c.eventIndex];
    return e
      ? {
          eqId: e.id,
          mag: e.mag,
          place: e.place,
          time: e.time,
          distanceKm: c.distanceKm,
          ageDays: c.ageDays,
          contribution: c.contribution,
        }
      : null;
  });

  return NextResponse.json({
    location: loc,
    counts: { '24h': stats?.c24 ?? 0, '7d': stats?.c7 ?? 0, '30d': stats?.c30 ?? 0 },
    largest: {
      '24h': stats?.m24 ?? 0,
      '7d': stats?.m7 ?? 0,
      '30d': stats?.m30 ?? 0,
    },
    risk: {
      score: risk.score,
      raw: risk.raw,
      eventsConsidered: risk.eventsConsidered,
      topContributors: topReasons.filter(Boolean),
    },
    nearby,
    thresholds: {
      minMag: loc.min_alert_mag,
      radiusKm: loc.radius_km,
    },
  });
}
