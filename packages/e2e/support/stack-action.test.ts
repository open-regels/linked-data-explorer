// The reusable stack action (#425): the two pieces with logic, tested here
// because the action itself only runs in CI. The realm's origins come from the
// consumer; the backend's fixed settings must not drift from the harness's.
import './test-env.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BACKEND_ENV } from '../playwright.config.ts';
import { checkBackendImage } from '../../../.github/actions/lde-stack/backend-image.mjs';
import { withLdeParts, withOrigins } from '../../../.github/actions/lde-stack/realm-origins.mjs';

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

// A consumer's realm (RBA #265): LDE's CI clients, role and user added to it,
// each client with the mappers that put realm_access.roles, preferred_username
// and name in its tokens whatever the consumer's client scopes are.
type Named = { name: string };
type FullRealm = Realm & {
  realm: string;
  roles?: { realm?: Named[] };
  users?: { username: string }[];
};
type Mapped = Client & { protocolMappers?: Named[] };

const MAPPERS = (
  JSON.parse(
    readFileSync(
      new URL('../../../.github/actions/lde-stack/client-mappers.json', import.meta.url),
      'utf8'
    )
  ) as { mappers: Named[] }
).mappers;
const LDE_CLIENTS = ['linked-data-explorer', 'ttl-editor', 'lde-e2e'];

const consumer = () => ({
  realm: 'ronl',
  displayName: 'Consumer',
  clientScopes: [{ name: 'municipality' }],
  identityProviders: [{ alias: 'digid' }],
  roles: { realm: [{ name: 'caseworker' }] },
  clients: [
    {
      clientId: 'consumer-app',
      publicClient: true,
      redirectUris: ['https://acc.consumer.example/*'],
      webOrigins: ['https://acc.consumer.example'],
    },
    { clientId: 'consumer-m2m', publicClient: false, secret: 'x' },
  ],
  users: [{ username: 'test-citizen' }],
});
const merge = (base: object = consumer()) => withLdeParts(base, realm(), MAPPERS) as FullRealm;

test("the merge adds the CI realm's clients, role and user", () => {
  const after = merge();
  assert.deepEqual(
    after.clients.map((c) => c.clientId),
    ['consumer-app', 'consumer-m2m', ...LDE_CLIENTS]
  );
  assert.deepEqual(
    after.roles?.realm?.map((r) => r.name),
    ['caseworker', 'lde-author']
  );
  assert.deepEqual(
    after.users?.map((u) => u.username),
    ['test-citizen', 'lde-e2e']
  );
});

test('each added client carries the three mappers, and only those', () => {
  const after = merge();
  for (const c of after.clients as Mapped[]) {
    const names = c.protocolMappers?.map((m) => m.name);
    if (LDE_CLIENTS.includes(c.clientId)) {
      assert.deepEqual(names, ['realm_roles', 'username', 'full name'], c.clientId);
    } else {
      assert.equal(names, undefined, c.clientId);
    }
  }
});

test("the consumer's realm is otherwise unchanged, and no input is changed", () => {
  const base = consumer();
  const ci = realm();
  const after = withLdeParts(base, ci, MAPPERS) as FullRealm;
  const ciNames = new Set(ci.clients.map((c) => c.clientId));
  assert.deepEqual(
    {
      ...after,
      clients: after.clients.filter((c) => !ciNames.has(c.clientId)),
      roles: { realm: after.roles?.realm?.filter((r) => r.name !== 'lde-author') },
      users: after.users?.filter((u) => u.username !== 'lde-e2e'),
    },
    consumer()
  );
  assert.deepEqual(base, consumer());
  assert.deepEqual(ci, realm());
});

test('a client, role or user the CI realm adds is refused when already there', () => {
  const cases: [string, (r: ReturnType<typeof consumer>) => void][] = [
    ['ttl-editor', (r) => r.clients.push({ clientId: 'ttl-editor', publicClient: true } as never)],
    ['lde-author', (r) => r.roles.realm.push({ name: 'lde-author' })],
    ['lde-e2e', (r) => r.users.push({ username: 'lde-e2e' })],
  ];
  for (const [name, add] of cases) {
    const base = consumer();
    add(base);
    assert.throws(
      () => merge(base),
      (e: Error) => e.message.includes(name),
      name
    );
  }
  const other = consumer();
  other.clients.push({ clientId: 'TTL-Editor', publicClient: true } as never);
  assert.doesNotThrow(() => merge(other), 'client ids are case-sensitive in Keycloak');
});

