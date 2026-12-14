# Backend CI readiness (#422) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The backend reports ready in a CI job without TriplyDB, exits loudly when its migrations fail, and documents the minimal CI environment.

**Architecture:** A new `GET /ready` on the existing health router (mounted at `/v1/health`), with no outbound calls. A small, testable `migrateOrExit()` replaces the bare `await migrate()` in `startServer()`. Documentation in the backend README and `.env.example`.

**Tech Stack:** Express 4, TypeScript, Jest with ts-jest and supertest, the OpenAPI contract in `packages/backend/openapi/openapi.yaml` (built to JSON by `scripts/build-openapi.cjs`).

**Spec:** `docs/superpowers/specs/2026-12-14-backend-ci-readiness-design.md`

## Global Constraints

- `/v1/health` and `/api/health` keep their behaviour and status codes; ACC's workflow waits on `/api/health`.
- The ready route makes no outbound call: not TriplyDB, Operaton, the database, SHACL or anything else.
- No log line contains `DATABASE_URL` or any credential.
- Contract first: the route is in `openapi.yaml`, with an example, before the code uses it. `info.version` is never written in the YAML (taken from `package.json`).
- Per-file branch coverage floor of 80 % (`jest.config.js`); `src/index.ts` is excluded from coverage, so testable logic does not live there.
- Work on branch `feat/422-ci-readiness`. Every `git commit` is asked of the owner first: stage, report what is staged, stop. Never `--no-verify`. Never start or stop the owner's servers or containers.
- Code comments and docs in English.

## Review Focus

1. A rejected `migrate()` whose error message itself contains the connection string: the log must still not contain it. Test in Task 2.
2. A rejection with a non-`Error` value (a string): still exit code 1 and a readable reason. Test in Task 2.
3. The ready route under the deprecated `/api/health/ready`: answers 200 and carries the same deprecation headers as `/api/health`. Test in Task 1.
4. The ready route while TriplyDB and Operaton are down: still 200, and neither is called. Test in Task 1.
5. `/v1/health` unchanged: the existing `health.routes.test.ts` cases pass untouched. Checked in Task 1 Step 4.

---

### Task 1: `GET /v1/health/ready` and its contract

**Files:**
- Modify: `packages/backend/openapi/openapi.yaml` (path `/health/ready` after `/health`; schema `Ready` next to `Health`)
- Modify: `packages/backend/src/routes/health.routes.ts`
- Test: `packages/backend/src/routes/health.routes.test.ts` (new `describe('GET /v1/health/ready')`)
- Test: the routes test that covers the deprecated `/api/health` mount (find where `deprecationMiddleware('/v1/health')` is tested and add the `/api/health/ready` case there; if no test covers that mount, add one next to `src/routes/index.ts`)

**Interfaces:**
- Produces: `GET /v1/health/ready` → 200, `application/json`, header `API-Version`, body `{ status: 'ready', version: string, build: <the same shape as Health.build> }`. Used by #423 and #425 as the CI wait target.

- [x] **Step 1: Contract.** Add operation `getReadiness` (tag `Health & monitoring`, summary "Readiness: the backend serves requests") under `/health/ready`, only a `200` response with the `ApiVersion` header and schema `Ready`. Description: answers 200 once the process listens, which is after database migrations; makes no outbound call; for CI and container readiness probes; `/health` reports the dependencies. Schema `Ready`: `required: [status, version, build]`, `status` an enum with the single value `ready`, `version` a string, `build` the same schema `Health.build` uses (reuse by `$ref` if it has one, otherwise extract one and point both at it). Add an example. Run `npm run lint:openapi` in `packages/backend`: no errors.

- [x] **Step 2: Write the failing tests** in `health.routes.test.ts`, reusing its mocks and `makeApp()`:

```ts
describe('GET /v1/health/ready', () => {
  it('answers 200 with status, version and build, and calls nothing', async () => {
    mockHealthCheck.mockRejectedValue(new Error('TriplyDB down'));
    mockAxiosGet.mockRejectedValue(new Error('Operaton down'));
    const res = await request(makeApp()).get('/v1/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ready', version: packageJson.version, build: TRACKED_BUILD });
    expect(res.headers['api-version']).toBe(packageJson.version);
    expect(mockHealthCheck).not.toHaveBeenCalled();
    expect(mockAxiosGet).not.toHaveBeenCalled();
    expect(mockGetLayerStatus).not.toHaveBeenCalled();
    expectToMatchOperation(res, 'get', '/health/ready');
  });
});
```

And in the deprecated-mount test: `GET /api/health/ready` answers 200 and carries the same deprecation headers that test already asserts for `GET /api/health`.

- [x] **Step 3: Run them to verify they fail.** Run: `npx jest src/routes/health.routes.test.ts` in `packages/backend`. Expected: the new cases fail with 404; the existing ones pass.

- [x] **Step 4: Implement** `router.get('/ready', …)` in `health.routes.ts`, registered before `router.get('/')`: sets `API-Version`, answers `{ status: 'ready', version: packageJson.version, build: getBuildInfo() }`. Run the whole backend suite: `npm test` in `packages/backend`. Expected: all pass, the coverage floor holds, the existing `/v1/health` cases are unchanged.

