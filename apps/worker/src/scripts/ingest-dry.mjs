// Pure-Node dry-run that parses the captured fixtures and prints a summary.
// Verifies the schema + normalization + region-bucketing path end-to-end
// without needing a database or live network.
//
// To verify against the LIVE feed, run:
//   curl -sS https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson \
//     > __fixtures__/all_hour.geojson
// then re-run this script.
import { UsgsFeatureCollectionSchema, normalizeFeature, regionFor } from '@kansha/shared';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(__dirname, '..', '..', '..', '..', '__fixtures__');

function summarize(label, file) {
  console.log(`\n=== ${label} (${file}) ===`);
  const t0 = Date.now();
  const raw = readFileSync(join(fixturesDir, file), 'utf-8');
  const json = JSON.parse(raw);
  const parsed = UsgsFeatureCollectionSchema.safeParse(json);
  const latency = Date.now() - t0;
  if (!parsed.success) {
    console.error('Parse failed:', parsed.error.issues.slice(0, 3));
    return;
  }
  const feats = parsed.data.features;
  console.log(`Parse latency: ${latency} ms`);
  console.log(`Features: ${feats.length}`);

  const norm = feats.map(normalizeFeature).filter(Boolean);
  const withMag = norm.filter((q) => q.mag != null);
  const max = withMag.length ? Math.max(...withMag.map((q) => q.mag)) : 0;
  const min = withMag.length ? Math.min(...withMag.map((q) => q.mag)) : 0;
  console.log(`Magnitudes: min=${min.toFixed(1)} max=${max.toFixed(1)}`);

  const counts = new Map();
  for (const q of norm) {
    const region = regionFor(q.lat, q.lon, q.place).name;
    counts.set(region, (counts.get(region) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  console.log('Top regions:');
  top.forEach(([name, n]) => console.log(`  ${name}: ${n}`));

  const biggest = withMag.sort((a, b) => b.mag - a.mag)[0];
  if (biggest) {
    console.log(`\nLargest: M${biggest.mag.toFixed(1)} ${biggest.place}`);
    console.log(`  time: ${biggest.time.toISOString()}`);
    console.log(`  alert: ${biggest.alert ?? '-'}, sig: ${biggest.sig}, tsunami: ${biggest.tsunami}`);
    console.log(`  url: ${biggest.url}`);
  }

  // Tsunami-flagged events
  const tsunamis = norm.filter((q) => q.tsunami);
  if (tsunamis.length) {
    console.log(`\nTsunami-flagged: ${tsunamis.length}`);
  }
}

summarize('all_hour', 'all_hour.geojson');
summarize('all_month', 'all_month.geojson');
