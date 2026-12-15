import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { keycloakCredentials, keycloakUrl } from '../support/keycloak';

// Locally this journey uses the owner's real lde-e2e credentials, and a trace
// keeps what it typed and sent: none outside CI (support/traces.test.ts).
test.use({ trace: process.env.CI ? 'retain-on-failure' : 'off' });

// The e2e fixture bundle (e2e-fixtures/, used by RBA's E2E gate) deploys to the
// run's engine through the run's backend, signed in as lde-e2e (#424, part 2).
// The script itself refuses an engine that is not on this machine.
const SCRIPT = fileURLToPath(new URL('../../../scripts/deploy-e2e-fixtures.mjs', import.meta.url));

test("the e2e fixture bundle deploys to the run's engine", async () => {
  test.setTimeout(5 * 60_000);
  const creds = keycloakCredentials(process.env);
  const run = spawnSync(process.execPath, [SCRIPT], {
    encoding: 'utf8',
    timeout: 4 * 60_000,
    env: {
      ...process.env,
      LDE_URL: 'http://localhost:3101',
      KEYCLOAK_URL: keycloakUrl(process.env),
      LDE_E2E_USERNAME: creds.username,
      LDE_E2E_PASSWORD: creds.password,
      LDE_E2E_CLIENT_SECRET: creds.clientSecret,
    },
  });
  expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
});
