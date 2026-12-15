# Browser journeys

Playwright journeys against the built frontend and the built backend, signed
out (#423), with the run's own Operaton (#424). CI runs them on every pull request into `acc`
(`.github/workflows/e2e.yml`). In CI, Operaton, Keycloak and Postgres come
from the stack action `.github/actions/lde-stack` (#425), which other
repositories use too; the harness still builds and starts the backend from
the pull request's code.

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

## Signing in (#424)

The journeys sign in at a Keycloak on this machine: in CI the job's own, with
the realm in `keycloak/ronl-ci-realm.json` (throwaway credentials, CI-only);
locally the RBA stack's, realm `ronl`, on the same `http://localhost:8080`.
`E2E_KEYCLOAK_URL` points elsewhere, on this machine only. The app, the
backend and Keycloak are all on `localhost`: the silent check-sso after the
popup sign-in needs them on one site.

Locally, give the `lde-e2e` account (it needs the realm role `lde-author`)
from the shell, never a `.env`:

```bash
E2E_OPERATON_USERNAME=… E2E_OPERATON_PASSWORD=… \
E2E_KEYCLOAK_PASSWORD=… E2E_KEYCLOAK_CLIENT_SECRET=… \
E2E_DATABASE_URL=postgresql://lde_e2e:…@localhost:5432/lde_e2e \
npm run test:e2e -w @linked-data-explorer/e2e
```

`E2E_KEYCLOAK_USERNAME` defaults to `lde-e2e`. The client secret is client
`lde-e2e`'s, for the API journeys and `e2e:deploy-fixtures`.

**Once, in the local Keycloak:** the client `linked-data-explorer` must accept
this run's app. In the admin console, realm `ronl`, add
`http://localhost:4173/*` to Valid redirect URIs and `http://localhost:4173`
to Web origins, keeping what is there. Not RBA's
`scripts/keycloak-add-lde-clients.sh`: it sets exactly one origin and would
drop `http://localhost:3000`.

The global setup checks Keycloak before any journey: up, realm `ronl`
present, the `lde-e2e` sign-in accepted, and `http://localhost:4173` accepted as
a redirect by the client; each failure names what to fix.

The journeys that sign in keep no trace outside CI: a trace holds what was typed
and sent, which locally is your real password and tokens. Screenshots of a
failure are still kept.

## The database (#424)

The backend stores the shared library (processes, forms, documents) in the
run's own database: in CI the job's own Postgres, locally a throwaway
database `lde_e2e` on the RBA stack's `ronl-postgres`. Its own start-up
migrations create the tables.

**Once, in `ronl-postgres`:**

```bash
docker exec -it ronl-postgres psql -U postgres -c "CREATE USER lde_e2e WITH PASSWORD '…';"
docker exec -it ronl-postgres psql -U postgres -c "CREATE DATABASE lde_e2e OWNER lde_e2e;"
```

`E2E_DATABASE_URL` comes from the shell (it holds the password) and has no
default. It must be on this machine and name the database `lde_e2e`: the
journeys save and delete processes, so `lde_assets`, your development library,
is refused before any server starts. A database that is down or missing stops
the backend at start-up, with its error in the run's output.

The journeys name what they create `E2E …` and delete it; a failed run can
leave one behind, which the next run removes.

The first local run needs the browser: `npm run install:browser -w
@linked-data-explorer/e2e` (on Windows and macOS it skips the system packages).

The journeys do not exercise the CSP: it is a header in
`staticwebapp.config.json`, which only Azure Static Web Apps serves.

After a failure, `npx playwright show-report` opens the report.
