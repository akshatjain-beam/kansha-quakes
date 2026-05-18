import { NextResponse, type NextRequest } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Geocoding proxy backed by OpenStreetMap Nominatim.
 *
 * Why a server-side proxy:
 *   - Nominatim usage policy requires a custom User-Agent identifying the app.
 *     We can only set that from a server, not from the browser.
 *   - Avoids CORS friction.
 *   - Lets us cap request rate / shape responses to exactly what the UI needs.
 *
 * Two modes:
 *   GET /api/geocode?q=Delhi          → forward geocode
 *   GET /api/geocode?lat=28.6&lon=77.2 → reverse geocode
 *
 * Both return:
 *   { lat: number, lon: number, name: string, displayName: string } | { error: string }
 *
 * `name` is the short, friendly label suitable for the location card.
 * `displayName` is the long, full Nominatim string (kept around in case the
 * UI wants to disambiguate two hits).
 */

const UA =
  process.env.USGS_USER_AGENT ?? 'KanshaQuakes/0.1 (geocode; contact@example.com)';

interface NominatimAddress {
  city?: string;
  town?: string;
  village?: string;
  hamlet?: string;
  suburb?: string;
  county?: string;
  state?: string;
  country?: string;
}

interface NominatimResult {
  lat: string;
  lon: string;
  display_name: string;
  name?: string;
  address?: NominatimAddress;
}

function shortNameFromResult(r: NominatimResult): string {
  const a = r.address ?? {};
  // Prefer the most specific human placename, falling back outwards.
  return (
    a.city ??
    a.town ??
    a.village ??
    a.hamlet ??
    a.suburb ??
    r.name ??
    a.county ??
    a.state ??
    a.country ??
    r.display_name.split(',')[0]?.trim() ??
    'Unknown'
  );
}

async function nominatim(path: string, params: Record<string, string>) {
  const url = new URL(`https://nominatim.openstreetmap.org/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('accept-language', 'en');

  const res = await fetch(url.toString(), {
    headers: {
      'User-Agent': UA,
      Accept: 'application/json',
    },
    // 5s timeout via AbortSignal — Nominatim can be slow under load.
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) {
    throw new Error(`nominatim ${res.status}`);
  }
  return res.json();
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const q = searchParams.get('q')?.trim();
  const latStr = searchParams.get('lat');
  const lonStr = searchParams.get('lon');

  try {
    if (q) {
      const data = (await nominatim('search', { q, limit: '1' })) as NominatimResult[];
      const hit = data[0];
      if (!hit) {
        return NextResponse.json({ error: 'No match' }, { status: 404 });
      }
      const lat = Number(hit.lat);
      const lon = Number(hit.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        return NextResponse.json({ error: 'Bad coordinates from upstream' }, { status: 502 });
      }
      return NextResponse.json({
        lat,
        lon,
        name: shortNameFromResult(hit),
        displayName: hit.display_name,
      });
    }

    if (latStr != null && lonStr != null) {
      const lat = Number(latStr);
      const lon = Number(lonStr);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        lat < -90 ||
        lat > 90 ||
        lon < -180 ||
        lon > 180
      ) {
        return NextResponse.json({ error: 'Invalid lat/lon' }, { status: 400 });
      }
      const data = (await nominatim('reverse', {
        lat: String(lat),
        lon: String(lon),
        zoom: '10',
      })) as NominatimResult;
      if (!data || !data.display_name) {
        return NextResponse.json({ error: 'No match' }, { status: 404 });
      }
      return NextResponse.json({
        lat,
        lon,
        name: shortNameFromResult(data),
        displayName: data.display_name,
      });
    }

    return NextResponse.json(
      { error: 'Provide either ?q=<text> or ?lat=&lon=' },
      { status: 400 },
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'unknown';
    return NextResponse.json({ error: `Geocoder error: ${msg}` }, { status: 502 });
  }
}
