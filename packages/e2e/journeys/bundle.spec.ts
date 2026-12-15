import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { keycloakUrl } from '../support/keycloak.ts';

const assets = new URL('../../frontend/dist/assets/', import.meta.url);

// Vite inlines each VITE_* value as a quoted string. The checks look for those
// literals, not bare host names: the bundled changelog mentions hosts in prose.
test('the built frontend calls no production host', () => {
  const files = readdirSync(assets).filter((f) => f.endsWith('.js'));
  const text = files.map((f) => readFileSync(new URL(f, assets), 'utf8')).join('\n');
  expect(files.length).toBeGreaterThan(0);
  // Booleans, not toContain: a failing toContain prints the whole bundle.
  for (const url of ['https://keycloak.open-regels.nl', 'https://cpsv-editor.open-regels.nl']) {
    expect(text.includes(`"${url}"`), `the bundle inlines ${url}`).toBe(false);
  }
  expect(text.includes('"http://localhost:3101"'), "the bundle inlines the run's backend").toBe(
    true
  );
  const keycloak = keycloakUrl(process.env);
  expect(text.includes(`"${keycloak}"`), `the bundle inlines the run's Keycloak, ${keycloak}`).toBe(
    true
  );
  expect(text.includes('"http://127.0.0.1:9"'), 'the bundle inlines the CPSV editor stand-in').toBe(
    true
  );
});