- [x] **Step 5: Commit** (ask the owner first): `feat(backend): add GET /v1/health/ready for CI readiness (#422)`.

### Task 2: `migrateOrExit()` at start-up

**Files:**
- Create: `packages/backend/src/db/migrateOrExit.ts`
- Test: `packages/backend/src/db/migrateOrExit.test.ts`
- Modify: `packages/backend/src/index.ts:66-67` (`await migrate()` becomes `await migrateOrExit()`)

**Interfaces:**
- Produces: `export async function migrateOrExit(run: () => Promise<void> = migrate, exit: (code: number) => never | void = process.exit): Promise<void>`. On success it returns. On a rejection it logs once with `logger.error('[DB] Database migrations failed; stopping', { error: <reason> })` and calls `exit(1)`. The reason is the error's message (or `String(value)` for a non-`Error`), with `config.database.url` replaced by `[DATABASE_URL]` wherever it occurs.

- [x] **Step 1: Write the failing tests:**
  - `returns without exiting when the migrations succeed`: `run` resolves; `exit` not called; `logger.error` not called.
  - `exits 1 and logs the reason when the migrations fail`: `run` rejects with `new Error('connect ECONNREFUSED 127.0.0.1:5432')`; `exit` called once with `1`; `logger.error` called once, its payload's `error` contains `ECONNREFUSED`.
  - `never logs the connection string`: with `config.database.url` set to `postgresql://u:secret@db:5432/lde` (mock `../utils/config`), `run` rejects with an error whose message contains that URL; the logged payload, stringified, contains neither `secret` nor the URL, and does contain `[DATABASE_URL]`.
  - `handles a rejection that is not an Error`: `run` rejects with the string `'boom'`; `exit(1)`; the logged `error` is `'boom'`.

- [x] **Step 2: Run them to verify they fail.** Run: `npx jest src/db/migrateOrExit.test.ts`. Expected: fail, module not found.

- [x] **Step 3: Implement** `migrateOrExit` as in the Interfaces block, and use it in `startServer()`. The `listen()` call stays after it.

- [x] **Step 4: Run the backend suite.** Run: `npm test` in `packages/backend`. Expected: all pass, coverage floor holds for `migrateOrExit.ts`.

- [x] **Step 5: Commit** (ask the owner first): `fix(backend): exit with a reason when the migrations fail at start-up (#422)`.

### Task 3: The minimal CI environment, documented and checked

**Files:**
- Modify: `packages/backend/README.md` (new section "Running in CI")
- Modify: `packages/backend/.env.example` (a comment block "Minimal CI environment" near the top)

- [x] **Step 1: Verify each setting against `src/utils/config.ts`** and the routes that read it, and write down the exact value for a CI start of the built backend (`npm start` in `packages/backend` after `npm run build`):
  - `NODE_ENV` and `DEPLOYMENT_ENV`: a tier that is neither ACC nor PROD (so `operaton.username`, `operaton.password` and `auth.keycloakUrl` are not required); check `formatDeploymentEnv` and the `TEST_DEPLOY_ENABLED` tier check in `dmn.routes.ts` agree with the value chosen.
  - `OPERATON_BASE_URL=http://localhost:8081/engine-rest`; `OPERATON_USERNAME`/`OPERATON_PASSWORD` unset (engine with auth off).
  - `TRIPLYDB_ENDPOINT`: any URL; say that TriplyDB views and `/v1/health` will report it down.
  - `TEST_DEPLOY_ENABLED=true`.
  - `CORS_ORIGIN`: the frontend's origin in the job.
  - `HOST=127.0.0.1` (or `0.0.0.0` when reached from a container) and `PORT=3001`.
  - `DATABASE_URL`: unset unless PostgreSQL runs; set and unreachable means exit 1 (Task 2).
  - `KEYCLOAK_URL`: unset until #424.
- [x] **Step 2: Write the README section** with those settings as a copyable block, the wait target (`GET /v1/health/ready`, and that CI waits on Operaton separately), and that `/v1/health` answers 503 without TriplyDB by design. Add the same block, commented out, to `.env.example`. Link #422, #423 and #425.
- [x] **Step 3: Run every backend check.** In `packages/backend`: `npm run lint`, `npm run lint:openapi`, `npm run typecheck`, `npm test`, `npm run build`. Expected: all pass. Report the test count.
- [x] **Step 4: Commit** (ask the owner first): `docs(backend): document the minimal CI environment (#422)`.
- [ ] **Step 5: Owner's acceptance check.** Hand the owner the exact commands: build, then start with the documented environment and only an Operaton container; `curl -i localhost:3001/v1/health/ready` gives 200 while `curl -i localhost:3001/v1/health` gives 503; with `DATABASE_URL=postgresql://x:y@127.0.0.1:1/none` the process exits with code 1 and logs `[DB] Database migrations failed; stopping` without the URL. Wait for the owner's result.
- [ ] **Step 6: After the owner's go-ahead,** push `feat/422-ci-readiness` and open the pull request into `acc` (`Closes #422`); the owner merges.
