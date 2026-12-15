import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import config from '../playwright.config';

// The harness itself: what a local run starts must match what CI starts.
const servers = [config.webServer].flat().filter((s) => s !== undefined);
const configDir = resolve(import.meta.dirname, '..');

test('the backend starts where no .env can load', () => {
  const backend = servers.find((s) => s.url?.includes(':3101'));
  expect(backend, 'a backend webServer on 3101').toBeDefined();
  const cwd = resolve(configDir, backend?.cwd ?? '.');
  expect(existsSync(resolve(cwd, '.env')), `.env in ${cwd}`).toBe(false);
});

test('no server already running is reused', () => {
  expect(servers.length).toBe(2);
  for (const s of servers) expect(s.reuseExistingServer, s.url).toBe(false);
});
