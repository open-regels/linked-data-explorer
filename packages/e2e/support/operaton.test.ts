// Checks of the harness's engine settings and its preflight. They run on
// Node's own test runner (`npm run test:support`), not in Playwright: any
// Playwright run starts the harness servers and the engine preflight, so these
// would otherwise need a signed-in engine to run at all.
import './test-env.ts';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { BACKEND_ENV } from '../playwright.config.ts';
import { checkOperaton, operatonUrl } from './operaton.ts';

test('the engine defaults to the local ronl-operaton', () => {
  assert.equal(operatonUrl({}), 'http://localhost:8081/engine-rest');
});

test('a trailing slash is dropped', () => {
  assert.equal(
    operatonUrl({ E2E_OPERATON_URL: 'http://127.0.0.1:8080/engine-rest/' }),
    'http://127.0.0.1:8080/engine-rest'
  );
});

test('an engine off this machine is refused', () => {
  for (const url of [
    'https://operaton.open-regels.nl/engine-rest',
    'http://localhost.example.com/engine-rest',
    'http://127.0.0.2:8080/engine-rest',
    'http://user@evil.example/engine-rest',
    'http://user@localhost:8081/engine-rest',
  ]) {
    assert.throws(() => operatonUrl({ E2E_OPERATON_URL: url }), /not on this machine/, url);
  }
  assert.equal(
    operatonUrl({ E2E_OPERATON_URL: 'http://[::1]:8081/engine-rest' }),
    'http://[::1]:8081/engine-rest'
  );
});

test('engine credentials come only from E2E_ variables', () => {
  assert.equal(BACKEND_ENV.OPERATON_USERNAME, process.env.E2E_OPERATON_USERNAME ?? '');
  assert.equal(BACKEND_ENV.OPERATON_PASSWORD, process.env.E2E_OPERATON_PASSWORD ?? '');
  assert.equal(BACKEND_ENV.OPERATON_BASE_URL, operatonUrl(process.env));
  assert.equal(BACKEND_ENV.TEST_DEPLOY_ENABLED, 'true');
});

const noCreds = { username: '', password: '' };

/** A throwaway server on a free port; `answer` handles each request. */
async function withServer(
  answer: (req: IncomingMessage, res: ServerResponse) => void,
  run: (url: string) => Promise<void>
): Promise<void> {
  const server = createServer(answer);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}/engine-rest`);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
}

test('an engine that is down stops the run', async () => {
  await assert.rejects(checkOperaton('http://127.0.0.1:9/engine-rest', noCreds), (e: Error) => {
    assert.match(e.message, /No Operaton answers at http:\/\/127\.0\.0\.1:9\/engine-rest/);
    assert.match(e.message, /ronl-operaton/);
    return true;
  });
});

test('an engine that refuses the credentials stops the run', async () => {
  await withServer(
    (_req, res) => res.writeHead(401).end(),
    async (url) => {
      await assert.rejects(checkOperaton(url, noCreds), (e: Error) => {
        assert.match(e.message, /E2E_OPERATON_USERNAME/);
        assert.match(e.message, /E2E_OPERATON_PASSWORD/);
        return true;
      });
    }
  );
});

test('something that is not Operaton stops the run', async () => {
  await withServer(
    (_req, res) => res.writeHead(404, { 'content-type': 'text/html' }).end('<h1>nope</h1>'),
    async (url) => {
      await assert.rejects(checkOperaton(url, noCreds), /not an Operaton/);
    }
  );
});

test('a running engine passes, with the credentials it was given', async () => {
  let seen: { path?: string; auth?: string } = {};
  await withServer(
    (req, res) => {
      seen = { path: req.url, auth: req.headers.authorization };
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"version":"2.1.5"}');
    },
    async (url) => {
      await checkOperaton(url, { username: 'e2e', password: 'pw' });
    }
  );
  assert.equal(seen.path, '/engine-rest/version');
  assert.equal(seen.auth, `Basic ${Buffer.from('e2e:pw').toString('base64')}`);
});
