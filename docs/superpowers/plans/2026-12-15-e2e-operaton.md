# E2E: the job's own Operaton and the test deploy check — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The e2e harness runs against an Operaton on this machine (the job's own container in CI, the owner's `ronl-operaton` locally), and a journey proves the anonymous test deploy to `TestOnly`: deploy, evaluate, exact outputs.

**Architecture:** A small `support/operaton.ts` resolves and guards the engine address and credentials; `playwright.config.ts` feeds them to the harness backend and runs a preflight in `globalSetup`. One API-level journey uses Playwright's `request` against the backend on :3101. CI adds an Operaton service container on host port 8081, so CI and local runs use the same default address.

**Tech Stack:** Playwright 1.65 (TypeScript, `packages/e2e`), Node 24, GitHub Actions service containers, Operaton 2.1.5.

**Spec:** `docs/superpowers/specs/2026-12-15-e2e-operaton-design.md`

## Global Constraints

- Engine address: `E2E_OPERATON_URL`, default `http://localhost:8081/engine-rest`. Host must be `localhost`, `127.0.0.1` or `[::1]`; anything else is refused before any server starts.
- Credentials: `E2E_OPERATON_USERNAME` / `E2E_OPERATON_PASSWORD` from the shell only, handed to the backend as `OPERATON_USERNAME` / `OPERATON_PASSWORD`; unset → `''`. Never read from a `.env`.
- Harness backend additionally gets `TEST_DEPLOY_ENABLED: 'true'`; every other `BACKEND_ENV` value stays as it is.
- Routes: `GET /v1/dmns/deploy/options`, `POST /v1/dmns/deploy` (body `{ xml, deploymentName, filename }`, no token), `POST /v1/dmns/evaluate/<key>?tenantId=TestOnly` (body `{ variables }`, Operaton's raw response).
- Fixture decision key: `E2E_TestDeploy_Check`, used nowhere else.
- CI image: `operaton/operaton:2.1.5@sha256:ed5d68637e2024dee93c3de19472d3ba4e835073c7c8d66f2bd3f36c15616892`, authentication off, ports `8081:8080`; bounded wait on `/engine-rest/version` (120 s).
- The CI job's name stays `E2E (signed out)`: it is a required check in ruleset `21794157`; renaming it is part 2's business.
- No backend change.

## Review Focus

1. Local engine with authentication on and no credentials set → the run stops with a message naming `E2E_OPERATON_USERNAME`/`E2E_OPERATON_PASSWORD`, not a journey failing on an opaque 401. (Task 2 test.)
2. Something other than Operaton on :8081 (a 404 or non-JSON on `/version`) → the preflight says it is not an Operaton, rather than the journey failing later. (Task 2 test.)
3. Look-alike hosts: `localhost.example.com`, `127.0.0.2`, `http://user@evil.example/` → refused. (Task 1 test.)
4. `E2E_OPERATON_URL` with a trailing slash → normalised, not doubled into `//version`. (Task 1 test.)
5. The fixture key already deployed untenanted on a local engine → the journey's failure shows the backend's problem detail, not just "expected 200". (Task 3: assertion message carries the body.)

---

### Task 1: the engine address and credentials

**Files:**

- Create: `packages/e2e/support/operaton.ts`
- Modify: `packages/e2e/playwright.config.ts` (`BACKEND_ENV`)
- Create: `packages/e2e/support/operaton.test.ts`; Modify: `packages/e2e/package.json` (script `"test:support": "node --test support/*.test.ts"`)

**Interfaces:**

- Produces: `operatonUrl(env: NodeJS.ProcessEnv): string` (normalised, no trailing slash; throws `Error` naming the URL when the host is not local), `operatonCredentials(env: NodeJS.ProcessEnv): { username: string; password: string }`.

- [x] **Step 1: Failing tests** in `support/operaton.test.ts` (`node:test` and `node:assert/strict`; Node 24 runs the TypeScript directly). They run outside Playwright on purpose: any Playwright run starts the harness servers and, after Task 2, the engine preflight, so these checks would need a signed-in engine:
  - `the engine defaults to the local ronl-operaton`: `operatonUrl({})` → `'http://localhost:8081/engine-rest'`.
  - `a trailing slash is dropped`: `operatonUrl({ E2E_OPERATON_URL: 'http://127.0.0.1:8080/engine-rest/' })` → `'http://127.0.0.1:8080/engine-rest'`.
  - `an engine off this machine is refused`: for each of `https://operaton.open-regels.nl/engine-rest`, `http://localhost.example.com/engine-rest`, `http://127.0.0.2:8080/engine-rest`, `http://user@evil.example/engine-rest`: `expect(() => operatonUrl({ E2E_OPERATON_URL: u })).toThrow(/not on this machine/)`. `http://[::1]:8081/engine-rest` is accepted.
  - `engine credentials come only from E2E_ variables`: `BACKEND_ENV.OPERATON_USERNAME`/`OPERATON_PASSWORD` equal `process.env.E2E_OPERATON_USERNAME ?? ''` and `…PASSWORD ?? ''`; `BACKEND_ENV.OPERATON_BASE_URL === operatonUrl(process.env)`; `BACKEND_ENV.TEST_DEPLOY_ENABLED === 'true'`.
- [x] **Step 2: Run** `npm run test:support -w @linked-data-explorer/e2e`. Expected: FAIL (module not found / values differ).
- [x] **Step 3: Implement** `support/operaton.ts` (parse with `new URL`, compare `hostname` against the allowed set; a `username` part is refused) and wire `BACKEND_ENV`.
- [x] **Step 4: Run** the same command. Expected: PASS.

### Task 2: the preflight

**Files:**

- Modify: `packages/e2e/support/operaton.ts`; Create: `packages/e2e/support/global-setup.ts`; Modify: `playwright.config.ts` (`globalSetup`)
- Test: `packages/e2e/support/operaton.test.ts`

**Interfaces:**

- Consumes: `operatonUrl`, `operatonCredentials` (Task 1).
- Produces: `checkOperaton(url: string, creds: { username: string; password: string }): Promise<void>` — resolves when `GET <url>/version` (basic auth when a username is set, 5 s timeout) answers 200 with JSON holding a `version`; otherwise throws.

- [x] **Step 1: Failing tests**, each against a throwaway `node:http` server on port 0, closed after:
  - `an engine that is down stops the run`: `checkOperaton('http://127.0.0.1:9/engine-rest', …)` rejects with `/No Operaton answers at http:\/\/127\.0\.0\.1:9\/engine-rest/` and `/ronl-operaton/`.
  - `an engine that refuses the credentials stops the run`: server answers 401 → rejects with `/E2E_OPERATON_USERNAME/` and `/E2E_OPERATON_PASSWORD/`.
  - `something that is not Operaton stops the run`: server answers 404 HTML → rejects with `/not an Operaton/`.
  - `a running engine passes`: server answers 200 `{"version":"2.1.5"}` → resolves; with a username set, the server saw `Authorization: Basic <base64 user:pass>`.
- [x] **Step 2: Run** `npm run test:support -w @linked-data-explorer/e2e`. Expected: FAIL (`checkOperaton` not exported).
- [x] **Step 3: Implement** `checkOperaton`, and `global-setup.ts` that calls it with `operatonUrl(process.env)` and `operatonCredentials(process.env)`.
- [x] **Step 4: Run** `npm run test:support -w @linked-data-explorer/e2e`. Expected: PASS.

### Task 3: the test deploy journey

**Files:**

- Create: `packages/e2e/fixtures/test-deploy.dmn`, `packages/e2e/journeys/test-deploy.spec.ts`
- Modify: `packages/e2e/fixtures/manifest.json` if it lists the fixtures; `packages/e2e/README.md` (the engine, the variables, the 10-per-hour limit)

**Interfaces:**

- Consumes: the harness backend on `http://127.0.0.1:3101` with `TEST_DEPLOY_ENABLED` (Task 1).

- [x] **Step 1: The fixture.** One decision `E2E_TestDeploy_Check`, hit policy `UNIQUE`, input `leeftijd` (`integer`), output `categorie` (`string`): `< 18` → `"minderjarig"`, `>= 18` → `"volwassen"`.
- [x] **Step 2: The journey** (`request` fixture, `baseURL` the backend), one test, `signed out, a DMN deploys to TestOnly and evaluates there`:
  - `GET /v1/dmns/deploy/options` → `data.testDeploy` is `{ enabled: true, tenantId: 'TestOnly', ttlHours: 48 }`.
  - `POST /v1/dmns/deploy` with the fixture's XML, `deploymentName: 'e2e-test-deploy'`, `filename: 'test-deploy.dmn'`, no `Authorization` → 200 and a `deploymentId`; the assertion message is the response body.
  - Evaluate with `?tenantId=TestOnly`: `leeftijd 17` → `[{ categorie: { value: 'minderjarig', type: 'String' } }]`; `leeftijd 18` → `volwassen` (exact `toEqual` on `value`).
  - Without `tenantId`, the same evaluate is not 200: the test copy does not answer an untenanted call.
- [x] **Step 3: Run** without an engine: `E2E_OPERATON_URL=http://127.0.0.1:9/engine-rest npm run test:e2e -w @linked-data-explorer/e2e`. Expected: the run stops in global setup with the "No Operaton answers" message; no journey runs.
      **Deviation (15 December 2026):** the owner's first run failed with `ENGINE-22004 Unable to transform DMN resource`: the fixture lacked `camunda:historyTimeToLive`, which this Operaton requires. Added `180`, as `valid.dmn` and the backend's `dso.service.ts` do. The second run: 10 passed.

- [x] **Step 4: The owner runs it** against `ronl-operaton`, with `E2E_OPERATON_USERNAME`/`E2E_OPERATON_PASSWORD` set: `npm run test:e2e -w @linked-data-explorer/e2e`. Expected: all journeys pass, the new one included. (The builder does not handle the engine's credentials.)

### Task 4: the CI engine and the records

**Files:**

- Modify: `.github/workflows/e2e.yml`, `SECURITY-PIPELINE.md`

- [x] **Step 1:** In job `e2e`: `services.operaton` with the pinned image, `ports: ['8081:8080']`, `env` `JAVA_OPTS: -Doperaton.bpm.run.example.enabled=false` (authentication is off by default); a step `Support checks` (`npm run test:support -w @linked-data-explorer/e2e`) after `npm ci`; a step `Wait for Operaton` before the journeys: `curl` on `http://localhost:8081/engine-rest/version` until 200, at most 120 s, then fail. Job name unchanged.
- [x] **Step 2:** `SECURITY-PIPELINE.md`: the image in "What is pinned" (same digest as RBA's compose file), and in §7's neighbourhood a line that the engine is the job's own, authentication off, never a shared one.
- [x] **Step 3:** zizmor 1.29.0 offline on `.github/workflows/`, `npm run check-supply-chain`, `npm run typecheck -w @linked-data-explorer/e2e`, `npm run check-format -w @linked-data-explorer/e2e`, root `npm run lint`. Expected: clean.
- [ ] **Step 4:** Commit (ask first), push, open the pull request (`Refs #424`, part 1 of 3); see `E2E (signed out)` pass with the new journey in its log. With the owner's yes: one commit that breaks an expected output, see the job fail with the report attached, and its revert.

**Final review (15 December 2026):** nothing Critical. Fixed: (I1) the isolation check accepted any non-200, so an outage during the untenanted evaluate would pass as proof; it now requires Operaton's 404 `RestException` naming the key. (I2) the wait loop counted tries, and a slow port could make it outlast the step's timeout and die without its error; it now loops on a 120 s deadline. Deferred minors: `operatonUrl` returns the raw string (a `?query` gives a misleading message); the preflight sends Basic auth with a username alone, the backend only with both; the rate limit is counted per backend start, so the spec's and README's cross-run limit does not exist; the spec omits `[::1]`; Renovate's actions group will also bump the Operaton image; the support test imports the config at module scope.
