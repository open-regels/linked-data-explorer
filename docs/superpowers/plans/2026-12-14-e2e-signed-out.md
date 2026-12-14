# Signed-out browser journeys in CI (#423) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Four signed-out Playwright journeys run against the built frontend and backend on every pull request into `acc`, as a required check.

**Architecture:** A new workspace `packages/e2e` holds Playwright, its config and the journeys. A Node script builds the backend and a hermetic frontend; Playwright's two `webServer` entries start the backend on 3101 and `vite preview` on 4173. A new workflow `e2e.yml` runs `npm run test:e2e -w @linked-data-explorer/e2e` on pull requests into `acc`.

**Tech Stack:** Playwright (`@playwright/test` 1.65.1, past the 14-day cooldown), TypeScript, Node 24 (`.nvmrc`), GitHub Actions, npm workspaces.

**Spec:** `docs/superpowers/specs/2026-12-14-e2e-signed-out-design.md`

## Global Constraints

- Ports: backend `127.0.0.1:3101`, frontend `127.0.0.1:4173`. Never 3000 or 3001 (the owner's dev servers), never start or stop the owner's servers.
- Backend environment for the run: `DEPLOYMENT_ENV=dev`, `HOST=127.0.0.1`, `PORT=3101`, `OPERATON_BASE_URL=http://127.0.0.1:9/engine-rest`, `TRIPLYDB_ENDPOINT=https://triplydb.invalid/sparql`, `CORS_ORIGIN=http://127.0.0.1:4173`, and set to empty: `DATABASE_URL`, `OPERATON_USERNAME`, `OPERATON_PASSWORD`, `KEYCLOAK_URL`, `AUTH_CLIENTS`, `E2E_FIXTURES_SYNC`, `DSO_MAP_NIGHTLY_UTC`, `NODE_ENV`.
- Frontend build environment: `VITE_API_BASE_URL=http://127.0.0.1:3101`, `VITE_KEYCLOAK_URL=http://127.0.0.1:9`, `VITE_CPSV_EDITOR_URL=http://127.0.0.1:9`.
- Playwright: Chromium only, `workers: 1`, `retries: 0`, reporter `[['list'], ['html', { open: 'never' }]]`, `reuseExistingServer: !process.env.CI`, traces and screenshots on failure.
- No skip path: a server that does not start fails the run.
- Workspace `@linked-data-explorer/e2e`, private, no `test` script (the root `npm test` must not start browsers). Dev dependencies: `@playwright/test` `1.65.1`, `typescript` `~5.9.3`, `prettier` `^3.10.1` (the frontend's ranges), each with a `dependency-register.json` entry for manifest `packages/e2e`. No ESLint in this workspace (would add three more register entries; a later decision).
- Workflow job name exactly `E2E (signed out)`; `timeout-minutes: 30`; `permissions: contents: read`; actions pinned to the SHAs in `SECURITY-PIPELINE.md` (`actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`, `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0`, `actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2`); `persist-credentials: false`.
- Journeys locate by role, label and visible text, not CSS classes; fixtures are pinned copies in `packages/e2e/fixtures/` listed in `packages/e2e/fixtures/manifest.json`.
- Every `git commit` and the push are asked of the owner first: stage, report, stop. Never `--no-verify`. The ruleset changes only after the owner's yes.

## Review Focus

1. A frontend bundle that still names production hosts: the build must not contain `keycloak.open-regels.nl` or `cpsv-editor.open-regels.nl`. Test in Task 1.
2. A server that fails to start must fail the run, never pass or skip. Checked in Task 1 Step 6.
3. A DMN or SHACL journey that passes while the backend is unreachable, because a generic error text matches: the invalid-input assertions name a finding the backend returns, and the valid case asserts the success state, not the absence of an error. Tests in Task 2.
4. State leaking between journeys: the BPMN journey asserts the process is not saved before it saves it (each test gets a fresh browser context). Test in Task 3.
5. A local run while the owner's dev servers run on 3000 and 3001: passes and leaves them running. Checked by the owner in Task 4.

---

### Task 1: Workspace, harness and the changelog journey

**Files:**
- Create: `packages/e2e/package.json`, `packages/e2e/tsconfig.json`, `packages/e2e/playwright.config.ts`, `packages/e2e/scripts/build-apps.mjs`, `packages/e2e/journeys/changelog.spec.ts`, `packages/e2e/journeys/bundle.spec.ts`, `packages/e2e/README.md`, `packages/e2e/.gitignore` (`playwright-report/`, `test-results/`)
- Modify: `dependency-register.json` (three entries, manifest `packages/e2e`), `package-lock.json` (via `npm install`), root `package.json` `lint-staged` (`packages/e2e/**/*.{ts,mjs,json,md}`: `prettier --write`)

**Interfaces:**
- Produces: `npm run test:e2e -w @linked-data-explorer/e2e` = `node scripts/build-apps.mjs && playwright test`; `build-apps.mjs` builds `@linked-data-explorer/backend` and `@linked-data-explorer/frontend` with the frontend build environment from Global Constraints, exiting non-zero on failure. `playwright.config.ts` exports the backend environment as `BACKEND_ENV: Record<string, string>` for reuse in #424. `baseURL` `http://127.0.0.1:4173`. Scripts also: `typecheck` (`tsc --noEmit`), `format`, `check-format` (Prettier on the workspace).

- [x] **Step 1: Add the workspace and its dependencies** with `npm install -D @playwright/test@1.65.1 typescript@~5.9.3 prettier@^3.10.1 -w packages/e2e` (never `npm ci`; `.npmrc` cooldown applies; report any new transitive packages). Add the three register entries, assessed against `docs/dependency-criteria.md`, in the existing entries' shape. Run `npm run deps:check` and the gate locally if it has a script (`node scripts/dependency-gate.mjs` per its header). Expected: no missing-entry or cooldown failures.
- [x] **Step 2: Write the journeys:**
  - `changelog.spec.ts`, test `the changelog shows the first entry of changelog.json`: read `packages/frontend/src/changelog.json` at test time, open `/`, click the sidebar button titled `Changelog`, expect its first entry's version text visible.
  - `bundle.spec.ts`, test `the built frontend names no production host`: read every file in `packages/frontend/dist/assets`; expect none to contain `keycloak.open-regels.nl` or `cpsv-editor.open-regels.nl`, and at least one to contain `127.0.0.1:3101`.
- [x] **Step 3: Write `playwright.config.ts` and `build-apps.mjs`** per Global Constraints: two `webServer` entries, the backend (`node dist/index.js`, `cwd` `../backend`, `env` = `BACKEND_ENV`, `url` `http://127.0.0.1:3101/v1/health/ready`) and the frontend (`npx --no vite preview --host 127.0.0.1 --port 4173 --strictPort`, `cwd` `../frontend`, `url` `http://127.0.0.1:4173`), timeout 120 s each.
- [x] **Step 4: Verify each journey can fail.** Temporarily change the changelog expectation to a version that does not exist, and the bundle check to require `keycloak.open-regels.nl`. Run `npm run test:e2e -w @linked-data-explorer/e2e`. Expected: both FAIL for that reason. Restore them.
- [x] **Step 5: Run.** Same command. Expected: 2 passed; ports 3000 and 3001 untouched.
- [x] **Step 6: Verify a dead server fails the run.** Temporarily set the backend `PORT` in `BACKEND_ENV` to `3102` while its `url` stays on 3101. Run. Expected: the run fails on the webServer timeout, nothing skipped. Restore.
- [x] **Step 7: Run** `npm run typecheck -w @linked-data-explorer/e2e`, `npm run check-format -w @linked-data-explorer/e2e`, and the root `npm test` (expected: no browser starts; all existing suites pass). Write `packages/e2e/README.md`: what runs, the one command, the ports, that a local `.env` is overridden.
- [ ] **Step 8: Commit** (ask the owner first): `test(e2e): add the Playwright workspace and the changelog journey (#423)`.

### Task 2: DMN and SHACL validation journeys

**Files:**
- Create: `packages/e2e/journeys/dmn-validation.spec.ts`, `packages/e2e/journeys/shacl-validation.spec.ts`, `packages/e2e/fixtures/manifest.json`, the fixture files under `packages/e2e/fixtures/`

**Interfaces:**
- Consumes: Task 1's config and `baseURL`.

- [x] **Step 1: Pick and pin the fixtures.** A DMN from `examples/` that the backend validates as valid (check with `POST /v1/dmns/validate` through the running harness or the backend's tests), a copy of it broken in one specific way the backend reports with a named finding, a TTL from `examples/` that conforms to the shapes, and one that violates a specific shape. Record each in `manifest.json`: file, source path, what it shows.
- [x] **Step 2: Write the journeys:**
  - `dmn-validation.spec.ts`: `a valid DMN shows as valid` (open the `DMN Validator` view, upload the valid fixture, expect the view's valid state); `an invalid DMN shows its finding` (upload the broken one, expect the named finding's text).
  - `shacl-validation.spec.ts`: `a conforming TTL passes in file mode` and `a non-conforming TTL shows its violation`, the same way in the `SHACL Validator` view, file-local mode (the default).
- [x] **Step 3: Verify each can fail.** Temporarily swap the valid and invalid fixtures. Run. Expected: all four FAIL on their assertions. Restore.
- [x] **Step 4: Verify they need the backend.** Temporarily point the frontend build's `VITE_API_BASE_URL` at `http://127.0.0.1:3109`. Run. Expected: the four FAIL (no false pass on an error text). Restore.
- [x] **Step 5: Run** the whole suite: `npm run test:e2e -w @linked-data-explorer/e2e`. Expected: 6 passed.
- [ ] **Step 6: Commit** (ask the owner first): `test(e2e): add the DMN and SHACL validation journeys (#423)`.

### Task 3: BPMN modeler journey

**Files:**
- Create: `packages/e2e/journeys/bpmn-local-save.spec.ts`

- [x] **Step 1: Write the journey** `a change to a process survives a reload`: open the `BPMN Modeler` view, open a process (an example from the app's own list), make an edit that enables Save (the footer or a canvas edit), expect the change not yet saved, save, reload the page, open the same process, expect the change present. No server storage is configured, so the backend's asset routes answer 503 and the app keeps the process in the browser.
- [x] **Step 2: Verify it can fail.** Temporarily skip the save click. Run. Expected: FAIL on the after-reload assertion. Restore.
- [x] **Step 3: Run** the whole suite. Expected: 7 passed.
- [ ] **Step 4: Commit** (ask the owner first): `test(e2e): add the BPMN local save journey (#423)`.

### Task 4: Workflow, records and the gate

**Files:**
- Create: `.github/workflows/e2e.yml`
- Modify: `SECURITY-PIPELINE.md` (workflow count; pinned-actions text if a sentence counts workflows; the Chromium and apt downloads as a named exception; `E2E (signed out)` in the `acc supply-chain gate` row, once the ruleset has it), `docs/superpowers/plans/2026-12-14-e2e-signed-out.md` (ticks)

- [x] **Step 1: Write `e2e.yml`** per Global Constraints: `on: pull_request: branches: [acc]` with no path filter; concurrency per pull request; steps checkout, setup-node (`node-version-file: .nvmrc`, `cache: npm`), `npm ci`, `npx --no playwright install --with-deps chromium` (in `packages/e2e`), `npm run test:e2e -w @linked-data-explorer/e2e` with `CI: true`, and on `failure()` upload `packages/e2e/playwright-report/` and `packages/e2e/test-results/` (retention 7 days). Run zizmor as the `audit` job does (offline, with `.github/zizmor.yml`) and the repository's `check-supply-chain`. Expected: 0 findings, all pins known.
- [x] **Step 2: Update `SECURITY-PIPELINE.md`** (count and exception now; the required-checks row in Step 6).
- [x] **Step 3: Run every check** the pull request will run: root `npm run lint`, `npm run typecheck`, `npm run check-format`, `npm test`, and the e2e suite. Expected: all pass, 7 journeys passed.

**Deviations agreed during the build (14 December 2026):**

- The backend starts as `node ../backend/dist/index.js` from `packages/e2e`, not from `packages/backend`: its dotenv reads `.env` from the working directory, so this keeps a local `.env` out of the run. Pinned by `journeys/harness.spec.ts`.
- `reuseExistingServer: false` everywhere, not `!process.env.CI`: a stray server on 3101 or 4173 must fail a local run, not stand in for the build. Pinned by `journeys/harness.spec.ts`.
- Chromium is installed with the workspace script `install:browser`, not `npx --no playwright install`: npm 11's `npx` takes the tool's flags as its own, and without `--no` it could fetch an unpinned Playwright. The frontend preview runs through `npm run preview --` for the same reason.
- `setup-node` has no `cache: npm`: it adds a cache surface for a job that is not time-critical.
- The BPMN journey waits for the example processes to be seeded before creating one: `BpmnModeler.tsx` replaces a process created during seeding (an app bug, #428).
- The bundle check matches the quoted `VITE_*` values, not bare host names: the bundled changelog names hosts in prose.

- [x] **Step 4: Commit** (ask the owner first): `ci: run the signed-out journeys on pull requests into acc (#423)`. Then the owner's local check: `npm run test:e2e -w @linked-data-explorer/e2e` with their dev servers running; both stay up.
- [ ] **Step 5: After the owner's go-ahead,** push and open the pull request into `acc` (`Closes #423`). Expected: `E2E (signed out)` passes. Then, once, push a commit that breaks one journey's expectation, see the check fail with the report artifact, and push its revert. Update #423's text (no Operaton, no `TestOnly` journey) and add the Operaton container to #424.
- [ ] **Step 6: Ruleset, after the owner's yes:** add `E2E (signed out)` to ruleset `21794157` with `gh api` (read the ruleset first and send its full rule list back with the one check added), confirm with a read, and add the check to `SECURITY-PIPELINE.md`'s table in a commit on the branch (ask the owner first): `docs: require the signed-out journeys on acc (#423)`.
