// A failing local run keeps its trace, and a trace keeps the values a journey
// typed and the headers it sent. Locally those are the owner's real lde-e2e
// password and tokens (#424, part 2 review), so every journey that signs in
// keeps no trace outside CI, where the credentials are the CI realm's
// throwaway values.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const journeys = new URL('../journeys/', import.meta.url);
const NO_LOCAL_TRACE = "test.use({ trace: process.env.CI ? 'retain-on-failure' : 'off' });";

test('a journey that signs in keeps no trace outside CI', () => {
  const signingIn = readdirSync(journeys)
    .filter((f) => f.endsWith('.spec.ts'))
    .filter((f) => /keycloakCredentials|e2eToken/.test(readFileSync(new URL(f, journeys), 'utf8')));
  assert.ok(signingIn.length >= 3, `found ${signingIn.join(', ')}`);
  for (const f of signingIn) {
    assert.ok(readFileSync(new URL(f, journeys), 'utf8').includes(NO_LOCAL_TRACE), f);
  }
});
