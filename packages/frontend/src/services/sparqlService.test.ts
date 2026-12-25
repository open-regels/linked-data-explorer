import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ConfigMissingError } from '../config';
import { executeSparqlQuery } from './sparqlService';

// This file runs in the node environment, where there is no window and
// test/setup.ts sets no settings: each test gets a window holding only the
// global config.js would set.
const SETTINGS = {
  backendUrl: 'https://backend.example.com',
  keycloakUrl: 'https://keycloak.example.com',
  keycloakRealm: 'ronl',
  keycloakClientId: 'linked-data-explorer',
  cpsvEditorUrl: 'https://cpsv-editor.example.com',
  operatonUrl: 'https://operaton.example.com',
};

function configure(settings: Record<string, string>) {
  vi.stubGlobal('window', { __LDE_CONFIG__: settings });
}

beforeEach(() => {
  configure(SETTINGS);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('executeSparqlQuery — via the backend', () => {
  test('posts to the backend triplydb query route with the endpoint and query', async () => {
    let requestUrl: string | undefined;
    let requestInit: RequestInit | undefined;
    global.fetch = vi.fn().mockImplementation((url, init) => {
      requestUrl = String(url);
      requestInit = init;
      return Promise.resolve({
        ok: true,
        json: async () => ({ success: true, head: { vars: ['s'] }, results: { bindings: [] } }),
      });
    });

    const result = await executeSparqlQuery('https://example.com/sparql', 'SELECT * WHERE {}');

    expect(requestUrl).toBe('https://backend.example.com/v1/triplydb/query');
    expect(requestInit?.method).toBe('POST');
    expect((requestInit?.headers as Record<string, string>)['Content-Type']).toBe(
      'application/json'
    );
    expect(JSON.parse(requestInit?.body as string)).toEqual({
      endpoint: 'https://example.com/sparql',
      query: 'SELECT * WHERE {}',
    });
    // The envelope's `success` field is stripped; only the SPARQL JSON shape
    // callers expect is returned.
    expect(result).toEqual({ head: { vars: ['s'] }, results: { bindings: [] } });
  });

  test('an unset backendUrl is an error, and nothing is fetched', async () => {
    configure({ ...SETTINGS, backendUrl: '' });
    const fetchMock = vi.fn();
    global.fetch = fetchMock;

    const failure = executeSparqlQuery('https://example.com/sparql', 'SELECT * WHERE {}');

    await expect(failure).rejects.toThrow(ConfigMissingError);
    await expect(failure).rejects.toThrow('Missing configuration: backendUrl');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('never calls the endpoint directly or the allorigins proxy', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, results: { bindings: [] } }),
    });
    global.fetch = fetchMock;

    await executeSparqlQuery('https://example.com/sparql', 'SELECT * WHERE {}');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl] = fetchMock.mock.calls[0];
    expect(String(calledUrl)).not.toContain('example.com/sparql');
    expect(String(calledUrl)).not.toContain('allorigins');
  });

  test('throws with the backend problem detail on a non-OK response (e.g. a refused endpoint)', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        type: 'about:blank',
        status: 400,
        title: 'Invalid request',
        detail: 'endpoint must use https: on this environment',
        instance: '/v1/triplydb/query',
        code: 'INVALID_INPUT',
      }),
    });

    await expect(
      executeSparqlQuery('http://internal.example.com/sparql', 'SELECT * WHERE {}')
    ).rejects.toThrow('endpoint must use https: on this environment');
  });

  test('falls back to a generic message when the error body has no detail', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
    });

    await expect(
      executeSparqlQuery('https://example.com/sparql', 'SELECT * WHERE {}')
    ).rejects.toThrow(/500/);
  });

  test('falls back to the generic message on a non-OK response with a non-JSON body (e.g. a 502 from an intermediary)', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError('Unexpected token \'<\', "<html>..." is not valid JSON');
      },
    });

    await expect(
      executeSparqlQuery('https://example.com/sparql', 'SELECT * WHERE {}')
    ).rejects.toThrow('Query failed (502).');
  });

  test('rethrows a network-level failure (no problem body to read)', async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(
      executeSparqlQuery('https://example.com/sparql', 'SELECT * WHERE {}')
    ).rejects.toThrow('Failed to fetch');
  });
});
