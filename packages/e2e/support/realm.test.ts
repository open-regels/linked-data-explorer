// The CI realm (#424, part 2) holds what the sign-in and the author journeys
// need, and nothing that could pass for a real account.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

type Client = {
  clientId: string;
  publicClient?: boolean;
  directAccessGrantsEnabled?: boolean;
  redirectUris?: string[];
  webOrigins?: string[];
};
type Realm = {
  displayName?: string;
  realm: string;
  enabled: boolean;
  roles: { realm: { name: string }[] };
  clients: Client[];
  users: { username: string; enabled: boolean; realmRoles?: string[] }[];
};

const realm = JSON.parse(
  readFileSync(new URL('../keycloak/ronl-ci-realm.json', import.meta.url), 'utf8')
) as Realm;
const client = (id: string) => realm.clients.find((c) => c.clientId === id);
const ORIGINS = ['http://localhost:4173', 'http://localhost:3000', 'http://localhost:4174'];

test('the realm is ronl, marked CI-only', () => {
  assert.equal(realm.realm, 'ronl');
  assert.equal(realm.enabled, true);
  assert.match(realm.displayName ?? '', /CI-only/);
});

test('the realm has the role lde-author', () => {
  assert.ok(realm.roles.realm.some((r) => r.name === 'lde-author'));
});

test('the app clients are public, for the harness and the TTL editor origins', () => {
  for (const id of ['linked-data-explorer', 'ttl-editor']) {
    const c = client(id);
    assert.ok(c, id);
    assert.equal(c.publicClient, true, id);
    for (const o of ORIGINS) {
      assert.ok(c.redirectUris?.includes(`${o}/*`), `${id} redirect ${o}/*`);
      assert.ok(c.webOrigins?.includes(o), `${id} web origin ${o}`);
    }
  }
});

test('lde-e2e is a confidential client with the password grant', () => {
  const c = client('lde-e2e');
  assert.ok(c);
  assert.equal(c.publicClient, false);
  assert.equal(c.directAccessGrantsEnabled, true);
});

test('the user lde-e2e is an author', () => {
  const u = realm.users.find((x) => x.username === 'lde-e2e');
  assert.ok(u);
  assert.equal(u.enabled, true);
  assert.ok(u.realmRoles?.includes('lde-author'));
});
