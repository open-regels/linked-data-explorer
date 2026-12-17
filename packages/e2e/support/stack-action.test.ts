// The reusable stack action (#425): the two pieces with logic, tested here
// because the action itself only runs in CI. The realm's origins come from the
// consumer; the backend's fixed settings must not drift from the harness's.
import './test-env.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BACKEND_ENV } from '../playwright.config.ts';
import { checkBackendImage } from '../../../.github/actions/lde-stack/backend-image.mjs';
import { withOrigins } from '../../../.github/actions/lde-stack/realm-origins.mjs';

type Client = {
  clientId: string;
  publicClient?: boolean;
  redirectUris?: string[];
  webOrigins?: string[];
  attributes?: Record<string, string>;
};
type Realm = { clients: Client[] } & Record<string, unknown>;

const REALM_FILE = new URL('../keycloak/ronl-ci-realm.json', import.meta.url);
const realm = (): Realm => JSON.parse(readFileSync(REALM_FILE, 'utf8')) as Realm;

test('every public client accepts the given origins, and only those', () => {
  const before = realm();
  const after = withOrigins(before, 'http://localhost:5173, http://127.0.0.1:4173') as Realm;
  for (const id of ['linked-data-explorer', 'ttl-editor']) {
    const c = after.clients.find((x) => x.clientId === id)!;
    assert.deepEqual(c.redirectUris, ['http://localhost:5173/*', 'http://127.0.0.1:4173/*']);
    assert.deepEqual(c.webOrigins, ['http://localhost:5173', 'http://127.0.0.1:4173']);
    assert.equal(
      c.attributes?.['post.logout.redirect.uris'],
      'http://localhost:5173/*##http://127.0.0.1:4173/*'
    );
  }
  const e2e = (r: Realm) => r.clients.find((x) => x.clientId === 'lde-e2e');
  assert.deepEqual(e2e(after), e2e(realm()));
  const { clients: _a, ...restAfter } = after;
  const { clients: _b, ...restBefore } = realm();
  assert.deepEqual(restAfter, restBefore);
  assert.deepEqual(before, realm(), 'the input is not changed');
});

test('an origin that is not a bare http(s) origin is refused, by name', () => {
  for (const bad of [
    'http://localhost:5173/app',
    'http://localhost:5173/',
    'ftp://localhost',
    'localhost:5173',
  ]) {
    assert.throws(
      () => withOrigins(realm(), bad),
      (e: Error) => e.message.includes(bad)
    );
  }
  assert.throws(() => withOrigins(realm(), ' , '), /origin/);
});

const PER_RUN = [
  'PORT',
  'CORS_ORIGIN',
  'KEYCLOAK_URL',
  'OPERATON_BASE_URL',
  'DATABASE_URL',
  'OPERATON_USERNAME',
  'OPERATON_PASSWORD',
];

test("the action's backend settings are the harness's", () => {
  const fixed = JSON.parse(
    readFileSync(
      new URL('../../../.github/actions/lde-stack/backend-env.json', import.meta.url),
      'utf8'
    )
  ) as Record<string, string>;
  assert.deepEqual([...Object.keys(fixed), ...PER_RUN].sort(), Object.keys(BACKEND_ENV).sort());
  for (const [key, value] of Object.entries(fixed)) assert.equal(value, BACKEND_ENV[key], key);
});

// The backend image a consumer starts (#425, image follow-up): a GHCR backend
// build pinned by digest, never a moving tag; and the action's default is the
// compose stack's pin, so a release moves both or the check fails.
const STABLE =
  'ghcr.io/open-regels/lde-backend:2026.12.6@sha256:adec8c1def0732bbb5474967f9ff451a3c6942da536c85888f6515639aadbcd3';
const DIGEST = 'a'.repeat(64);

test('a backend image pinned by digest is accepted, stable or an acc build', () => {
  assert.equal(checkBackendImage(STABLE), STABLE);
  const acc = `ghcr.io/open-regels/lde-backend:sha-0123abc@sha256:${DIGEST}`;
  assert.equal(checkBackendImage(acc), acc);
});

