import { geoBucketKey } from './geo.js';

/**
 * Deterministic dedup keys for alerts.
 * Keys are stored as UNIQUE in the alerts table so dispatch is idempotent
 * across worker restarts and BullMQ retries.
 */

export function highSeverityGlobalKey(eqId: string, revision = 0): string {
  return revision > 0 ? `high:global:${eqId}:r${revision}` : `high:global:${eqId}`;
}

export function highSeverityLocationKey(
  locId: string,
  eqId: string,
  revision = 0,
): string {
  return revision > 0
    ? `high:loc:${locId}:${eqId}:r${revision}`
    : `high:loc:${locId}:${eqId}`;
}

/** Bucket: ~10 km^2 cell + 30-min epoch window. */
export function swarmKey(lat: number, lon: number, atMs: number): string {
  const bucket = geoBucketKey(lat, lon, 1);
  const window = Math.floor(atMs / (30 * 60 * 1000));
  return `swarm:${bucket}:${window}`;
}

/** Bucket: 10-min epoch window so we don't spam if outage is long. */
export function sourceSilenceKey(atMs: number): string {
  const window = Math.floor(atMs / (10 * 60 * 1000));
  return `silence:${window}`;
}

export function summaryKey(chatId: number | string, isoDate: string): string {
  return `summary:${chatId}:${isoDate}`;
}
