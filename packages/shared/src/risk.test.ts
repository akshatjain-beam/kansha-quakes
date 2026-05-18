import { describe, it, expect } from 'vitest';
import {
  computeRiskScore,
  energyWeight,
  distanceAttenuation,
  timeDecay,
  DEFAULT_RISK_PARAMS,
} from './risk.js';

const NOW = Date.parse('2026-05-15T12:00:00Z');
const tokyo = { lat: 35.68, lon: 139.69 };

describe('energyWeight', () => {
  it('M4 normalizes to 1', () => {
    expect(energyWeight(4)).toBeCloseTo(1, 5);
  });
  it('M5 ~ 31.6x M4', () => {
    expect(energyWeight(5)).toBeCloseTo(31.6228, 3);
  });
  it('M6 ~ 1000x M4', () => {
    expect(energyWeight(6)).toBeCloseTo(1000, 1);
  });
  it('handles negative magnitudes safely', () => {
    expect(energyWeight(-1)).toBeGreaterThan(0);
    expect(energyWeight(NaN)).toBe(0);
  });
});

describe('distanceAttenuation', () => {
  it('1 at zero distance', () => {
    expect(distanceAttenuation(0, 100)).toBe(1);
  });
  it('0 at radius edge', () => {
    expect(distanceAttenuation(100, 100)).toBe(0);
  });
  it('0 beyond radius', () => {
    expect(distanceAttenuation(150, 100)).toBe(0);
  });
  it('quadratic falloff: 0.75 at half radius', () => {
    expect(distanceAttenuation(50, 100)).toBeCloseTo(0.75, 5);
  });
});

describe('timeDecay', () => {
  it('1 at age 0', () => {
    expect(timeDecay(0, 10)).toBe(1);
  });
  it('0.5 at half-life', () => {
    expect(timeDecay(10, 10)).toBeCloseTo(0.5, 5);
  });
  it('approx 0.25 at 2x half-life', () => {
    expect(timeDecay(20, 10)).toBeCloseTo(0.25, 5);
  });
});

describe('computeRiskScore', () => {
  it('returns 0 with no events', () => {
    const r = computeRiskScore(tokyo, 500, [], NOW);
    expect(r.score).toBe(0);
    expect(r.eventsConsidered).toBe(0);
  });

  it('returns 0 when all events are outside radius', () => {
    const events = [
      { mag: 6, lat: 0, lon: 0, timeMs: NOW - 1000 }, // very far
    ];
    const r = computeRiskScore(tokyo, 500, events, NOW);
    expect(r.score).toBe(0);
  });

  it('returns 0 when all events are too old', () => {
    const events = [
      { mag: 6, lat: tokyo.lat, lon: tokyo.lon, timeMs: NOW - 365 * 86_400_000 },
    ];
    const r = computeRiskScore(tokyo, 500, events, NOW);
    expect(r.score).toBe(0);
  });

  it('recent close M5 produces a meaningful score', () => {
    const events = [
      // ~50 km away (Yokohama-ish), 1 day ago
      { mag: 5, lat: 35.45, lon: 139.65, timeMs: NOW - 86_400_000 },
    ];
    const r = computeRiskScore(tokyo, 500, events, NOW);
    expect(r.score).toBeGreaterThan(20);
    expect(r.score).toBeLessThan(100);
    expect(r.topContributors.length).toBe(1);
  });

  it('saturates: many big events approach but never exceed 100', () => {
    const events = Array.from({ length: 20 }, (_, i) => ({
      mag: 6,
      lat: tokyo.lat + (i % 5) * 0.01,
      lon: tokyo.lon + (i % 5) * 0.01,
      timeMs: NOW - i * 3600_000,
    }));
    const r = computeRiskScore(tokyo, 500, events, NOW);
    expect(r.score).toBeGreaterThan(95);
    expect(r.score).toBeLessThanOrEqual(100);
  });

  it('M5 close+recent ranks higher than M4 close+recent', () => {
    const a = computeRiskScore(
      tokyo,
      500,
      [{ mag: 5, lat: tokyo.lat, lon: tokyo.lon, timeMs: NOW }],
      NOW,
    );
    const b = computeRiskScore(
      tokyo,
      500,
      [{ mag: 4, lat: tokyo.lat, lon: tokyo.lon, timeMs: NOW }],
      NOW,
    );
    expect(a.score).toBeGreaterThan(b.score);
  });

  it('top contributors are sorted by descending contribution', () => {
    const events = [
      { mag: 3, lat: tokyo.lat, lon: tokyo.lon, timeMs: NOW },
      { mag: 5, lat: tokyo.lat, lon: tokyo.lon, timeMs: NOW },
      { mag: 4, lat: tokyo.lat, lon: tokyo.lon, timeMs: NOW },
    ];
    const r = computeRiskScore(tokyo, 500, events, NOW);
    expect(r.topContributors.length).toBe(3);
    for (let i = 1; i < r.topContributors.length; i++) {
      expect(r.topContributors[i - 1]!.contribution).toBeGreaterThanOrEqual(
        r.topContributors[i]!.contribution,
      );
    }
  });

  it('respects DEFAULT_RISK_PARAMS lookback window', () => {
    expect(DEFAULT_RISK_PARAMS.lookbackDays).toBe(30);
  });
});
