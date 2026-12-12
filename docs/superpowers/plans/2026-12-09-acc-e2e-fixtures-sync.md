# ACC e2e-fixtures sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The ACC backend keeps ACC's Operaton engine in step with `e2e-fixtures/`, at start-up and every 15 minutes, and the ACC deploy run fails unless the deployed build reports `in-sync`.

**Architecture:** A pure module turns `e2e-fixtures/` into deploy units with fingerprints. A sync service compares each unit with the engine through three new read calls on `operatonService` and deploys what is out of step through the same code the Modeler routes use (the process route's body is extracted into a shared function). Status lives in memory and is reported on `/v1/health`; a new ACC workflow step polls it.

**Tech Stack:** Node 24, TypeScript, Express, Jest (backend, `npm test --workspace=packages/backend`), axios to Operaton REST, GitHub Actions on Azure App Service. ronl-business-api: Playwright E2E.

**Spec:** `docs/superpowers/specs/2026-12-08-acc-e2e-fixtures-sync-design.md` (approved 9 December 2026).

## Global Constraints

- Setting `E2E_FIXTURES_SYNC`: the engine address; the sync runs only when it is set and equals `OPERATON_BASE_URL` (compare with trailing `/` removed). Absent: `off`. Different: `failed`, logged as an error. `.env.example` documents it empty.
- Deployment name: `e2e-fixtures:<unit>:<first 12 hex of the fingerprint>`; `<unit>` is the process key, or the decision file name as listed in `sharedDecisions.files` (e.g. `flevoland/awb-completeness-check.dmn`).
- Fingerprint: SHA-256 over the unit's files in a fixed order, CRLF normalised to LF, plus `SYNC_VERSION` (start at `1`), plus for a process unit the derived board owner.
- Processes are strict: in step only when the latest definition of the key under its tenant belongs to a deployment with exactly the expected name.
- Decisions: in step when a deployment with exactly the expected name exists (any age) and every key of the file has an untenanted definition. Never redeploy only because someone else's version is newer.
- External decisions (`sharedDecisions.external`): checked for an untenanted definition, never deployed; missing → `failed`, the problem names ttl-editor as owner.
- Order: decision units, then process units; one at a time; a failing unit does not stop the others.
- Start-up after `listen`, not blocking; then every 15 minutes; never two checks at once.
- Status shape: `{ state: 'off' | 'checking' | 'in-sync' | 'failed', checkedAt: string | null, deployed: string[], problems: string[] }`.
- `/v1/health` includes it as `e2eFixtures` and never changes the overall `status` because of it.
- Log prefix `[E2E fixtures]`.
- The production workflow and App Service are not touched. `e2e-fixtures/` is copied into the ACC deploy package only.
- No new dependency, Keycloak client, secret or GitHub secret.
- Owner's rules: stage, then ask before every `git commit`; no attribution lines; never start or stop a dev server; never bypass a hook. App Service settings are written by the owner from a script in `~`.

## Review Focus

1. A fixture BPMN references a form or document the manifest does not list for it: that unit fails with a readable problem, the other units still sync (Task 1, Task 4).
2. The engine is unreachable or answers 5xx during a check: `failed` with the error in `problems`, no crash, and the next tick tries again (Task 4).
3. A deploy takes longer than the 15-minute interval: the next tick does nothing while a check runs (Task 4).
4. `E2E_FIXTURES_SYNC` and `OPERATON_BASE_URL` differ only by a trailing slash: treated as equal (Task 4).
5. A fixture file checked out with CRLF line endings gives the same fingerprint as with LF, so a restart deploys nothing (Task 1).

---

### Task 1: Deploy units and fingerprints from `e2e-fixtures/`

**Files:**

- Create: `packages/backend/src/services/e2eFixtures.units.ts`
- Create: `packages/backend/src/services/e2eFixtures.units.test.ts`
- Modify: `packages/backend/src/services/operaton.service.ts` (make `deriveBoardOwner` public, unchanged body)

**Interfaces:**

- Produces:
  - `export const SYNC_VERSION = 1;`
  - `export interface ProcessUnit { kind: 'process'; key: string; tenant: string; deploymentName: string; fingerprint: string; payload: ProcessBundleInput | null; problem?: string }` (`payload` is null and `problem` set when the entry cannot be built)
  - `export interface DecisionUnit { kind: 'decision'; file: string; keys: string[]; deploymentName: string; fingerprint: string; xml: string; resourceName: string }`
  - `export interface FixtureUnits { decisions: DecisionUnit[]; processes: ProcessUnit[]; externalKeys: string[] }`
  - `export function loadFixtureUnits(root: string): FixtureUnits` (throws when `manifest.json` is missing or unparsable)
  - `export function fingerprint(parts: string[]): string` (hex SHA-256)
  - `ProcessBundleInput` is defined in Task 2; Task 1 imports the type only.

- [ ] **Step 1: Write the failing tests** in `e2eFixtures.units.test.ts`, building a temporary fixtures root (`fs.mkdtempSync`) with a small manifest:
  - `fingerprint(['a\r\nb'])` equals `fingerprint(['a\nb'])`; `fingerprint(['a'])` differs from `fingerprint(['b'])`.
  - `loadFixtureUnits(root)` on a manifest with one decision file `t/d.dmn: ['K1','K2']`, one external key `Ext`, and one tenant `t` with a process `P` (BPMN with `camunda:formRef="f1"` and `ronl:documentRef="d1, d2"`, one sub-process `S` called via `calledElement="S"`) returns: one decision unit with `deploymentName` matching `/^e2e-fixtures:t\/d\.dmn:[0-9a-f]{12}$/`, `keys` `['K1','K2']`, `resourceName` `'d.dmn'`; `externalKeys` `['Ext']`; one process unit with `deploymentName` matching `/^e2e-fixtures:P:[0-9a-f]{12}$/`, `tenant` `'t'`, payload forms ids `['f1']`, documents ids `['d1','d2']`, `subProcesses[0].filename` `'S.bpmn'`, `organization` `'t'`.
  - Changing one byte of the form file changes the process unit's fingerprint; changing only CRLF/LF of the BPMN does not.
  - A BPMN referencing `camunda:formRef="missing"` gives a process unit with `payload: null` and `problem` containing `form 'missing'`; the decision unit is still returned.
  - A sub-process without a matching `calledElement` gives `problem` containing the sub-process key.
  - The real repository: `loadFixtureUnits(path.join(__dirname, '../../../../e2e-fixtures'))` returns 9 decision units, `externalKeys` `['zorgtoeslag_resultaat']`, and process units for every top-level manifest entry, none with a `problem`.

- [ ] **Step 2: Run to see them fail**
      Run: `npm test --workspace=packages/backend -- src/services/e2eFixtures.units.test.ts`
      Expected: FAIL, module not found.

- [ ] **Step 3: Implement `loadFixtureUnits` and `fingerprint`.** Port `buildProcessDeploy` from `scripts/deploy-e2e-fixtures.mjs` (same reference regexes, `documentRef` split on commas, `signatureRef`, forms and documents matched by the `id` inside each file), returning a `problem` instead of exiting. Process fingerprint parts, in order: `String(SYNC_VERSION)`, `operatonService.deriveBoardOwner(bpmnXml) ?? ''`, the main BPMN, each sub-process BPMN in manifest order, each form file and each document file in manifest order. Decision fingerprint parts: `String(SYNC_VERSION)`, the file text. Read files as UTF-8; normalise CRLF inside `fingerprint`.

- [ ] **Step 4: Run the tests**
      Run: `npm test --workspace=packages/backend -- src/services/e2eFixtures.units.test.ts src/services/operaton.service.test.ts`
      Expected: PASS.

- [ ] **Step 5: Stage, and ask the owner before committing.** Proposed message: `feat(backend): read e2e-fixtures into deploy units with fingerprints`.

### Task 2: One process-deploy function for the route and the sync

**Files:**

- Create: `packages/backend/src/services/processBundleDeploy.ts`
- Modify: `packages/backend/src/routes/dmn.routes.ts` (the body of `POST /process/deploy` from `operatonService.deployProcess(...)` through the bundle-recording result)
- Test: `packages/backend/src/routes/dmn.routes.test.ts` (existing, unchanged) and `packages/backend/src/services/processBundleDeploy.test.ts`

**Interfaces:**

- Produces:
  - `export interface ProcessBundleInput { bpmnXml: string; deploymentName: string; forms: { id: string; schema: Record<string, unknown> }[]; subProcesses: { filename: string; xml: string }[]; documents: { id: string; template: Record<string, unknown> }[]; boardOwner?: string; organization: string }`
  - `export async function deployProcessBundle(input: ProcessBundleInput): Promise<{ deploymentId: string; resourceCount: number; bundleRecorded: boolean; bundleRecordingError?: string }>`

- [ ] **Step 1: Write the failing test** `processBundleDeploy.test.ts`: with `operatonService.deployProcess` and `recordDeployedBundle` mocked, `deployProcessBundle(input)` calls `deployProcess` with the seven arguments in the route's order and `recordDeployedBundle` with `bpmnProcessId` from the XML, `organization`, the deployment id, `operatonUrl: config.operaton.baseUrl`, form ids and document ids; a `{ recorded: false, reason: 'existing-row-not-stamped' }` result gives `bundleRecorded: false` and the same `bundleRecordingError` text the route produces today.

- [ ] **Step 2: Run to see it fail**
      Run: `npm test --workspace=packages/backend -- src/services/processBundleDeploy.test.ts`
      Expected: FAIL, module not found.

- [ ] **Step 3: Move the code** into `deployProcessBundle` and make the route call it. Validation (400s), `refuseTarget` and the response shape stay in the route.

- [ ] **Step 4: Run the new and the existing route tests**
      Run: `npm test --workspace=packages/backend -- src/services/processBundleDeploy.test.ts src/routes/dmn.routes.test.ts`
      Expected: PASS, with no change to `dmn.routes.test.ts`.

- [ ] **Step 5: Stage, and ask the owner before committing.** Proposed message: `refactor(backend): share the process-bundle deploy between route and caller`.

### Task 3: Engine reads the sync needs

**Files:**

- Modify: `packages/backend/src/services/operaton.service.ts`
- Test: `packages/backend/src/services/operaton.service.test.ts` (mock the axios client the way the file already does)

**Interfaces:**

- Produces, on `operatonService`:
  - `latestProcessDeploymentName(key: string, tenantId: string): Promise<string | null>`: `GET /process-definition?key=&tenantIdIn=&latestVersion=true`, then `GET /deployment/{deploymentId}`; `null` when no definition.
  - `hasDeploymentNamed(name: string): Promise<boolean>`: `GET /deployment?name=<name>`, true when the list is non-empty.
  - `missingUntenantedDecisions(keys: string[]): Promise<string[]>`: `GET /decision-definition?keyIn=<keys>&withoutTenantId=true&latestVersion=true`; returns the keys with no row.

- [ ] **Step 1: Write the failing tests**: each method calls the paths and params above (assert on the mocked `client.get` calls) and maps the answers: a definition plus deployment `{ name: 'e2e-fixtures:P:abc' }` → that name; no definition → `null`; `[]` → `false`; rows for `K1` only with keys `['K1','K2']` → `['K2']`. An axios error propagates.

- [ ] **Step 2: Run to see them fail**
      Run: `npm test --workspace=packages/backend -- src/services/operaton.service.test.ts`
      Expected: FAIL, methods missing.

- [ ] **Step 3: Implement the three methods**, using `engineSegment` for the deployment id in the path, as `deleteDeployment` does.

- [ ] **Step 4: Run the tests**
      Run: `npm test --workspace=packages/backend -- src/services/operaton.service.test.ts`
      Expected: PASS.

- [ ] **Step 5: Stage, and ask the owner before committing.** Proposed message: `feat(backend): engine reads for deployment names and untenanted decisions`.

### Task 4: The sync service, its setting and its timer

**Files:**

- Create: `packages/backend/src/services/e2eFixtures.sync.ts`
- Create: `packages/backend/src/services/e2eFixtures.sync.test.ts`
- Modify: `packages/backend/src/utils/config.ts` (new `e2eFixtures` block), `packages/backend/src/utils/config.test.ts`, `packages/backend/.env.example`, `packages/backend/src/index.ts` (call `startFixtureSync()` after `startDsoMapTimer()`)

**Interfaces:**

- Consumes: `loadFixtureUnits`, `FixtureUnits` (Task 1); `deployProcessBundle` (Task 2); `latestProcessDeploymentName`, `hasDeploymentNamed`, `missingUntenantedDecisions` (Task 3); `operatonService.deployDrd(xml, deploymentName, resourceName)` (existing, no tenant).
- Produces:
  - `config.e2eFixtures = { syncEngine: process.env.E2E_FIXTURES_SYNC || '', root: process.env.E2E_FIXTURES_ROOT || <package root>/e2e-fixtures if it exists, else <repo root>/e2e-fixtures }` (resolve like `utils/dsoMapConfig.ts` resolves `config/`).
  - `export type FixtureSyncState = 'off' | 'checking' | 'in-sync' | 'failed'`
  - `export interface FixtureSyncStatus { state: FixtureSyncState; checkedAt: string | null; deployed: string[]; problems: string[] }`
  - `export function getFixtureSyncStatus(): FixtureSyncStatus`
  - `export async function checkFixtures(): Promise<FixtureSyncStatus>` (one full check; returns without work when one is running)
  - `export function startFixtureSync(): void` (off when unset; error + `failed` when it differs from `OPERATON_BASE_URL`; else `checkFixtures()` now and every 15 minutes with `setInterval(...).unref()`)

- [ ] **Step 1: Write the failing tests** (mock the Task 1–3 functions and `deployDrd`):
  - unset setting → `startFixtureSync()` leaves state `off` and calls nothing;
  - setting `https://e/engine-rest/` with `OPERATON_BASE_URL` `https://e/engine-rest` → runs; `https://other` → state `failed`, one problem naming both addresses, no engine call;
  - all in step (expected names returned, `hasDeploymentNamed` true, no missing keys) → `in-sync`, `deployed: []`, no deploy call;
  - a process whose latest name differs (older hash, or a hand-made name) → `deployProcessBundle` called with `deploymentName` = the unit's name; `deployed` contains the key;
  - a decision with `hasDeploymentNamed` true but a newer foreign version latest → not deployed (only `hasDeploymentNamed` and `missingUntenantedDecisions` decide);
  - a decision with `hasDeploymentNamed` false → `deployDrd(xml, deploymentName, resourceName)` with no tenant; with a missing key → deployed;
  - call order: every `deployDrd` before every `deployProcessBundle`;
  - a unit with `problem`, a rejecting `deployProcessBundle`, and an engine read that throws each add one line to `problems`, the other units still run, final state `failed`;
  - an external key missing → `failed`, problem contains `zorgtoeslag_resultaat` and `ttl-editor`; never deployed;
  - `loadFixtureUnits` throwing → `failed` with the message;
  - two concurrent `checkFixtures()` calls → the engine is read once;
  - config: `E2E_FIXTURES_SYNC` read into `config.e2eFixtures.syncEngine`, default `''`.

- [ ] **Step 2: Run to see them fail**
      Run: `npm test --workspace=packages/backend -- src/services/e2eFixtures.sync.test.ts src/utils/config.test.ts`
      Expected: FAIL.

- [ ] **Step 3: Implement** the service and config, the `.env.example` entry (commented, empty, two lines saying it names the engine and is set on ACC only), and the call in `index.ts`. Log one `info` per deployed unit, one summary per check (`in-sync` or the count of problems), one `error` per problem.

- [ ] **Step 4: Run the tests**
      Run: `npm test --workspace=packages/backend -- src/services/e2eFixtures.sync.test.ts src/utils/config.test.ts`
      Expected: PASS.

- [ ] **Step 5: Stage, and ask the owner before committing.** Proposed message: `feat(backend): keep the engine in step with e2e-fixtures on ACC`.

### Task 5: `/v1/health` reports the sync

**Files:**

- Modify: `packages/backend/src/routes/health.routes.ts`, `packages/backend/openapi/openapi.yaml` (`Health` schema: optional property `e2eFixtures`, new schema `E2eFixturesStatus` with the Global Constraints shape and `state` as an enum)
- Test: `packages/backend/src/routes/health.routes.test.ts`

**Interfaces:**

- Consumes: `getFixtureSyncStatus()` (Task 4).

- [ ] **Step 1: Write the failing tests**: with `getFixtureSyncStatus` mocked to `{ state: 'failed', checkedAt: '2026-12-09T08:00:00.000Z', deployed: [], problems: ['x'] }`, `GET /v1/health` returns that object as `e2eFixtures`, the overall `status` is what it would be without it (`healthy` with healthy dependencies), and the response matches the OpenAPI operation (the existing `expectToMatchOperation` helper).

- [ ] **Step 2: Run to see them fail**
      Run: `npm test --workspace=packages/backend -- src/routes/health.routes.test.ts`
      Expected: FAIL.

- [ ] **Step 3: Implement** the field and the schema; run `npm run build:openapi --workspace=packages/backend` so `openapi.json` follows.

- [ ] **Step 4: Run the tests and the OpenAPI lint**
      Run: `npm test --workspace=packages/backend -- src/routes/health.routes.test.ts && npm run lint:openapi --workspace=packages/backend`
      Expected: PASS; spectral reports no errors.

- [ ] **Step 5: Stage, and ask the owner before committing.** Proposed message: `feat(backend): report the e2e-fixtures sync on /v1/health`.

### Task 6: Ship the fixtures to ACC and fail the deploy when they are not in step

**Files:**

- Modify: `.github/workflows/azure-backend-acc.yml` ("Prepare deployment package": `cp -r ../../e2e-fixtures deploy/e2e-fixtures`; new step after "Verify v1 endpoints")
- Create: `scripts/wait-for-fixtures.mjs`, `scripts/wait-for-fixtures.test.mjs`; modify root `package.json` `test:scripts` to run the test
- Modify: `scripts/deploy-e2e-fixtures.mjs` (header only), `docs/sign-in-rollout.md` (the ACC settings list, beside `LDE_E2E_PASSWORD`)

**Interfaces:**

- Produces: `scripts/wait-for-fixtures.mjs` with `export function judge(body: unknown, expectedSha: string): 'wait' | 'ok' | 'fail' | 'off'` and a CLI `node scripts/wait-for-fixtures.mjs <health-url> <expected-sha>` that polls every 15 s for at most 5 minutes, exits 0 on `ok`, 1 on `fail` or time-out (printing `problems`), and 0 with a warning on `off` (the setting is not there yet).

- [ ] **Step 1: Write the failing test** `wait-for-fixtures.test.mjs` (plain `node:test`/`assert`, like `wake-deploy-service.test.mjs`): `judge` returns `wait` when `build.sha` differs or `e2eFixtures.state` is `checking` or `checkedAt` is null; `ok` for the expected sha and `in-sync`; `fail` for the expected sha and `failed`; `off` for the expected sha and `off`; `wait` for an unreadable body.

- [ ] **Step 2: Run to see it fail**
      Run: `node scripts/wait-for-fixtures.test.mjs`
      Expected: FAIL, module not found.

- [ ] **Step 3: Implement** the script; add the workflow step `E2E fixtures in step` (`if: github.event_name != 'pull_request'`, `run: node scripts/wait-for-fixtures.mjs https://acc.backend.linkeddata.open-regels.nl/v1/health "$EXPECTED_SHA"`, with `EXPECTED_SHA` set the way the existing health step sets it); add the package copy; change the deploy script's header sentence "a fixture bundle on a shared tier is drift" to say that ACC's backend now syncs itself (design `2026-12-08-acc-e2e-fixtures-sync-design.md`) and this script stays for the local engine; document `E2E_FIXTURES_SYNC` and the rule "a bundle in `e2e-fixtures/` reaches ACC's engine automatically; other bundles are a manual Modeler deploy".

- [ ] **Step 4: Run the script tests and check the workflow**
      Run: `npm run test:scripts` and `npx prettier --check .github/workflows/azure-backend-acc.yml` (from `packages/backend` or with the file's own path; do not reformat other YAML)
      Expected: all scripts `ok`; Prettier reports no change.

- [ ] **Step 5: Stage, and ask the owner before committing.** Proposed message: `ci(acc): ship e2e-fixtures and wait until the engine is in step`.

### Task 7: Full suite and local check against a real engine

- [ ] **Step 1: Run the backend suite**
      Run: `npm test --workspace=packages/backend`
      Expected: all suites pass (2350 tests before this work, plus the new ones). A failure seen only in this run is re-run on its own before it counts.

- [ ] **Step 2: Hand the owner a local check** (they run it; never start the backend yourself): set `E2E_FIXTURES_SYNC` equal to the local `OPERATON_BASE_URL` in `packages/backend/.env`, restart their backend, and read `/v1/health`. Expected: `e2eFixtures.state` `in-sync` after the first check, `deployed` listing every unit the first time and `[]` after a second restart. In the local Operaton, the resource name of a synced process (`e2e-fixtures:<key>:<hash>.bpmn`) is accepted and the RBA local E2E suite still passes.

- [ ] **Step 3: Push and open the pull request into `acc`** once the owner says green; it must not be merged before Task 8 Step 1.

### Task 8: Rollout on ACC

- [ ] **Step 1: Hand the owner a settings script** (`~/lde-fixtures-sync.sh`): read `OPERATON_BASE_URL` of `ronl-linkeddata-backend-acc` (subscription "PDR - C1380", resource group `RONL-Preproduction`), set `E2E_FIXTURES_SYNC` to exactly that value, list it back. Do not restart: the merge deploys. Delete the script afterwards.
- [ ] **Step 2: After the owner merges**, watch "Deploy Backend to Acceptance": the step `E2E fixtures in step` passes; `/v1/health` shows `in-sync`; the `[E2E fixtures]` lines in `combined.log` (Kudu, filter on the prefix) list the deployed units.
- [ ] **Step 3: Housekeeping** as in the owner's CLAUDE.md (GitHub only; GitLab waits for the next release).

### Task 9: ronl-business-api follows (separate branch and pull request in that repository)

**Files:**

- Modify: `packages/frontend/e2e/helpers/required-processes.ts`

- [ ] **Step 1: Change `PROCESS_SPECS`** to one `key` per entry (the current `fixtureKey`), drop `deployedKey` and the `isLocalTarget ?` choice in `REQUIRED_PROCESSES`; update the comment above it: ACC's engine now carries the fixture keys too (LDE design `2026-12-08-acc-e2e-fixtures-sync-design.md`).
- [ ] **Step 2: Typecheck and lint** the frontend workspace (`npm run type-check --workspace=@ronl/frontend`, `npm run lint --workspace=@ronl/frontend`). Expected: clean.
- [ ] **Step 3: Hand the owner the E2E run against ACC** (they run it):
      `FRONTEND_URL=https://acc.mijn.open-regels.nl BACKEND_URL=https://acc.api.open-regels.nl KEYCLOAK_URL=https://acc.keycloak.open-regels.nl OPERATON_URL=https://operaton.open-regels.nl/engine-rest npm run test:e2e --workspace=@ronl/frontend`
      Expected: global-setup finds every required process and decision; the journeys pass.
- [ ] **Step 4: Stage, ask before committing, push, open the pull request into `acc`.** Proposed message: `test(e2e): require the e2e-fixtures keys on every target`.
