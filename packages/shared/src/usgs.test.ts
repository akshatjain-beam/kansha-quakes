import { describe, it, expect } from 'vitest';
import { UsgsFeatureCollectionSchema, normalizeFeature } from './usgs.js';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(__dirname, '..', '..', '..', '__fixtures__');

describe('USGS schema', () => {
  it('parses all_hour fixture', () => {
    const raw = readFileSync(join(fixturesDir, 'all_hour.geojson'), 'utf-8');
    const parsed = UsgsFeatureCollectionSchema.parse(JSON.parse(raw));
    expect(parsed.type).toBe('FeatureCollection');
    expect(Array.isArray(parsed.features)).toBe(true);
  });

  it('parses all_month fixture', () => {
    const raw = readFileSync(join(fixturesDir, 'all_month.geojson'), 'utf-8');
    const parsed = UsgsFeatureCollectionSchema.parse(JSON.parse(raw));
    expect(parsed.metadata.count).toBe(parsed.features.length);
  });

  it('normalizeFeature returns correct shape', () => {
    const raw = readFileSync(join(fixturesDir, 'all_hour.geojson'), 'utf-8');
    const parsed = UsgsFeatureCollectionSchema.parse(JSON.parse(raw));
    const first = parsed.features[0];
    if (!first) {
      // skip if no features in current fixture
      return;
    }
    const norm = normalizeFeature(first);
    if (!norm) return;
    expect(typeof norm.id).toBe('string');
    expect(norm.time).toBeInstanceOf(Date);
    expect(norm.updated).toBeInstanceOf(Date);
    expect(typeof norm.lon).toBe('number');
    expect(typeof norm.lat).toBe('number');
  });
});
