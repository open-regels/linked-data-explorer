// Checks of the harness's Keycloak settings and its preflight, on Node's own
// test runner (see operaton.test.ts for why not Playwright).
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { checkKeycloak, keycloakUrl } from './keycloak.ts';

const creds = { username: 'lde-e2e', password: 'pw', clientSecret: 'sec' };
const WELL_KNOWN = '/realms/ronl/.well-known/openid-configuration';
const TOKEN = '/realms/ronl/protocol/openid-connect/token';
const AUTH = '/realms/ronl/protocol/openid-connect/auth';

async function withServer(
  answer: (req: IncomingMessage, body: string, res: ServerResponse) => void,
  run: (url: string) => Promise<void>
): Promise<void> {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => answer(req, body, res));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
}

const json = (res: ServerResponse, status: number, body: unknown) =>
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

/** A Keycloak whose realm answers, and whose token endpoint answers `token`. */
const keycloak =
  (token: (res: ServerResponse) => void) =>
  (req: IncomingMessage, _body: string, res: ServerResponse) => {
    if (req.url === WELL_KNOWN) return json(res, 200, { issuer: 'x' });
    if (req.url === TOKEN) return token(res);
    if (req.url?.startsWith(AUTH)) return res.writeHead(200).end('<form id="kc-form-login">');
    json(res, 404, {});
  };

test('Keycloak defaults to the local RBA stack', () => {
  assert.equal(keycloakUrl({}), 'http://localhost:8080');
  assert.equal(
    keycloakUrl({ E2E_KEYCLOAK_URL: 'http://127.0.0.1:8180/' }),
    'http://127.0.0.1:8180'
  );
});

test('a Keycloak off this machine is refused', () => {
  for (const url of ['https://keycloak.open-regels.nl', 'http://localhost.example.com:8080']) {
    assert.throws(() => keycloakUrl({ E2E_KEYCLOAK_URL: url }), /not on this machine/, url);
  }
});

test('a Keycloak that is down stops the run', async () => {
  await assert.rejects(checkKeycloak('http://127.0.0.1:9', creds), (e: Error) => {
    assert.match(e.message, /No Keycloak answers at http:\/\/127\.0\.0\.1:9/);
    assert.match(e.message, /RBA stack/);
    return true;
  });
});

test('a Keycloak without realm ronl stops the run', async () => {
  await withServer(
    (_req, _body, res) => json(res, 404, { error: 'Realm does not exist' }),
    async (url) => {
      await assert.rejects(checkKeycloak(url, creds), /realm ronl/);
    }
  );
});

test('a wrong password names E2E_KEYCLOAK_PASSWORD', async () => {
  await withServer(
    keycloak((res) => json(res, 401, { error: 'invalid_grant' })),
    async (url) => {
      await assert.rejects(checkKeycloak(url, creds), /E2E_KEYCLOAK_PASSWORD/);
    }
  );
});

test('a wrong client secret names E2E_KEYCLOAK_CLIENT_SECRET', async () => {
  for (const error of ['unauthorized_client', 'invalid_client']) {
    await withServer(
      keycloak((res) => json(res, 401, { error })),
      async (url) => {
        await assert.rejects(checkKeycloak(url, creds), /E2E_KEYCLOAK_CLIENT_SECRET/, error);
      }
    );
  }
});

test('a working sign-in passes, with the password grant on client lde-e2e', async () => {
  let form = new URLSearchParams();
  await withServer(
    (req, body, res) => {
      if (req.url === TOKEN) form = new URLSearchParams(body);
      keycloak((r) => json(r, 200, { access_token: 'tok' }))(req, body, res);
    },
    async (url) => {
      await checkKeycloak(url, creds);
    }
  );
  assert.equal(form.get('grant_type'), 'password');
  assert.equal(form.get('client_id'), 'lde-e2e');
  assert.equal(form.get('client_secret'), 'sec');
  assert.equal(form.get('username'), 'lde-e2e');
  assert.equal(form.get('password'), 'pw');
});

test('a client that refuses the run app names the one-time edit', async () => {
  let asked = new URLSearchParams();
  await withServer(
    (req, body, res) => {
      if (req.url?.startsWith(AUTH)) {
        asked = new URL(req.url, 'http://x').searchParams;
        return res.writeHead(400).end('<p>Ongeldige parameter</p>');
      }
      keycloak((r) => json(r, 200, { access_token: 'tok' }))(req, body, res);
    },
    async (url) => {
      await assert.rejects(checkKeycloak(url, creds), (e: Error) => {
        assert.match(e.message, /http:\/\/localhost:4173/);
        assert.match(e.message, /linked-data-explorer/);
        assert.match(e.message, /README/);
        return true;
      });
    }
  );
  assert.equal(asked.get('client_id'), 'linked-data-explorer');
  assert.equal(asked.get('redirect_uri'), 'http://localhost:4173/');
});
