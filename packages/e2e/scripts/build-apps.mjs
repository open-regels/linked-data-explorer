// Builds the backend and a frontend that calls only the job's backend, before
// Playwright starts them (#423). A plain `vite build` reads .env.production,
// which names the production Keycloak and CPSV editor; the process environment
// takes precedence over that file, so the three URLs below win.
import { spawnSync } from 'node:child_process';

const FRONTEND_ENV = {
  VITE_API_BASE_URL: 'http://127.0.0.1:3101',
  VITE_KEYCLOAK_URL: 'http://127.0.0.1:9',
  VITE_CPSV_EDITOR_URL: 'http://127.0.0.1:9',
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

run('@linked-data-explorer/backend');
run('@linked-data-explorer/frontend', FRONTEND_ENV);
