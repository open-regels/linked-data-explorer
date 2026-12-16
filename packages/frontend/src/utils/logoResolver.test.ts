import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { provideConfigWithoutDom } from '../test/runtimeConfig';
import { clearLogoCache, prefetchLogos, resolveLogo } from './logoResolver';

// The module reads the backend URL from the settings on every call.
provideConfigWithoutDom();

const ENDPOINT =
  'https://api.open-regels.triply.cc/datasets/stevengort/facts/services/facts/sparql';

function mockFetchAssets(assets: Array<{ id: string; name: string; url: string }>) {
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    statusText: 'OK',
    json: async () => ({ success: true, assets, count: assets.length }),
  });
}

beforeEach(() => {
  clearLogoCache();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('resolveLogo', () => {
  test('returns null when no path is provided', async () => {
    expect(await resolveLogo(null, ENDPOINT)).toBeNull();
    expect(await resolveLogo(undefined, ENDPOINT)).toBeNull();
    expect(await resolveLogo('', ENDPOINT)).toBeNull();
  });

  test('returns a complete TriplyDB versioned URL as-is, no fetch', async () => {
    global.fetch = vi.fn();
    const completeUrl = 'https://api.open-regels.triply.cc/datasets/acc/ds/assets/logo.png/v1abc';

    expect(await resolveLogo(completeUrl, ENDPOINT)).toBe(completeUrl);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('returns a non-TriplyDB full URL as-is, no fetch', async () => {
    global.fetch = vi.fn();
    const externalUrl = 'https://vendor-cdn.example.com/logo.png';

    expect(await resolveLogo(externalUrl, ENDPOINT)).toBe(externalUrl);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('resolves a relative path via the assets API', async () => {
    mockFetchAssets([{ id: 'a1', name: 'logo.png', url: 'https://resolved.example.com/logo.png' }]);

    const result = await resolveLogo('./assets/logo.png', ENDPOINT);

    expect(result).toBe('https://resolved.example.com/logo.png');
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/v1/triplydb/assets?account=stevengort&dataset=facts'),
      expect.anything()
    );
  });

  test('resolves an incomplete TriplyDB URL (no version id) via the assets API', async () => {
    mockFetchAssets([{ id: 'a1', name: 'logo.png', url: 'https://resolved.example.com/logo.png' }]);

    const result = await resolveLogo(
      'https://open-regels.triply.cc/stevengort/facts/assets/logo.png',
      ENDPOINT
    );

    expect(result).toBe('https://resolved.example.com/logo.png');
  });

  test('sends an escaped account and dataset encoded once', async () => {
    mockFetchAssets([]);

    await resolveLogo(
      './assets/logo.png',
      'https://api.example.org/datasets/a%20b/d/services/d/sparql'
    );

    const url = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(url).toContain('account=a+b');
    expect(new URL(url, 'http://x').searchParams.get('account')).toBe('a b');
  });

  test('a malformed escape in the endpoint means no request and no throw', async () => {
    global.fetch = vi.fn();

    expect(
      await resolveLogo(
        './assets/logo.png',
        'https://api.example.org/datasets/%E0%A4%A/d/services/d/sparql'
      )
    ).toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('returns null when no asset matches the filename', async () => {
    mockFetchAssets([
      { id: 'a1', name: 'other.png', url: 'https://resolved.example.com/other.png' },
    ]);
    expect(await resolveLogo('./assets/logo.png', ENDPOINT)).toBeNull();
  });

  test('returns null when the endpoint cannot be parsed', async () => {
    global.fetch = vi.fn();
    expect(await resolveLogo('./assets/logo.png', 'not-a-valid-endpoint')).toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('returns null (not a throw) when the assets fetch fails outright', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('network error'));
    expect(await resolveLogo('./assets/logo.png', ENDPOINT)).toBeNull();
  });

  test('returns [] worth of assets (null match) when the response is not ok', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, statusText: 'Internal Server Error' });
    expect(await resolveLogo('./assets/logo.png', ENDPOINT)).toBeNull();
  });

  test('caches assets per endpoint — a second call within the TTL does not re-fetch', async () => {
    mockFetchAssets([{ id: 'a1', name: 'logo.png', url: 'https://resolved.example.com/logo.png' }]);

    await resolveLogo('./assets/logo.png', ENDPOINT);
    await resolveLogo('./assets/other.png', ENDPOINT);

    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('sends an apiToken as an Authorization header on the assets request', async () => {
    mockFetchAssets([]);
    await resolveLogo('./assets/logo.png', ENDPOINT, 'secret-token');
    expect(global.fetch).toHaveBeenCalledWith(expect.any(String), {
      headers: { Authorization: 'Bearer secret-token' },
    });
  });
});

describe('resolveLogo — asset URLs on another instance', () => {
  const OTHER_ENDPOINT = 'https://api.triply.example.org/datasets/org/facts/services/facts/sparql';

  test('a complete asset URL on any host is returned as-is, no fetch', async () => {
    global.fetch = vi.fn();
    const url = 'https://api.triply.example.org/datasets/org/ds/assets/logo.png/v9';
    expect(await resolveLogo(url, OTHER_ENDPOINT)).toBe(url);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('an incomplete asset URL on a non-triply.cc host is resolved through the assets API', async () => {
    mockFetchAssets([{ id: 'a1', name: 'logo.png', url: 'https://resolved.example.com/logo.png' }]);
    const result = await resolveLogo(
      'https://triply.example.org/org/facts/assets/logo.png',
      OTHER_ENDPOINT
    );
    expect(result).toBe('https://resolved.example.com/logo.png');
  });

  test('an incomplete asset URL on a foreign host is returned unchanged when nothing matches, and never fetched', async () => {
    mockFetchAssets([]);
    const url = 'https://vendor.example.net/org/facts/assets/logo.png';
    expect(await resolveLogo(url, ENDPOINT)).toBe(url);
    expect(
      vi
        .mocked(global.fetch)
        .mock.calls.every(([target]) => String(target).startsWith('http://localhost:3001'))
    ).toBe(true);
  });

  test('an incomplete asset URL on the configured host that matches nothing gives null', async () => {
    mockFetchAssets([]);
    expect(
      await resolveLogo('https://open-regels.triply.cc/stevengort/facts/assets/none.png', ENDPOINT)
    ).toBeNull();
    expect(
      await resolveLogo(
        'https://API.open-regels.triply.cc/stevengort/facts/assets/none.png',
        ENDPOINT
      )
    ).toBeNull();
  });
});

describe('clearLogoCache', () => {
  test('clearing a specific endpoint forces a re-fetch for that endpoint only', async () => {
    mockFetchAssets([{ id: 'a1', name: 'logo.png', url: 'https://resolved.example.com/logo.png' }]);

    await resolveLogo('./assets/logo.png', ENDPOINT);
    clearLogoCache(ENDPOINT);
    await resolveLogo('./assets/logo.png', ENDPOINT);

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  test('clearing all caches (no argument) forces a re-fetch for every endpoint', async () => {
    mockFetchAssets([{ id: 'a1', name: 'logo.png', url: 'https://resolved.example.com/logo.png' }]);

    await resolveLogo('./assets/logo.png', ENDPOINT);
    clearLogoCache();
    await resolveLogo('./assets/logo.png', ENDPOINT);

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});

describe('prefetchLogos', () => {
  test('warms the cache so a subsequent resolveLogo call does not re-fetch', async () => {
    mockFetchAssets([{ id: 'a1', name: 'logo.png', url: 'https://resolved.example.com/logo.png' }]);

    await prefetchLogos(ENDPOINT);
    await resolveLogo('./assets/logo.png', ENDPOINT);

    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});
