// Builds the backend and a frontend that calls only the job's backend, before
// Playwright starts them (#423). A plain `vite build` reads .env.production,
// which names the production Keycloak and CPSV editor; the process environment
// takes precedence over that file, so the three URLs below win.
// Keycloak is the run's own (#424): the job's in CI, the RBA stack's locally,
// the same URL the backend trusts. The app and the backend are on localhost,
// one site with Keycloak, so the silent check-sso after the popup sign-in sees
// its session cookie.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { keycloakUrl } from '../support/keycloak.ts';

export const FRONTEND_ENV = {
  VITE_BACKEND_URL: 'http://localhost:3101',
  VITE_KEYCLOAK_URL: keycloakUrl(process.env),
  VITE_CPSV_EDITOR_URL: 'http://127.0.0.1:9',
  VITE_OPERATON_URL: 'http://127.0.0.1:9',
};

function run(workspace, env = {}) {
  const result = spawnSync('npm', ['run', 'build', `--workspace=${workspace}`], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) {
    console.error(`[e2e] build of ${workspace} failed`);
    process.exit(result.status ?? 1);
  }
}

// Builds only when run (npm run test:e2e); importing it, as the support
// checks do, reads FRONTEND_ENV and builds nothing.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  run('@linked-data-explorer/backend');
  run('@linked-data-explorer/frontend', FRONTEND_ENV);
}
