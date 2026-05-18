import { describe, it, expect } from 'vitest';
import { escapeMd, fmtMag } from './escape.js';
import {
  highSeverityGlobalMessage,
  highSeverityLocationMessage,
  swarmMessage,
  sourceSilenceMessage,
  dailySummaryMessage,
  welcomeMessage,
} from './templates.js';

const NOW = Date.parse('2026-05-15T13:44:00Z');
const baseUrl = 'https://kansha-quakes.duckdns.org';

describe('escapeMd', () => {
  it('escapes reserved chars', () => {
    expect(escapeMd('a.b')).toBe('a\\.b');
    expect(escapeMd('1.0')).toBe('1\\.0');
    expect(escapeMd('foo (bar)')).toBe('foo \\(bar\\)');
    expect(escapeMd('M5.4!')).toBe('M5\\.4\\!');
  });
  it('handles null and empty', () => {
    expect(escapeMd(null)).toBe('');
    expect(escapeMd(undefined)).toBe('');
    expect(escapeMd('')).toBe('');
  });
});

describe('fmtMag', () => {
  it('formats one decimal with escaped dot', () => {
    expect(fmtMag(5.4)).toBe('5\\.4');
    expect(fmtMag(null)).toBe('N/A');
    expect(fmtMag(undefined)).toBe('N/A');
  });
});

describe('templates', () => {
  const eq = {
    id: 'us7000kxyz',
    mag: 5.4,
    place: '22 km SSW of Kahramanmaraş, Turkey',
    time: new Date(NOW - 2 * 60 * 1000),
    depthKm: 18,
    alert: 'orange',
    felt: 312,
    url: 'https://earthquake.usgs.gov/event/us7000kxyz',
  };

  it('high-severity global contains all required fields per spec', () => {
    const msg = highSeverityGlobalMessage(eq, { baseUrl, nowMs: NOW });
    // What triggered + severity
    expect(msg).toContain('M5\\.4');
    expect(msg).toContain('High severity');
    // Location
    expect(msg).toContain('Kahramanmaraş');
    // Timestamp (relative + absolute)
    expect(msg).toContain('2 minutes ago');
    // Link to USGS + dashboard
    expect(msg).toContain('USGS details');
    expect(msg).toContain('Open dashboard');
    expect(msg).toContain('us7000kxyz');
  });

  it('per-location alert mentions location, distance, threshold', () => {
    const msg = highSeverityLocationMessage(
      eq,
      { id: 'loc1', name: 'Home – Mumbai', thresholdMag: 4.0, radiusKm: 500 },
      340,
      { baseUrl, nowMs: NOW },
    );
    expect(msg).toContain('Home – Mumbai');
    expect(msg).toContain('340 km');
    expect(msg).toContain('M ≥ 4\\.0');
    expect(msg).toContain('500 km');
  });

  it('swarm message includes count, area, mag range', () => {
    const msg = swarmMessage(
      {
        countWithin30min: 7,
        centroidLat: 38.1,
        centroidLon: 22.4,
        largestMag: 3.8,
        smallestMag: 2.1,
        placeHint: 'central Greece',
      },
      { baseUrl, nowMs: NOW },
    );
    expect(msg).toContain('swarm detected');
    expect(msg).toContain('7 events');
    expect(msg).toContain('central Greece');
    expect(msg).toContain('3\\.8');
    expect(msg).toContain('2\\.1');
  });

  it('source-silence message states age and last-success time', () => {
    const msg = sourceSilenceMessage(
      new Date(NOW - 12 * 60 * 1000),
      12,
      { baseUrl, nowMs: NOW },
    );
    expect(msg).toContain('12 minutes');
    expect(msg).toContain('Last successful poll');
  });

  it('daily summary contains all 6 required sections', () => {
    const msg = dailySummaryMessage(
      {
        windowLabel: '14 May 2026 → 15 May 2026 (UTC)',
        totalEvents: 423,
        bands: [
          { label: '<2', count: 200 },
          { label: '2-3', count: 150 },
          { label: '3-4', count: 50 },
          { label: '4-5', count: 20 },
          { label: '5-6', count: 3 },
          { label: '6+', count: 0 },
        ],
        topRegions: [
          { name: 'Japan', count: 84 },
          { name: 'Indonesia & SE Asia', count: 47 },
          { name: 'Western US', count: 33 },
        ],
        alertsFired: [
          { kind: 'high_severity', count: 4 },
          { kind: 'swarm', count: 1 },
        ],
        riskScores: [
          { name: 'Home – Mumbai', score: 12 },
          { name: 'Office – Tokyo', score: 47 },
        ],
        health: {
          pollSuccessRate: 0.997,
          pollFailures: 4,
          silenceAlerts: 0,
        },
      },
      { baseUrl },
    );
    // 1. Total earthquakes
    expect(msg).toContain('Total events');
    expect(msg).toContain('423');
    // 2. Magnitude breakdown
    expect(msg).toContain('By magnitude');
    // 3. Top 3 regions
    expect(msg).toContain('Top 3 active regions');
    expect(msg).toContain('Japan');
    // 4. Alerts that fired
    expect(msg).toContain('Alerts fired');
    // underscores are escaped in MarkdownV2
    expect(msg).toContain('high\\_severity');
    // 5. Risk scores
    expect(msg).toContain('locations');
    expect(msg).toContain('Tokyo');
    // 6. System health
    expect(msg).toContain('System health');
    expect(msg).toContain('Poll success');
  });

  it('welcome message lists all commands', () => {
    const msg = welcomeMessage({ baseUrl });
    for (const cmd of ['/risk', '/health', '/mute', '/timezone', '/stop', '/help']) {
      expect(msg).toContain(cmd);
    }
  });
});
