# A reusable LDE stack action — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One composite action starts Operaton, Keycloak with the CI realm, optionally Postgres and the LDE backend; LDE's `E2E` job uses it for the services, and a second job proves the backend path.

**Architecture:** `.github/actions/lde-stack/` holds `action.yml`, a bounded wait script, a realm-origins script, and the backend's CI environment as a JSON file. The two pieces with logic (realm origins, backend environment) are plain `.mjs`/JSON so `packages/e2e`'s Node test runner covers them; drift between the action's backend environment and the harness's `BACKEND_ENV` is a support test.

**Tech Stack:** GitHub composite actions, bash, Node 24 (`node --test`), Docker on `ubuntu-24.04`.

**Spec:** `docs/superpowers/specs/2026-12-15-lde-stack-action-design.md`

## Global Constraints

- Images and digests exactly as in `e2e.yml` today: `operaton/operaton:2.1.5@sha256:ed5d68637e2024dee93c3de19472d3ba4e835073c7c8d66f2bd3f36c15616892`, `quay.io/keycloak/keycloak:23.0@sha256:14e99d6f5dd0516a5bdc82537b732cb85469ecdb15ad7fe5f11ff67521544db8`, `postgres:16-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea`.
- Container names `lde-operaton`, `lde-keycloak`, `lde-postgres`. Keycloak on 8080, Postgres on 5432.
- Inputs `origins` (default `http://localhost:4173,http://localhost:3000,http://localhost:4174`), `postgres` (`false`), `backend` (`false`), `backend-port` (`3001`), `operaton-port` (`8081`).
- Outputs `backend-url`, `operaton-url`, `keycloak-url`, `database-url`, `e2e-username`, `e2e-password`, `e2e-client-secret`, `backend-log`.
- The action never sets up Node; with `backend: 'true'` it requires Node major 24.
- Every input reaches a shell through `env:`, never `${{ }}` inside `run:` (zizmor's template-injection rule).
- No secrets; only the committed realm's throwaway values.

## Review Focus

- An origin with a path, a trailing slash, or not http(s) → refused by the realm script, naming it; never imported half-rewritten.
- A service that never becomes ready → that wait fails within its bound, naming the service, and the action prints that container's log.
- `backend: 'true'` on a runner with Node 20 → fails at once, naming Node 24.
- The backend failing its readiness wait (for example `DATABASE_URL` set but Postgres off) → the backend log is printed.
- Inputs `'false'`/`'true'` given as other spellings (`False`, `yes`) → refused, not silently treated as false.

---

### Task 1: The realm origins and the backend environment

**Files:**

- Create: `.github/actions/lde-stack/realm-origins.mjs`, `.github/actions/lde-stack/backend-env.json`
- Create: `packages/e2e/support/stack-action.test.ts`

**Interfaces:**

- Produces: `realm-origins.mjs` exports `withOrigins(realm: object, origins: string): object` and, run as `node realm-origins.mjs <in> <out> <origins>`, writes the result. `backend-env.json`: the backend's fixed CI settings (no `PORT`, `CORS_ORIGIN`, `KEYCLOAK_URL`, `OPERATON_BASE_URL`, `DATABASE_URL`, `OPERATON_USERNAME`, `OPERATON_PASSWORD`, which the action sets per run).

- [x] **Step 1: Failing tests** in `stack-action.test.ts`:
  - `withOrigins(realm, 'http://localhost:5173, http://127.0.0.1:4173')`: every public client (`linked-data-explorer`, `ttl-editor`) gets `redirectUris` `['http://localhost:5173/*', 'http://127.0.0.1:4173/*']`, `webOrigins` the two bare origins, and its `post.logout.redirect.uris` attribute `http://localhost:5173/*##http://127.0.0.1:4173/*`; `lde-e2e` and every other field are unchanged; the input object is not mutated.
  - refused, message naming the value: `http://localhost:5173/app`, `http://localhost:5173/`, `ftp://localhost`, `localhost:5173`, an empty list.
  - `backend-env.json`'s keys, plus the seven per-run keys, equal `Object.keys(BACKEND_ENV)` (import `./test-env.ts` first); its values equal `BACKEND_ENV`'s for the same keys except `PORT`.
- [x] **Step 2: Run** `npm run test:support -w @linked-data-explorer/e2e`. Expected: the new tests fail.
- [x] **Step 3: Implement** `withOrigins` (origins split on commas, trimmed, each parsed with `URL` and required to equal its own `origin`) and the CLI; write `backend-env.json` from `BACKEND_ENV` minus the per-run keys.
- [x] **Step 4: Run** test:support and the e2e typecheck. Expected: pass.

### Task 2: The action

**Files:**

- Create: `.github/actions/lde-stack/action.yml`, `.github/actions/lde-stack/wait-for.sh`, `.github/actions/lde-stack/README.md`

**Interfaces:**

- Consumes: Task 1's two files.
- Produces: the action with the Global Constraints' inputs and outputs.

- [x] **Step 1: `wait-for.sh <name> <url> <seconds> [container]`**: a deadline loop (`end=$((SECONDS + seconds))`, `curl -fsS --max-time 2 -o /dev/null`), on timeout `::error::` naming the service and seconds, then `docker logs --tail 200 <container>` when given, exit 1.
- [x] **Step 2: `action.yml`** steps, `shell: bash`, inputs through `env:`:
  1. validate: each boolean input is exactly `true` or `false`; ports are digits; with `backend == true`, `node --version` major is 24 (else `::error::` naming Node 24).
  2. Keycloak: `node realm-origins.mjs` from `packages/e2e/keycloak/ronl-ci-realm.json` (found from `$GITHUB_ACTION_PATH/../../..`) into `$RUNNER_TEMP/lde-realm/`; `docker run -d --name lde-keycloak -p 8080:8080` as part 2's step, mounting that folder.
  3. Operaton: `docker run -d --name lde-operaton -p <operaton-port>:8080 -e JAVA_OPTS=-Doperaton.bpm.run.example.enabled=false`.
  4. Postgres when asked: `docker run -d --name lde-postgres -p 5432:5432` with part 3's env.
  5. Backend when asked: `npm ci --workspace=@linked-data-explorer/backend --include-workspace-root` and `npm run build --workspace=@linked-data-explorer/backend` at the repository root (start these before the waits, so they overlap the containers' boot).
  6. Waits: Operaton `/engine-rest/version` 120 s; Keycloak realm well-known 180 s; Postgres `docker exec lde-postgres pg_isready -h 127.0.0.1 -U lde_e2e -d lde_e2e` in a deadline loop, 60 s.
  7. Backend start when asked: `backend-env.json` plus the per-run values (`PORT`, `CORS_ORIGIN` = origins, `KEYCLOAK_URL`, `OPERATON_BASE_URL`, `DATABASE_URL` or empty, empty Operaton credentials) exported, started with `nohup node <root>/packages/backend/dist/index.js` from an empty folder under `$RUNNER_TEMP`, log to `$RUNNER_TEMP/lde-backend.log`; wait on `/v1/health/ready` 120 s; on failure `tail -200` of the log.
  8. outputs written to `$GITHUB_OUTPUT`.
- [x] **Step 3: README** for consumers: the `uses:` line pinned by SHA, inputs, outputs, the Node 24 requirement, what it costs (about 2–3 minutes with the backend), that the credentials are the CI realm's throwaway values, and a failure step printing `backend-log` and `docker logs`.
- [x] **Step 4: Checks:** `actionlint` is not in the toolchain: zizmor 1.29.0 offline on `.github/`, and `bash -n wait-for.sh`.

**Deviations (15 December 2026):** the wait script takes the check as a command (`wait-for.sh <name> <seconds> <container|-> <command…>`), so Postgres's `pg_isready` uses it too. The credential outputs are read from the realm file, not written twice. `E2E` passes the realm's password and secret to the journeys from the action's outputs. The action waits for its services before returning, so in `E2E` the services no longer boot while `npm ci` runs: about a minute longer per run, in exchange for one place that starts them.

### Task 3: LDE's job on the action, and the backend proof

**Files:**

- Modify: `.github/workflows/e2e.yml`, `SECURITY-PIPELINE.md`, `packages/e2e/README.md`

- [x] **Step 1: `E2E` job**: remove the `services:` block, `Start Keycloak`, `Wait for Operaton`, `Wait for Keycloak`; after checkout, `uses: ./.github/actions/lde-stack` with `postgres: 'true'`; the job's `E2E_DATABASE_URL` stays; `Keycloak's log` becomes `docker logs lde-keycloak`. Job name stays `E2E`.
- [x] **Step 2: `Stack action (backend)` job**, `timeout-minutes: 15`, `contents: read`: checkout, setup-node from `.nvmrc`, the action with `backend: 'true'`, `postgres: 'true'`, `backend-port: '3001'`, then one bash step: a password-grant token from the outputs at the realm's token endpoint; `POST /v1/dmns/deploy` with `packages/e2e/fixtures/author-deploy.dmn` and the token → 200; `POST /v1/dmns/evaluate/E2E_AuthorDeploy_Check` with `inkomen` 29999 → `toeslag` true (`jq -e`). On failure: the backend log and the three containers' logs.
- [x] **Step 3: `SECURITY-PIPELINE.md`**: the three images are now started by the action with `docker run` (table "Where" → `lde-stack/action.yml`), Renovate sees none of them, bumped by hand with RBA's compose file; the new job.
- [x] **Step 4: e2e README**: CI's services come from the action.
- [x] **Step 5: Checks**: zizmor, `check-supply-chain` (it checks the workflows' `uses:` pins, not images; `action.yml` uses no other action, so nothing to add: say so in `SECURITY-PIPELINE.md`), lint, e2e typecheck and format, test:support.
- [ ] **Step 6:** ask to commit, push, open the PR (Closes #425); both jobs green; then the failure demo and the final review, each with the owner's yes.
