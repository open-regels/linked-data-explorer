import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  getReadTarget,
  loadReadTarget,
  READ_TARGET_TIMEOUT_MS,
  setReadTargetForTests,
} from './readTarget';
import { provideConfigWithoutDom, TEST_CONFIG, TEST_READ_TARGET } from './test/runtimeConfig';

// loadReadTarget reads the backend URL from the settings.
provideConfigWithoutDom();

function respond(status: number, body: unknown) {
  global.fetch = vi.fn().mockResolvedValue({
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  });
}

beforeEach(() => {
  setReadTargetForTests(null);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  setReadTargetForTests(TEST_READ_TARGET);
});

describe('loadReadTarget', () => {
  test('stores the target of a 200 with a good body, asking the backend from the settings', async () => {
    respond(200, TEST_READ_TARGET);
    await loadReadTarget();
    expect(getReadTarget()).toEqual(TEST_READ_TARGET);
    expect(global.fetch).toHaveBeenCalledWith(
      `${TEST_CONFIG.backendUrl}/v1/triplydb/read-target`,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  test('is null before anything is loaded', () => {
    expect(getReadTarget()).toBeNull();
  });

  test('a network error gives null and does not throw', async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError('network'));
    await expect(loadReadTarget()).resolves.toBeUndefined();
    expect(getReadTarget()).toBeNull();
  });

  test('a backend that never answers gives null after the timeout', async () => {
    vi.useFakeTimers();
    try {
      global.fetch = vi.fn(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          })
      ) as typeof fetch;
      const loading = loadReadTarget();
      await vi.advanceTimersByTimeAsync(READ_TARGET_TIMEOUT_MS);
      await expect(loading).resolves.toBeUndefined();
      expect(getReadTarget()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  test('a 503 gives null', async () => {
    respond(503, { title: 'TriplyDB not configured' });
    await loadReadTarget();
    expect(getReadTarget()).toBeNull();
  });

  test('invalid JSON gives null', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => {
        throw new SyntaxError('bad json');
      },
    });
    await loadReadTarget();
    expect(getReadTarget()).toBeNull();
  });

  test('a missing endpoints.ronl gives null', async () => {
    const { ronl: _ronl, ...endpoints } = TEST_READ_TARGET.endpoints;
    respond(200, { ...TEST_READ_TARGET, endpoints });
    await loadReadTarget();
    expect(getReadTarget()).toBeNull();
  });

  test('a non-string account gives null', async () => {
    respond(200, { ...TEST_READ_TARGET, account: 42 });
    await loadReadTarget();
    expect(getReadTarget()).toBeNull();
  });

  test.each([null, 'text', { ...TEST_READ_TARGET, endpoints: null }])(
    'a body that is not a target (%j) gives null',
    async (body) => {
      respond(200, body);
      await loadReadTarget();
      expect(getReadTarget()).toBeNull();
    }
  );

  test('a failed reload clears a target loaded earlier', async () => {
    respond(200, TEST_READ_TARGET);
    await loadReadTarget();
    respond(503, {});
    await loadReadTarget();
    expect(getReadTarget()).toBeNull();
  });
});
