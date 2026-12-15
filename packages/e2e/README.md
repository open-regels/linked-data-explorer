# Browser journeys

Playwright journeys against the built frontend and the built backend, signed
out (#423), with the run's own Operaton (#424). CI runs them on every pull request into `acc`
(`.github/workflows/e2e.yml`).

```bash
npm run test:e2e -w @linked-data-explorer/e2e
```

The command builds the backend and the frontend, then Playwright starts both
and stops them when the run ends:

| Server   | Address                 | Notes                                                       |
| -------- | ----------------------- | ----------------------------------------------------------- |
| Backend  | `http://127.0.0.1:3101` | The CI settings from `packages/backend/README.md`           |
| Frontend | `http://127.0.0.1:4173` | `vite preview` of a build that calls only the backend above |

The ports keep clear of the dev servers on 3000 and 3001, which keep running.
The backend starts from this folder with the settings in `BACKEND_ENV`
(`playwright.config.ts`); its dotenv finds no `.env` here, so a local
`packages/backend/.env` does not change the run. Its logs go to `logs/` here. A
port already in use fails the run rather than being reused. The frontend build points Keycloak and the CPSV editor at an unreachable
local address, so the app runs signed out and calls no production host.

## The engine (#424)

The backend deploys to and evaluates on an Operaton on this machine: in CI the
job's own container, locally the RBA stack's `ronl-operaton`. Both are on
`http://localhost:8081/engine-rest`; `E2E_OPERATON_URL` points elsewhere,
but only at `localhost`, `127.0.0.1` or `[::1]`. A shared engine is refused
before anything starts.

`ronl-operaton` checks credentials (RBA #415); CI's engine does not. Set them
in the shell, never in a `.env`:

```bash
E2E_OPERATON_USERNAME=… E2E_OPERATON_PASSWORD=… npm run test:e2e -w @linked-data-explorer/e2e
```

Before any journey, the global setup asks the engine for `/version` and stops
the run when it is down, refuses the credentials, or is not an Operaton.
`test-deploy.spec.ts` deploys signed out to tenant `TestOnly`, where the
backend removes it after 48 hours, and allows 10 such deploys per hour; each
run makes one. The checks of these settings run without Playwright:
`npm run test:support -w @linked-data-explorer/e2e`.

The first local run needs the browser: `npm run install:browser -w
@linked-data-explorer/e2e` (on Windows and macOS it skips the system packages).

The journeys do not exercise the CSP: it is a header in
`staticwebapp.config.json`, which only Azure Static Web Apps serves.

After a failure, `npx playwright show-report` opens the report.
