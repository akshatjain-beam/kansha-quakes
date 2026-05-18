/**
 * Lightweight geo helpers used in TypeScript (UI side).
 * All authoritative spatial work happens in PostGIS in the database.
 */

const EARTH_RADIUS_KM = 6371.0088;

export interface LatLon {
  lat: number;
  lon: number;
}

/** Great-circle distance (Haversine) between two points in km. */
export function haversineKm(a: LatLon, b: LatLon): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Bucket lat/lon to a low-precision grid cell key (used in dedup keys). */
export function geoBucketKey(lat: number, lon: number, precision = 1): string {
  const f = (n: number) =>
    Math.round(n * 10 ** precision) / 10 ** precision;
  return `${f(lat)}:${f(lon)}`;
}
