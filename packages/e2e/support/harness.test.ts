// The harness's addresses (#424, part 2): the app, the backend and Keycloak
// on one site, localhost, so the silent check-sso after the popup sign-in sees
// Keycloak's session cookie; and one Keycloak URL for the backend and the build.
import './test-env.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import config, { BACKEND_ENV } from '../playwright.config.ts';
import { FRONTEND_ENV } from '../scripts/build-apps.mjs';
import { databaseUrl } from './database.ts';
import { keycloakUrl } from './keycloak.ts';

test('the backend trusts the same Keycloak the app signs in at', () => {
  assert.equal(BACKEND_ENV.KEYCLOAK_URL, keycloakUrl(process.env));
  assert.equal(FRONTEND_ENV.VITE_KEYCLOAK_URL, keycloakUrl(process.env));
});

test('the app and the backend are on localhost', () => {
  assert.equal(config.use?.baseURL, 'http://localhost:4173');
  assert.equal(BACKEND_ENV.CORS_ORIGIN, 'http://localhost:4173');
  assert.equal(FRONTEND_ENV.VITE_API_BASE_URL, 'http://localhost:3101');
});

test('the backend stores its assets in the run database', () => {
  assert.equal(BACKEND_ENV.DATABASE_URL, databaseUrl(process.env));
});

test('the backend prints its output, so a failed start shows its reason', () => {
  const servers = [config.webServer].flat();
  const backend = servers.find((s) => s?.url?.includes(':3101'));
  assert.equal(backend?.stdout, 'pipe');
});
