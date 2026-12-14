import { defineConfig, devices } from '@playwright/test';

// The backend as CI starts it (packages/backend/README.md, "Running in CI").
// The backend's dotenv reads .env from its working directory, so it is started
// from this folder, which has none: a local packages/backend/.env never reaches
// the run. Its logs/ folder lands here too, apart from the dev backend's.
export const BACKEND_ENV: Record<string, string> = {
  DEPLOYMENT_ENV: 'dev',
  HOST: '127.0.0.1',
  PORT: '3101',
  OPERATON_BASE_URL: 'http://127.0.0.1:9/engine-rest',
  TRIPLYDB_ENDPOINT: 'https://triplydb.invalid/sparql',
  CORS_ORIGIN: 'http://127.0.0.1:4173',
  DATABASE_URL: '',
  OPERATON_USERNAME: '',
  OPERATON_PASSWORD: '',
  KEYCLOAK_URL: '',
  AUTH_CLIENTS: '',
  E2E_FIXTURES_SYNC: '',
  DSO_MAP_NIGHTLY_UTC: '',
  NODE_ENV: '',
};

export default defineConfig({
  testDir: './journeys',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node ../backend/dist/index.js',
      cwd: '.',
      env: BACKEND_ENV,
      url: 'http://127.0.0.1:3101/v1/health/ready',
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
      cwd: '../frontend',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
