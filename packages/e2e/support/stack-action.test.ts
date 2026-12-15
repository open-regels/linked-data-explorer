// The reusable stack action (#425): the two pieces with logic, tested here
// because the action itself only runs in CI. The realm's origins come from the
// consumer; the backend's fixed settings must not drift from the harness's.
import './test-env.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BACKEND_ENV } from '../playwright.config.ts';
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