test('any other backend image is refused by name', () => {
  for (const bad of [
    'ghcr.io/open-regels/lde-backend:2026.12.6',
    'ghcr.io/open-regels/lde-backend:stable',
    `ghcr.io/open-regels/lde-backend:2026.12.6@sha256:${'A'.repeat(64)}`,
    `ghcr.io/open-regels/lde-backend:2026.12.6@sha256:${'a'.repeat(63)}`,
    `ghcr.io/open-regels/lde-frontend:2026.12.6@sha256:${DIGEST}`,
    `docker.io/library/node:24@sha256:${DIGEST}`,
  ]) {
    assert.throws(
      () => checkBackendImage(bad),
      (e: Error) => e.message.includes(bad),
      bad
    );
  }
  assert.throws(() => checkBackendImage(''), /backend-image/);
});

test("the action's default backend image is the compose stack's pin", () => {
  const action = readFileSync(
    new URL('../../../.github/actions/lde-stack/action.yml', import.meta.url),
    'utf8'
  );
  const env = readFileSync(
    new URL('../../../deploy/compose/.env.example', import.meta.url),
    'utf8'
  );
  const actionDefault = action.match(
    /^ {2}backend-image:\n(?: {4}.*\n)*? {4}default: "?([^"\n]+)"?$/m
  )?.[1];
  const composePin = env.match(/^LDE_BACKEND_IMAGE=(.+)$/m)?.[1]?.trim();
  assert.ok(composePin, 'LDE_BACKEND_IMAGE in deploy/compose/.env.example');
  assert.equal(actionDefault, composePin);
});

// The action accepts the image only when the check prints ok: a CLI guard that
// does not run (a symlinked action path) prints nothing, and the action
// refuses, instead of starting an unchecked image.
const CHECK = fileURLToPath(
  new URL('../../../.github/actions/lde-stack/backend-image.mjs', import.meta.url)
);
const runCheck = (ref: string) => spawnSync(process.execPath, [CHECK, ref], { encoding: 'utf8' });

test('the image check prints ok for a pinned backend image, and only then', () => {
  const good = runCheck(STABLE);
  assert.equal(good.status, 0);
  assert.equal(good.stdout.trim(), 'ok');
  const bad = runCheck('ghcr.io/open-regels/lde-backend:stable');
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout.trim(), '');
  assert.match(
    bad.stderr,
    /::error::lde-stack: backend-image "ghcr.io\/open-regels\/lde-backend:stable"/
  );
});

test("the action accepts the image only on the check's ok", () => {
  const action = readFileSync(
    new URL('../../../.github/actions/lde-stack/action.yml', import.meta.url),
    'utf8'
  );
  assert.match(
    action,
    /\[ "\$\(node "\$GITHUB_ACTION_PATH\/backend-image\.mjs" "\$BACKEND_IMAGE"\)" = ok \] \|\|/
  );
});

// The TTL editor's journeys in LDE's CI (#460) start the pull request's
// backend with scripts/start-ci-backend.sh, outside the action. It must give
// the backend the same settings the action gives its container.
const perRunNames = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)].map((m) => m[1]).sort();

test("start-ci-backend.sh sets the backend's per-run settings the action sets", () => {
  const action = readFileSync(
    new URL('../../../.github/actions/lde-stack/action.yml', import.meta.url),
    'utf8'
  );
  const step = action.slice(
    action.indexOf('- name: Start the backend'),
    action.indexOf('docker run -d --name lde-backend')
  );
  const script = readFileSync(
    new URL('../../../scripts/start-ci-backend.sh', import.meta.url),
    'utf8'
  );
  const fromAction = perRunNames(step, /-e "?([A-Z_]+)=/g);
  const fromScript = perRunNames(script, /^\s*export ([A-Z_]+)=/gm);
  assert.deepEqual(fromAction, [
    'CORS_ORIGIN',
    'DATABASE_URL',
    'KEYCLOAK_URL',
    'OPERATON_BASE_URL',
    'OPERATON_PASSWORD',
    'OPERATON_USERNAME',
    'PORT',
  ]);
  assert.deepEqual(fromScript, fromAction);
  assert.match(script, /\.github\/actions\/lde-stack\/backend-env\.json/);
});
