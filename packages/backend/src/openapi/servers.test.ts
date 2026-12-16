import { OpenApiDocument } from './document';
import { publicBaseUrl, withServers } from './servers';

type Req = Parameters<typeof publicBaseUrl>[0];

const req = (headers: Req['headers'], protocol = 'http'): Req => ({ headers, protocol });

describe('publicBaseUrl', () => {
  test('PUBLIC_URL wins over Host', () => {
    expect(publicBaseUrl(req({ host: 'other.example' }), 'https://regels.example.org')).toBe(
      'https://regels.example.org'
    );
  });

  test('uses the first X-Forwarded-Proto value with Host', () => {
    expect(
      publicBaseUrl(req({ host: 'api.example.org:8443', 'x-forwarded-proto': 'https, http' }))
    ).toBe('https://api.example.org:8443');
  });

  test('falls back to the socket protocol without X-Forwarded-Proto', () => {
    expect(publicBaseUrl(req({ host: 'lde.example.org' }, 'http'))).toBe('http://lde.example.org');
  });

  test.each(['evil.example/x', 'a b', 'x"y', '', 'a.example:123456'])(
    'returns null for the forged Host %j',
    (host) => {
      expect(publicBaseUrl(req({ host }))).toBeNull();
    }
  );

  test('accepts underscores in Host (Compose service names)', () => {
    expect(publicBaseUrl(req({ host: 'lde_backend:3001' }))).toBe('http://lde_backend:3001');
  });

  test('normalises case and whitespace of X-Forwarded-Proto', () => {
    expect(publicBaseUrl(req({ host: 'a.example', 'x-forwarded-proto': 'HTTPS ' }))).toBe(
      'https://a.example'
    );
  });

  test('returns null without a Host', () => {
    expect(publicBaseUrl(req({}))).toBeNull();
  });

  test('ignores an X-Forwarded-Proto that is not http or https', () => {
    expect(
      publicBaseUrl(req({ host: 'a.example', 'x-forwarded-proto': 'javascript' }, 'https'))
    ).toBe('https://a.example');
  });
});

describe('withServers', () => {
  const doc = {
    openapi: '3.1.0',
    info: { title: 't', version: '1' },
    paths: {},
    servers: [{ url: 'https://backend.example.invalid/v1', description: 'Replaced when served' }],
  } as OpenApiDocument;

  test('sets one server with the major version, without mutating the input', () => {
    const out = withServers(doc, 'https://a.example', 'v2');

    expect(out.servers).toEqual([{ url: 'https://a.example/v2' }]);
    expect(doc.servers).toEqual([
      { url: 'https://backend.example.invalid/v1', description: 'Replaced when served' },
    ]);
  });

  test('returns the stored document when there is no base', () => {
    expect(withServers(doc, null, 'v1')).toBe(doc);
  });
});
