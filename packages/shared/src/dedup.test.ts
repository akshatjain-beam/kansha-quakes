import { describe, it, expect } from 'vitest';
import {
  highSeverityGlobalKey,
  highSeverityLocationKey,
  swarmKey,
  sourceSilenceKey,
  summaryKey,
} from './dedup.js';

describe('dedup keys', () => {
  it('global high-severity is deterministic', () => {
    expect(highSeverityGlobalKey('us7000abcd')).toBe('high:global:us7000abcd');
    expect(highSeverityGlobalKey('us7000abcd')).toBe(highSeverityGlobalKey('us7000abcd'));
  });

  it('global high-severity with revision differs', () => {
    expect(highSeverityGlobalKey('us7000abcd', 1)).toBe('high:global:us7000abcd:r1');
    expect(highSeverityGlobalKey('us7000abcd', 1)).not.toBe(
      highSeverityGlobalKey('us7000abcd'),
    );
  });

  it('per-location keys distinguish location and quake', () => {
    expect(highSeverityLocationKey('loc1', 'eq1')).toBe('high:loc:loc1:eq1');
    expect(highSeverityLocationKey('loc2', 'eq1')).not.toBe(
      highSeverityLocationKey('loc1', 'eq1'),
    );
  });

  it('swarm bucket is stable within a 30-min window and ~10km^2 cell', () => {
    const ms = Date.parse('2026-05-15T12:14:00Z');
    const ms2 = Date.parse('2026-05-15T12:29:59Z');
    const a = swarmKey(35.68, 139.69, ms);
    const b = swarmKey(35.68, 139.69, ms2);
    expect(a).toBe(b);
    const c = swarmKey(35.68, 139.69, ms + 30 * 60 * 1000);
    expect(c).not.toBe(a);
  });

  it('source silence bucket changes every 10 minutes', () => {
    const t = Date.parse('2026-05-15T12:00:00Z');
    expect(sourceSilenceKey(t)).toBe(sourceSilenceKey(t + 9 * 60_000));
    expect(sourceSilenceKey(t)).not.toBe(sourceSilenceKey(t + 10 * 60_000));
  });

  it('summary key is unique per chat per day', () => {
    expect(summaryKey(123, '2026-05-15')).toBe('summary:123:2026-05-15');
    expect(summaryKey(123, '2026-05-15')).not.toBe(summaryKey(124, '2026-05-15'));
    expect(summaryKey(123, '2026-05-15')).not.toBe(summaryKey(123, '2026-05-16'));
  });
});
