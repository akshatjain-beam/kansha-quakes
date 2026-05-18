import { describe, it, expect } from 'vitest';
import { fetchUsgs } from './usgs.js';

describe('fetchUsgs', () => {
  it('returns error for invalid URL without crashing', async () => {
    const r = await fetchUsgs({
      url: 'http://127.0.0.1:1/this-port-does-not-exist',
      timeoutMs: 1000,
      retries: 0,
    });
    expect(r.status).toBe('error');
    if (r.status === 'error') {
      expect(typeof r.error).toBe('string');
    }
  });
});
