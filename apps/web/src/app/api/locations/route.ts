import { NextResponse, type NextRequest } from 'next/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_LOCATIONS = 3;

const NewLocSchema = z.object({
  name: z.string().min(1).max(80),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  radiusKm: z.number().int().min(10).max(2000).default(500),
  minAlertMag: z.number().min(0).max(10).default(4.0),
});

export async function GET() {
  const db = getDb();
  const rows = (await db.execute(sql`
    SELECT
      id::text AS id,
      name,
      lat,
      lon,
      radius_km,
      min_alert_mag,
      created_at
    FROM locations
    ORDER BY created_at ASC
  `)) as unknown as Array<{
    id: string;
    name: string;
    lat: number;
    lon: number;
    radius_km: number;
    min_alert_mag: number;
    created_at: string;
  }>;
  return NextResponse.json({ items: rows });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = NewLocSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid body', details: parsed.error.issues },
      { status: 400 },
    );
  }

  const db = getDb();

  const countRows = (await db.execute(sql`
    SELECT count(*)::int AS n FROM locations WHERE user_id = 'default'
  `)) as unknown as Array<{ n: number }>;
  const n = countRows[0]?.n ?? 0;
  if (n >= MAX_LOCATIONS) {
    return NextResponse.json(
      { error: `Maximum ${MAX_LOCATIONS} locations` },
      { status: 409 },
    );
  }

  const { name, lat, lon, radiusKm, minAlertMag } = parsed.data;
  const inserted = (await db.execute(sql`
    INSERT INTO locations (name, lat, lon, geom, radius_km, min_alert_mag)
    VALUES (
      ${name},
      ${lat},
      ${lon},
      ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326)::geography,
      ${radiusKm},
      ${minAlertMag}
    )
    RETURNING id::text AS id, name, lat, lon, radius_km, min_alert_mag
  `)) as unknown as Array<{
    id: string;
    name: string;
    lat: number;
    lon: number;
    radius_km: number;
    min_alert_mag: number;
  }>;
  return NextResponse.json({ item: inserted[0] }, { status: 201 });
}
