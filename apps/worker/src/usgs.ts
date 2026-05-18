import { UsgsFeatureCollectionSchema, type UsgsFeatureCollection } from '@kansha/shared';
import { logger } from './logger.js';

export const USGS_HOUR =
  'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson';
export const USGS_MONTH =
  'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_month.geojson';

const USER_AGENT =
  process.env.USGS_USER_AGENT ?? 'KanshaQuakes/0.1 (contact@kansha.care)';

export interface FetchResult {
  data: UsgsFeatureCollection;
  etag: string | null;
  lastModified: string | null;
  status: 200;
  latencyMs: number;
}

export interface NotModifiedResult {
  status: 304;
  latencyMs: number;
}

export interface FailureResult {
  status: 'error';
  error: string;
  httpStatus?: number;
  latencyMs: number;
}

export type UsgsFetchResult = FetchResult | NotModifiedResult | FailureResult;

export interface FetchOpts {
  url: string;
  /** Caller-managed conditional headers from previous successful fetch. */
  ifNoneMatch?: string | null;
  ifModifiedSince?: string | null;
  /** Total time budget per attempt. */
  timeoutMs?: number;
  retries?: number;
}

export async function fetchUsgs(opts: FetchOpts): Promise<UsgsFetchResult> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const retries = opts.retries ?? 2;
  const startedAt = Date.now();

  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        'User-Agent': USER_AGENT,
        Accept: 'application/geo+json',
        'Accept-Encoding': 'gzip',
      };
      if (opts.ifNoneMatch) headers['If-None-Match'] = opts.ifNoneMatch;
      if (opts.ifModifiedSince) headers['If-Modified-Since'] = opts.ifModifiedSince;

      const res = await fetch(opts.url, { headers, signal: controller.signal });
      const latencyMs = Date.now() - startedAt;
      clearTimeout(t);

      if (res.status === 304) {
        return { status: 304, latencyMs };
      }
      if (!res.ok) {
        // Retry on 5xx; abort on 4xx.
        if (res.status >= 500 && attempt < retries) {
          await delay(backoffMs(attempt));
          continue;
        }
        return {
          status: 'error',
          error: `HTTP ${res.status} ${res.statusText}`,
          httpStatus: res.status,
          latencyMs,
        };
      }
      const json = await res.json();
      const parsed = UsgsFeatureCollectionSchema.safeParse(json);
      if (!parsed.success) {
        return {
          status: 'error',
          error: `Schema parse failed: ${parsed.error.issues
            .slice(0, 3)
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .join('; ')}`,
          latencyMs,
        };
      }
      return {
        data: parsed.data,
        etag: res.headers.get('etag'),
        lastModified: res.headers.get('last-modified'),
        status: 200,
        latencyMs,
      };
    } catch (err) {
      clearTimeout(t);
      lastErr = err;
      if (attempt < retries) {
        await delay(backoffMs(attempt));
        continue;
      }
    }
  }

  const latencyMs = Date.now() - startedAt;
  const error =
    lastErr instanceof Error ? lastErr.message : `Unknown error: ${String(lastErr)}`;
  logger.warn({ url: opts.url, error }, 'usgs fetch failed');
  return { status: 'error', error, latencyMs };
}

function backoffMs(attempt: number): number {
  return Math.min(2_000, 250 * 2 ** attempt) + Math.floor(Math.random() * 100);
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
