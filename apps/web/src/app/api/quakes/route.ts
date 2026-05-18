import { NextResponse, type NextRequest } from 'next/server';
import { sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';

export const runtime = 'nodejs';
export const revalidate = 0;
export const dynamic = 'force-dynamic';

const WINDOWS = {
  '1h': "1 hour",
  '24h': "24 hours",
  '7d': "7 days",
  '30d': "30 days",
} as const;
type WindowKey = keyof typeof WINDOWS;

const MAX_FEATURES = 1000;

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const winRaw = url.searchParams.get('window') as WindowKey | null;
  const window = (winRaw && WINDOWS[winRaw] ? winRaw : '24h') as WindowKey;
  const minMag = Number(url.searchParams.get('minMag') ?? '0');
  const limit = Math.min(MAX_FEATURES, Number(url.searchParams.get('limit') ?? '500'));

  const db = getDb();
  const interval = WINDOWS[window];

  const rows = (await db.execute(sql`
    SELECT
      id,
      mag,
      place,
      time,
      updated,
      alert,
      sig,
      tsunami,
      mag_type,
      depth_km,
      url,
      felt,
      cdi,
      mmi,
      ST_Y(geom::geometry) AS lat,
      ST_X(geom::geometry) AS lon
    FROM earthquakes
    WHERE time > now() - ${sql.raw(`interval '${interval}'`)}
      AND (mag IS NULL OR mag >= ${minMag})
    ORDER BY time DESC
    LIMIT ${limit}
  `)) as unknown as Array<{
    id: string;
    mag: number | null;
    place: string | null;
    time: string;
    updated: string;
    alert: string | null;
    sig: number;
    tsunami: boolean;
    mag_type: string | null;
    depth_km: number | null;
    url: string | null;
    felt: number | null;
    cdi: number | null;
    mmi: number | null;
    lat: number;
    lon: number;
  }>;

  return NextResponse.json({ window, count: rows.length, items: rows });
}
