# E2E: the job's own Keycloak and the signed-in journeys — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The e2e run signs in as `lde-e2e` against a Keycloak on this machine (the job's own in CI, the owner's RBA Keycloak locally), deploys and evaluates as an author, and puts the e2e fixture bundle on the run's engine.

**Architecture:** `support/keycloak.ts` mirrors part 1's `support/operaton.ts`: a guarded address, shell-only credentials, a preflight in global setup. The harness moves from `127.0.0.1` to `localhost` so the app and Keycloak are same-site. One browser journey proves the popup sign-in; API-level journeys use a password-grant token for the author deploy and run `scripts/deploy-e2e-fixtures.mjs`. CI starts Keycloak with `docker run` and the committed realm.

**Tech Stack:** Playwright 1.65, Node 24 (`node --test` with type stripping), Keycloak 23.0, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-15-e2e-keycloak-design.md`

## Global Constraints

- Keycloak address: `E2E_KEYCLOAK_URL`, default `http://localhost:8080`; host must be `localhost`, `127.0.0.1` or `[::1]` (reuse part 1's rule, one shared helper).
- Credentials from the shell only: `E2E_KEYCLOAK_USERNAME` (default `lde-e2e`), `E2E_KEYCLOAK_PASSWORD`, `E2E_KEYCLOAK_CLIENT_SECRET`. Never a `.env`.
- Realm `ronl`; role `lde-author`; public clients `linked-data-explorer`, `ttl-editor`; confidential client `lde-e2e` (direct access grants on); user `lde-e2e` with `lde-author`.
- Harness origins: app `http://localhost:4173`, backend `http://localhost:3101` (servers keep binding where they do; only the URLs change). Backend `KEYCLOAK_URL` and the frontend build's `VITE_KEYCLOAK_URL` are the same string.
- Author-deploy key `E2E_AuthorDeploy_Check`; never part 1's `E2E_TestDeploy_Check`.
- CI image: `quay.io/keycloak/keycloak:23.0@sha256:14e99d6f5dd0516a5bdc82537b732cb85469ecdb15ad7fe5f11ff67521544db8`, `start-dev --import-realm`, host port 8080, `KC_HOSTNAME=localhost`; wait on `/realms/ronl/.well-known/openid-configuration`, a 180 s deadline loop (part 1's pattern).
- ttl-editor checkout in CI: `open-regels/ttl-editor` at `6fd0740eb191d70ff37ea1fa8631ea7987dd434f`, `persist-credentials: false`, `TTL_EDITOR_REPO` pointing at it.
- Job rename `E2E (signed out)` → `E2E` only together with the ruleset `21794157` change, with the owner's yes at that moment.

## Review Focus

1. The owner's `lde-e2e` lacks `lde-author` → the app shows "View only"; the sign-in journey fails saying the role is missing. (Task 3.)
2. The local client lacks the `http://localhost:4173` redirect → Keycloak shows "Invalid parameter: redirect_uri" in the popup; the journey fails naming the one-time client edit. (Task 3.)
3. Wrong password vs wrong client secret → the preflight names the right variable. (Task 1.)
4. Keycloak up but realm `ronl` missing (a fresh Keycloak) → the preflight says the realm is missing, not "down". (Task 1.)
5. The signed-out journeys stay signed out: a fresh browser context per test, and the bundle check still proves no production host. (Task 2.)

---

### Task 1: the Keycloak address, credentials and preflight

**Files:** Create `packages/e2e/support/keycloak.ts`, `packages/e2e/support/keycloak.test.ts`; Modify `support/operaton.ts` (export the shared local-host check), `support/global-setup.ts`.

**Interfaces:**

- Produces: `keycloakUrl(env): string` (default `http://localhost:8080`, no trailing slash, local only); `keycloakCredentials(env): { username: string; password: string; clientSecret: string }`; `e2eToken(url, creds): Promise<string>` (password grant on client `lde-e2e`, realm `ronl`); `checkKeycloak(url, creds): Promise<void>`.

- [x] **Step 1: Failing tests** in `support/keycloak.test.ts` (throwaway `node:http` servers as in part 1):
  - `keycloakUrl({})` → `'http://localhost:8080'`; a remote or look-alike host throws `/not on this machine/`.
  - down (`http://127.0.0.1:9`) → rejects `/No Keycloak answers at/` and `/RBA stack/`;
  - well-known 404 → rejects `/realm ronl/`;
  - token endpoint 401 `{"error":"invalid_grant"}` → rejects `/E2E_KEYCLOAK_PASSWORD/`;
  - token endpoint 401 `{"error":"unauthorized_client"}` or `invalid_client` → rejects `/E2E_KEYCLOAK_CLIENT_SECRET/`;
  - all good → resolves; the server saw `grant_type=password`, `client_id=lde-e2e`, the username and the secret.
- [x] **Step 2: Run** `npm run test:support -w @linked-data-explorer/e2e`. Expected: FAIL (module not found).
- [x] **Step 3: Implement**, and have global setup run `checkKeycloak` after `checkOperaton`.
- [x] **Step 4: Run** the same. Expected: PASS, part 1's 8 tests too.

### Task 2: the harness on `localhost`, wired to Keycloak

**Files:** Modify `packages/e2e/playwright.config.ts` (`BACKEND_ENV`: `CORS_ORIGIN 'http://localhost:4173'`, `KEYCLOAK_URL keycloakUrl(process.env)`; `baseURL`; webServer `url`s), `packages/e2e/scripts/build-apps.mjs` (`VITE_API_BASE_URL 'http://localhost:3101'`, `VITE_KEYCLOAK_URL` from `keycloakUrl`), `journeys/bundle.spec.ts`, `journeys/test-deploy.spec.ts` (its `BACKEND`), `support/operaton.test.ts`.

- [x] **Step 1: Failing tests:** in `support/operaton.test.ts` (or a new `support/harness.test.ts`): `BACKEND_ENV.KEYCLOAK_URL === keycloakUrl(process.env)`, `BACKEND_ENV.CORS_ORIGIN === 'http://localhost:4173'`. In `bundle.spec.ts`: the bundle inlines `"http://localhost:3101"` and `"http://localhost:8080"` (with the default URL), and still no production host.
- [x] **Step 2: Run** `npm run test:support`. Expected: FAIL.
- [x] **Step 3: Implement.** Keep `VITE_CPSV_EDITOR_URL` at the unreachable stand-in.
- [x] **Step 4: Run** `npm run test:support`. Expected: PASS. (The bundle check runs with the journeys in Task 3.)

### Task 3: the CI realm and the sign-in journey

**Files:** Create `packages/e2e/keycloak/ronl-ci-realm.json`, `packages/e2e/support/realm.test.ts`, `packages/e2e/journeys/sign-in.spec.ts`; Modify `packages/e2e/README.md`.

- [x] **Step 1: Failing test** `support/realm.test.ts`: the realm file parses; realm `ronl`; role `lde-author`; clients `linked-data-explorer` and `ttl-editor` public, each with redirect URIs `http://localhost:4173/*`, `http://localhost:3000/*`, `http://localhost:4174/*` and matching web origins; client `lde-e2e` confidential with `directAccessGrantsEnabled: true`; user `lde-e2e` enabled, with `lde-author`; a top-level `"_comment"` containing `CI-only`.
- [x] **Step 2: Run** `npm run test:support`. Expected: FAIL (file missing).
- [x] **Step 3: Write the realm.** Token claims the backend needs: `azp` (default), `realm_access.roles` (default roles scope), a name for the menu (`firstName`/`lastName` set).
- [x] **Step 4: Run** `npm run test:support`. Expected: PASS.
- [x] **Step 5: The journey** `signed in through Medewerker, the app shows an author`: open the sign-in menu, click "Medewerker" while waiting for the `popup`; in the popup fill `#username` (from `keycloakCredentials`) and `#password`, click `#kc-login`; on the page expect the "Sign out" button and no "View only". If the popup shows `Invalid parameter: redirect_uri`, fail with a message naming the one-time client edit (README); if "View only" shows, fail naming the `lde-author` role.
- [x] **Step 6: The owner's one-time edit**, documented in the README: in the local Keycloak admin console, realm `ronl`, client `linked-data-explorer`, add `http://localhost:4173/*` to Valid redirect URIs and `http://localhost:4173` to Web origins, keeping what is there. Not RBA's script: it sets exactly one origin and would drop `http://localhost:3000`.

**Deviations (15 December 2026):** the CI-only marking is in the realm's `displayName`, not a top-level `_comment`, which Keycloak's import may reject. `scripts/build-apps.mjs` exports `FRONTEND_ENV` and builds only when run, so the support checks can read it (with a `.d.mts` for the typecheck). The servers keep listening on `127.0.0.1` while every URL says `localhost`; the owner's run (13 passed) confirms that works. The owner made the one-time client edit before Task 3.

### Task 4: the author deploy and the fixture bundle

**Files:** Create `packages/e2e/fixtures/author-deploy.dmn` (+ `manifest.json` entry), `packages/e2e/journeys/author-deploy.spec.ts`, `packages/e2e/journeys/deploy-fixtures.spec.ts`.

- [x] **Step 1:** Fixture: decision `E2E_AuthorDeploy_Check`, `camunda:historyTimeToLive="180"`, input `inkomen` (`integer`), output `toeslag` (`boolean`): `< 30000` → `true`, `>= 30000` → `false`.
- [x] **Step 2:** `author-deploy.spec.ts`, `as an author, a DMN deploys untenanted and evaluates`: token from `e2eToken`; `POST /v1/dmns/deploy` with `Authorization: Bearer …` → 200 with a `deploymentId` (message: the body); evaluate untenanted `inkomen 29999` → `toeslag true`, `30000` → `false`, exact; the same deploy without a token is the signed-out test deploy path, not checked here.
- [x] **Step 3:** `deploy-fixtures.spec.ts`, `the e2e fixture bundle deploys to the run's engine`: run `node ../../scripts/deploy-e2e-fixtures.mjs` with `LDE_URL http://localhost:3101`, `KEYCLOAK_URL`, `LDE_E2E_USERNAME`/`LDE_E2E_PASSWORD`/`LDE_E2E_CLIENT_SECRET` from `keycloakCredentials`, `TTL_EDITOR_REPO` passed through; expect exit 0, output as the message; test timeout 5 minutes.
- [x] **Step 4: The owner runs** `E2E_OPERATON_USERNAME=… E2E_OPERATON_PASSWORD=… E2E_KEYCLOAK_PASSWORD=… E2E_KEYCLOAK_CLIENT_SECRET=… npm run test:e2e -w @linked-data-explorer/e2e` after the one-time edit. Expected: all pass.

### Task 5: CI, the records, the pull request

**Files:** Modify `.github/workflows/e2e.yml`, `SECURITY-PIPELINE.md`, `packages/e2e/README.md`.

- [x] **Step 1:** In the job: check out `open-regels/ttl-editor` at the pinned commit into `ttl-editor/` (`persist-credentials: false`); a `Start Keycloak` step (`docker run -d --name keycloak -p 8080:8080 -e KC_HOSTNAME=localhost -e KC_HTTP_ENABLED=true -e KC_HOSTNAME_STRICT=false -v "$PWD/packages/e2e/keycloak:/opt/keycloak/data/import:ro" <image> start-dev --import-realm`); `Wait for Keycloak` (180 s deadline loop on the realm's well-known); the journeys step gets `E2E_KEYCLOAK_PASSWORD`, `E2E_KEYCLOAK_CLIENT_SECRET` (the realm's throwaway values, plain) and `TTL_EDITOR_REPO`; on failure, `docker logs keycloak` before the upload.
- [x] **Step 2:** `SECURITY-PIPELINE.md`: the Keycloak image in the container table; the ttl-editor checkout as a pinned commit of a sibling repository; the throwaway values in the workflow and realm.
- [x] **Step 3:** zizmor 1.29.0 offline, `check-supply-chain`, root `lint`, e2e `typecheck` and `check-format`, `test:support`. Expected: clean.
- [ ] **Step 4:** Commit (ask), push, open the pull request (`Refs #424`, part 2 of 3); CI green. Then, with the owner's yes: rename the job to `E2E` and change ruleset `21794157`'s required check in the same step; the failure demo and its revert.

**Final review (15 December 2026):** nothing Critical. Fixed: (I1) a client without this run's redirect was detected only by Keycloak's stock error text, which RBA's theme does not show, so locally it ended in a bare timeout; the preflight now asks the authorization endpoint and a 400 names the one-time edit. (I2) a failing local run kept the owner's real password and tokens in its trace; the journeys that sign in keep no trace outside CI. Deferred minors: two token-endpoint refusals give the wrong advice; the preflight checks neither the issuer nor the role; the build script's main check uses `argv[1]`, not a real path; a fixture-deploy timeout gives an empty message; `SECURITY-PIPELINE.md` implies Renovate covers the Keycloak image, which a `docker run` step hides from it; the harness test imports the config at module scope.
