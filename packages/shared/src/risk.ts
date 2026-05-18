import { haversineKm, type LatLon } from './geo.js';

/**
 * Risk score: 0..100, higher = more risk.
 *
 * For each event in the lookback window within the location's radius:
 *   contribution = energyWeight(mag) * distanceAttenuation(d, r) * timeDecay(age)
 *
 * Then soft-saturate the sum to 0..100 so a single huge event does not
 * pin the score forever and repeated activity also pushes the needle.
 *
 * Constants are tuned in tests/risk-tuning.ts and pinned here.
 */

export interface RiskParams {
  /** Half-life for time decay, in days. Default ~10 days. */
  timeHalfLifeDays: number;
  /** Soft-saturation constant K so score = 100 * raw / (raw + K). */
  saturationK: number;
  /** Lookback window in days. Default 30. */
  lookbackDays: number;
}

export const DEFAULT_RISK_PARAMS: RiskParams = {
  timeHalfLifeDays: 10,
  saturationK: 80,
  lookbackDays: 30,
};

export interface RiskEvent {
  mag: number;
  lat: number;
  lon: number;
  /** Event time in ms since epoch. */
  timeMs: number;
}

export interface RiskContribution {
  eventIndex: number;
  contribution: number;
  distanceKm: number;
  ageDays: number;
}

export interface RiskResult {
  score: number;
  raw: number;
  topContributors: RiskContribution[];
  eventsConsidered: number;
}

export function energyWeight(mag: number): number {
  // Gutenberg-Richter energy proxy normalized at M4. M5 ~= 31.6, M6 ~= 1000.
  if (!Number.isFinite(mag)) return 0;
  return 10 ** (1.5 * (mag - 4.0));
}

export function distanceAttenuation(distanceKm: number, radiusKm: number): number {
  if (radiusKm <= 0) return 0;
  if (distanceKm <= 0) return 1;
  if (distanceKm >= radiusKm) return 0;
  const x = distanceKm / radiusKm;
  return Math.max(0, 1 - x * x);
}

export function timeDecay(ageDays: number, halfLifeDays: number): number {
  if (ageDays < 0) return 1;
  // exp(-age * ln(2) / halfLife) so timeDecay(halfLife) = 0.5
  return Math.exp((-ageDays * Math.LN2) / halfLifeDays);
}

export function computeRiskScore(
  origin: LatLon,
  radiusKm: number,
  events: RiskEvent[],
  nowMs: number = Date.now(),
  params: RiskParams = DEFAULT_RISK_PARAMS,
): RiskResult {
  const contributions: RiskContribution[] = [];
  let raw = 0;
  let eventsConsidered = 0;

  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    const distanceKm = haversineKm(origin, { lat: e.lat, lon: e.lon });
    if (distanceKm > radiusKm) continue;
    const ageDays = (nowMs - e.timeMs) / 86_400_000;
    if (ageDays > params.lookbackDays) continue;
    if (e.mag === null || e.mag === undefined || !Number.isFinite(e.mag)) continue;

    const c =
      energyWeight(e.mag) *
      distanceAttenuation(distanceKm, radiusKm) *
      timeDecay(ageDays, params.timeHalfLifeDays);

    if (c <= 0) continue;
    raw += c;
    eventsConsidered++;
    contributions.push({
      eventIndex: i,
      contribution: c,
      distanceKm,
      ageDays,
    });
  }

  contributions.sort((a, b) => b.contribution - a.contribution);
  const score = (100 * raw) / (raw + params.saturationK);

  return {
    score: Math.max(0, Math.min(100, score)),
    raw,
    topContributors: contributions.slice(0, 3),
    eventsConsidered,
  };
}