test('a realm not named ronl is refused by name', () => {
  assert.throws(
    () => merge({ ...consumer(), realm: 'other' }),
    (e: Error) => e.message.includes('other')
  );
});

test('a minimal export merges', () => {
  const after = merge({ realm: 'ronl' });
  assert.deepEqual(
    after.clients.map((c) => c.clientId),
    LDE_CLIENTS
  );
  assert.deepEqual(
    after.roles?.realm?.map((r) => r.name),
    ['lde-author']
  );
  assert.deepEqual(
    after.users?.map((u) => u.username),
    ['lde-e2e']
  );
});

test("origins apply to the merged realm's public clients, the consumer's too", () => {
  const after = withOrigins(merge(), 'http://localhost:5173') as Realm;
  for (const id of ['consumer-app', 'linked-data-explorer', 'ttl-editor']) {
    const c = after.clients.find((x) => x.clientId === id)!;
    assert.deepEqual(c.redirectUris, ['http://localhost:5173/*'], id);
    assert.deepEqual(c.webOrigins, ['http://localhost:5173'], id);
  }
});

const SCRIPT = fileURLToPath(
  new URL('../../../.github/actions/lde-stack/realm-origins.mjs', import.meta.url)
);
const CI_REALM = fileURLToPath(REALM_FILE);
const runRealm = (...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

test('the CLI merges with --base, and refuses a missing base by name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lde-realm-'));
  const base = join(dir, 'consumer.json');
  const out = join(dir, 'out.json');
  writeFileSync(base, JSON.stringify(consumer()));
  const ok = runRealm('--base', base, CI_REALM, out, 'http://localhost:5173');
  assert.equal(ok.status, 0, ok.stderr);
  const written = JSON.parse(readFileSync(out, 'utf8')) as FullRealm;
  assert.deepEqual(written, withOrigins(merge(), 'http://localhost:5173'));

  const missing = join(dir, 'nope.json');
  const bad = runRealm('--base', missing, CI_REALM, out, 'http://localhost:5173');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /::error::/);
  assert.ok(bad.stderr.includes('nope.json'), bad.stderr);
});

test('without --base the CLI writes the CI realm, as before', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lde-realm-'));
  const out = join(dir, 'out.json');
  const run = runRealm(CI_REALM, out, 'http://localhost:5173');
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(
    JSON.parse(readFileSync(out, 'utf8')),
    withOrigins(realm(), 'http://localhost:5173')
  );
});

test('the action passes realm to the script only when it is set', () => {
  const action = readFileSync(
    new URL('../../../.github/actions/lde-stack/action.yml', import.meta.url),
    'utf8'
  );
  assert.match(action, /^ {2}realm:\n(?: {4}.*\n)*? {4}default: ""$/m);
  const step = action.slice(
    action.indexOf('- name: Start Keycloak'),
    action.indexOf('docker run -d --name lde-keycloak')
  );
  assert.match(step, /REALM: \$\{\{ inputs\.realm \}\}/);
  assert.match(
    step,
    /if \[ -n "\$REALM" \]; then\n\s*base=\(--base "\$GITHUB_WORKSPACE\/\$REALM"\)/
  );
  assert.match(step, /realm-origins\.mjs" "\$\{base\[@\]\}" \\/);
});

// ronl-business-api#265: the RONL login pages are its own theme; the E2E gate's
// accessibility scans need them, not Keycloak's default.
test("the action mounts a consumer's themes folder only when it is set, and refuses a missing one", () => {
  const action = readFileSync(
    new URL('../../../.github/actions/lde-stack/action.yml', import.meta.url),
    'utf8'
  );
  assert.match(action, /^ {2}themes:\n(?: {4}.*\n)*? {4}default: ""$/m);
  const step = action.slice(
    action.indexOf('- name: Start Keycloak'),
    action.indexOf('- name: Start Operaton')
  );
  assert.match(step, /THEMES: \$\{\{ inputs\.themes \}\}/);
  assert.match(step, /if \[ -n "\$THEMES" \]; then/);
  assert.match(step, /\[ -d "\$GITHUB_WORKSPACE\/\$THEMES" \] \|\| \{\s*echo "::error::themes: /);
  assert.match(step, /themes=\(-v "\$GITHUB_WORKSPACE\/\$THEMES:\/opt\/keycloak\/themes:ro"\)/);
  assert.match(
    step,
    /docker run -d --name lde-keycloak[^\n]*\\\n(?:.*\\\n)*?\s*"\$\{themes\[@\]\}" \\/
  );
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
