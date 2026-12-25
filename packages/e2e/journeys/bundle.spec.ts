import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { keycloakUrl } from '../support/keycloak.ts';

const dist = new URL('../../frontend/dist/', import.meta.url);
const assets = new URL('assets/', dist);

// The endpoints reach the browser through dist/config.js, which the build
// writes from the VITE_* values build-apps.mjs passes; the bundle itself must
// carry none of them. The bundle checks look for quoted URLs, not bare host
// names, so they test for settings, not for prose.
test('the built frontend calls no production host', () => {
  const source = readFileSync(new URL('config.js', dist), 'utf8');
  const match = /Object\.freeze\((\{.*\})\);/s.exec(source);
  expect(match, 'config.js sets window.__LDE_CONFIG__').not.toBeNull();
  const config = JSON.parse(match![1]) as Record<string, string>;
  const keycloak = keycloakUrl(process.env);
  // Booleans, not toEqual on the whole object: the message names the setting.
  expect(config.backendUrl === 'http://localhost:3101', "config.js names the run's backend").toBe(
    true
  );
  expect(config.keycloakUrl === keycloak, `config.js names the run's Keycloak, ${keycloak}`).toBe(
    true
  );
  expect(
    config.cpsvEditorUrl === 'http://127.0.0.1:9',
    'config.js names the CPSV editor stand-in'
  ).toBe(true);

  const files = readdirSync(assets).filter((f) => f.endsWith('.js'));
  const text = files.map((f) => readFileSync(new URL(f, assets), 'utf8')).join('\n');
  expect(files.length).toBeGreaterThan(0);
  // Booleans, not toContain: a failing toContain prints the whole bundle.
  for (const url of [
    'https://backend.linkeddata.open-regels.nl',
    'https://keycloak.open-regels.nl',
    'https://cpsv-editor.open-regels.nl',
    'https://operaton.open-regels.nl',
    'http://localhost:3101',
    keycloak,
    'http://127.0.0.1:9',
  ]) {
    expect(text.includes(`"${url}"`), `the bundle inlines ${url}`).toBe(false);
  }
});
