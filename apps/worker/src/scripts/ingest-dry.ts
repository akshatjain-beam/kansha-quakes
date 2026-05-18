/**
 * Dry-run: fetch the live USGS feeds, parse, and print a summary —
 * without touching any database. Useful for verifying schema parsing
 * and basic connectivity in environments without Postgres.
 */
import { fetchUsgs, USGS_HOUR, USGS_MONTH } from '../usgs.js';
import { normalizeFeature, regionFor } from '@kansha/shared';

async function summarize(label: string, url: string) {
  console.log(`\n=== ${label} (${url}) ===`);
  const r = await fetchUsgs({ url, timeoutMs: 30_000, retries: 1 });
  if (r.status === 'error') {
    console.error(`FAILED: ${r.error}`);
    return;
  }
  if (r.status === 304) {
    console.log('Not modified.');
    return;
  }
  const feats = r.data.features;
  console.log(`Latency: ${r.latencyMs} ms`);
  console.log(`Features: ${feats.length}`);

  const norm = feats.map(normalizeFeature).filter((f): f is NonNullable<typeof f> => !!f);
  const withMag = norm.filter((q) => q.mag != null);
  const max = withMag.length ? Math.max(...withMag.map((q) => q.mag!)) : 0;
  const min = withMag.length ? Math.min(...withMag.map((q) => q.mag!)) : 0;

  console.log(`Magnitudes: min=${min.toFixed(1)} max=${max.toFixed(1)}`);

  // Top regions
  const counts = new Map<string, number>();
  for (const q of norm) {
    const region = regionFor(q.lat, q.lon, q.place).name;
    counts.set(region, (counts.get(region) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  console.log('Top regions:');
  top.forEach(([name, n]) => console.log(`  ${name}: ${n}`));

  // Sample event
  const biggest = withMag.sort((a, b) => b.mag! - a.mag!)[0];
  if (biggest) {
    console.log(`\nLargest: M${biggest.mag!.toFixed(1)} ${biggest.place}`);
    console.log(`  time: ${biggest.time.toISOString()}`);
    console.log(`  alert: ${biggest.alert ?? '-'}, sig: ${biggest.sig}, tsunami: ${biggest.tsunami}`);
    console.log(`  url: ${biggest.url}`);
  }
}

await summarize('all_hour', USGS_HOUR);
await summarize('all_month', USGS_MONTH);
