# Browser journeys in CI, signed out (#423)

Date: 14 December 2026. Status: design, for approval.

## Intent

LDE has no browser tests. A change that breaks a screen, or breaks the backend
under a screen, reaches ACC unnoticed. This adds LDE's first Playwright journeys
and runs them on every pull request into `acc`, against the built frontend and
the built backend started in the job, so a broken journey blocks the merge and
therefore the deploy that follows it.

This is the first stage. It runs signed out. Signed-in journeys, Keycloak,
Operaton and PostgreSQL follow in #424; the reusable stack action that the TTL
editor's CI will use follows in #425.

## How it works today

- npm workspaces under `packages/*`: `backend`, `frontend`, `ropa-site`,
  `dso-map-site`. The root `npm test` runs every workspace's `test` script.
- No Playwright, Cypress or axe anywhere in the repository.
- The frontend reads `VITE_API_BASE_URL`, `VITE_KEYCLOAK_URL` and
  `VITE_CPSV_EDITOR_URL` at build time. `vite.config.ts` reads them with
  `loadEnv(mode, __dirname, 'VITE_')`, which also takes `VITE_*` variables from
  the process environment, and adds the CSP plugin on `vite build` only.
- The backend can start with only the settings in its README, "Running in CI"
  (#422), and answers `GET /v1/health/ready` once it serves requests.
  `config.ts` loads `packages/backend/.env` (dotenv), which fills any variable
  that is not set, so a local run must set them explicitly.
- No signed-out LDE screen deploys or evaluates a DMN: the BPMN modeler's and
  chain builder's deploys need an author, and chain execution needs the DMN
  list from TriplyDB. The anonymous `TestOnly` deploy serves the TTL editor.
- Deploys run after merge, on the push to `acc`. A required check on the pull
  request therefore stops a broken change before it deploys.
- Supply chain: every action is pinned to a commit SHA and listed in
  `SECURITY-PIPELINE.md`'s "What is pinned" table; zizmor (`audit`) checks the
  workflows; a new direct dependency needs a `dependency-register.json` entry
  for its manifest and is at least 14 days old (`lockfile-review`); `.npmrc`
  sets `min-release-age=14`. The ruleset `acc supply-chain gate` (id
  `21794157`) lists the required checks, and `SECURITY-PIPELINE.md` mirrors it.

## Goals

- Four signed-out journeys, each in the real built frontend against the real
  built backend:
  1. **DMN validation:** a valid DMN shows as valid; an invalid one shows its
     findings.
  2. **SHACL validation, file-local mode:** a conforming TTL passes; a
     non-conforming one shows its violations.
  3. **BPMN modeler:** a change to a process is saved in the browser and is
     still there after a reload.
  4. **Changelog:** the view opens and shows the first entry of
     `packages/frontend/src/changelog.json`, read from that file at test time.
- They run on every pull request into `acc`, whatever paths it touches, as a
  required check.
- The same command runs them locally, without touching the owner's dev servers.

## Non-goals

- Operaton, Keycloak, PostgreSQL, sign-in, deploy and evaluate: #424.
- TriplyDB-backed views (query, orchestration, merge-simulated SHACL): need
  #335 first.
- A reusable stack action for other repositories: #425.
- Accessibility checks (axe): LDE has none yet; a separate decision.
- Running the journeys against ACC or any deployed environment.
- The `main` ruleset.

## Anti-goals

- A journey that can pass while a service it needs is down. The harness has no
  skip path: if the backend or the frontend does not start, the run fails.
- A local run that quietly differs from CI because of `packages/backend/.env`.
- A local run that starts or stops the owner's dev servers (ports 3000, 3001).
- Anything floating in the pipeline: actions by SHA, the Playwright version from
  the lockfile.

## Approaches

| | Where the journeys live | How CI runs them | Trade-off |
| --- | --- | --- | --- |
| **A, chosen** | A new workspace, `packages/e2e` | Its own workflow on every pull request into `acc`, no path filter, a new required check | Runs on backend and frontend changes alike; later hosts #424's journeys. One more workflow and a ruleset change |
| B | `packages/frontend/e2e` | A step in the frontend deploy workflow | No new workflow, but that workflow runs only on frontend paths, so a breaking backend change gets through |
| C | A root `e2e/` folder | Its own workflow | As A, but mixed with the root's tooling and with `e2e-fixtures/`, which holds RBA's bundles |

The owner chose A on 14 December 2026, after choosing to leave Operaton out of
this issue (it moves to #424, where signed-in deploy and evaluate first need
it).

## Design

**Workspace.** `packages/e2e`, package `@linked-data-explorer/e2e`, private.
Its only dependency is the dev dependency `@playwright/test`, at a version at
least 14 days old, with a `dependency-register.json` entry for this manifest.
Its script is `test:e2e` (`playwright test`); it has no `test` script, so the
root `npm test` does not start browsers. Lint and format follow the repository's
existing per-workspace pattern.

**Harness.** `playwright.config.ts`: Chromium only, `workers: 1`, `retries: 0`,
reporter `list` plus `html` with `open: 'never'`, traces and screenshots kept
on failure. Two `webServer` entries, so Playwright starts and stops both:

- the built backend on `127.0.0.1:3101`, with the README's CI environment
  (`DEPLOYMENT_ENV=dev`, a placeholder `OPERATON_BASE_URL` and
  `TRIPLYDB_ENDPOINT`, `CORS_ORIGIN=http://127.0.0.1:4173`), and every variable
  a local `.env` would fill set explicitly to empty (`DATABASE_URL`,
  `OPERATON_USERNAME`, `OPERATON_PASSWORD`, `KEYCLOAK_URL`, `AUTH_CLIENTS`,
  `E2E_FIXTURES_SYNC`, `DSO_MAP_NIGHTLY_UTC`, `NODE_ENV`); ready on
  `/v1/health/ready`;
- the frontend as built, served by `vite preview` on `127.0.0.1:4173`. A plain
  `vite build` uses mode `production` and reads `.env.production`, which names
  the production Keycloak and CPSV editor; the process environment overrides
  it. The build therefore sets `VITE_API_BASE_URL=http://127.0.0.1:3101`,
  `VITE_KEYCLOAK_URL=http://127.0.0.1:9` and `VITE_CPSV_EDITOR_URL=http://127.0.0.1:9`,
  so the bundle calls only the job's backend; `initAuth()` fails to reach that
  Keycloak and carries on signed out (`auth.ts`).

  The CSP is not exercised: the plugin writes it as a Report-Only header into
  `dist/staticwebapp.config.json`, which only Azure Static Web Apps serves.

Ports 3101 and 4173 keep a local run clear of the owner's dev servers.
`reuseExistingServer` is off in CI. A script in the workspace builds both
packages with those settings before the run, so `npm run test:e2e -w
@linked-data-explorer/e2e` is the one command locally and in CI.

**Journeys.** One spec per journey, by role and visible text, not CSS. Fixtures
are pinned copies in `packages/e2e/fixtures/` with a short manifest saying where
each came from (as `e2e-fixtures/manifest.json` does for RBA's). The app's
TriplyDB-backed calls fail in this environment; no journey asserts on them, and
none may depend on them.

**Workflow.** `.github/workflows/e2e.yml`, on `pull_request` into `acc` with no
branch-path filter, so the check can never go missing. One job named
`E2E (signed out)`, `ubuntu-24.04`, `timeout-minutes: 30`, `permissions:
contents: read`. Steps: checkout (pinned SHA, `persist-credentials: false`),
setup-node from `.nvmrc` (pinned SHA), `npm ci`, `npx --no playwright install
--with-deps chromium`, `npm run test:e2e -w @linked-data-explorer/e2e` with
`CI=true`; on failure, `playwright-report/` and `test-results/` uploaded with
`actions/upload-artifact` (already pinned), retention 7 days. zizmor passes.

**Supply chain and records.** `SECURITY-PIPELINE.md`: the new workflow in the
count, the Chromium and system-package downloads as a named exception to
"nothing floats" (the browser build is fixed by the locked Playwright version;
the apt packages are not), and `E2E (signed out)` in the required-checks table.
Root `README.md` or the workspace's own README: how to run the journeys.

**Ruleset.** After the owner's yes, `E2E (signed out)` is added to ruleset
`21794157` on `refs/heads/acc` with `gh api`, and the table in
`SECURITY-PIPELINE.md` matches. Only after the workflow has run once on the
pull request, so the check name exists.

**Issues.** #423's text loses the Operaton container and the anonymous
`TestOnly` journey; #424 gains the Operaton container.

## Done when

- The pull request's own run of `E2E (signed out)` passes all four journeys.
- A deliberately broken journey, tried once on the branch and reverted, fails
  the check with the report attached.
- `npm run test:e2e -w @linked-data-explorer/e2e` passes locally with the owner's
  dev servers running, and leaves them running.
- The ruleset requires the check, and `SECURITY-PIPELINE.md` says so.
- lint, typecheck, format, `lockfile-review` and `audit` pass.

## Calls made after the builder check

- The changelog journey checks the first entry of `changelog.json`, whatever
  its status, not the package version: a deliberate version-and-changelog
  check is a separate decision.
- The build is hermetic: Keycloak and the CPSV editor point at an unreachable
  local address rather than production, and the URLs are non-empty because
  the CSP plugin rejects an invalid one and keycloak-js is created at load.
- The CSP stays out of scope for these journeys, as above.

## Left to the builder

The exact selectors and fixture files, the build script's form, the lint and
format wiring for the new workspace, and the wording in `SECURITY-PIPELINE.md`.
