import { defineConfig, devices } from '@playwright/test';
import { databaseUrl } from './support/database.ts';
import { keycloakUrl } from './support/keycloak.ts';
import { operatonCredentials, operatonUrl } from './support/operaton.ts';

// The backend as CI starts it (packages/backend/README.md, "Running in CI").
// The backend's dotenv reads .env from its working directory, so it is started
// from this folder, which has none: a local packages/backend/.env never reaches
// the run. Its logs/ folder lands here too, apart from the dev backend's.
const engineCredentials = operatonCredentials(process.env);

export const BACKEND_ENV: Record<string, string> = {
  DEPLOYMENT_ENV: 'dev',
  HOST: '127.0.0.1',
  PORT: '3101',
  // The engine: the job's own in CI, ronl-operaton locally (support/operaton.ts).
  OPERATON_BASE_URL: operatonUrl(process.env),
  // The anonymous test deploy to TestOnly (#163), which test-deploy.spec.ts proves.
  TEST_DEPLOY_ENABLED: 'true',
  TRIPLYDB_ENDPOINT: 'https://triplydb.invalid/sparql',
  // The run's own made-up TriplyDB: the read target is built from these, and
  // nothing in the run can reach it (.invalid never resolves). The base must
  // pass the allowlist, or read-target answers 503.
  TRIPLYDB_BASE_URL: 'https://api.triplydb.invalid',
  TRIPLYDB_ACCOUNT: 'e2e-account',
  TRIPLYDB_ALLOWED_HOSTS: 'api.triplydb.invalid',
  CORS_ORIGIN: 'http://localhost:4173',
  // The run's own database, lde_e2e only (support/database.ts); the backend's
  // start-up migrations create its tables.
  DATABASE_URL: databaseUrl(process.env),
  OPERATON_USERNAME: engineCredentials.username,
  OPERATON_PASSWORD: engineCredentials.password,
  // The run's own Keycloak (support/keycloak.ts); the frontend build uses the same.
  KEYCLOAK_URL: keycloakUrl(process.env),
  AUTH_CLIENTS: '',
  E2E_FIXTURES_SYNC: '',
  DSO_MAP_NIGHTLY_UTC: '',
  NODE_ENV: '',
};

export default defineConfig({
  testDir: './journeys',
  // Stops the run when the engine is down or refuses it (support/operaton.ts).
  globalSetup: './support/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node ../backend/dist/index.js',
      cwd: '.',
      env: BACKEND_ENV,
      // Its log goes to stdout: without this, a failed start (a database down or
      // missing, #422's migrateOrExit) shows only an exit code. The backend never
      // logs DATABASE_URL.
      stdout: 'pipe',
      url: 'http://localhost:3101/v1/health/ready',
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
      cwd: '../frontend',
      url: 'http://localhost:4173',
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
