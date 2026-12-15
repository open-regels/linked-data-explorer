# E2E part 3: Postgres and the asset journeys — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The e2e run gets its own database, and journeys prove an author's save, list, load and delete of a process in the Modeler, and of forms and documents through the API.

**Architecture:** `support/database.ts` checks `E2E_DATABASE_URL` (local host, database `lde_e2e`) when the Playwright config loads and hands it to the backend as `DATABASE_URL`; the backend's own migrations create the schema. CI adds a `postgres` job service. Journeys sign in through a shared helper.

**Tech Stack:** Playwright 1.65, Node's test runner for `support/*.test.ts`, GitHub Actions, `postgres:16-alpine`.

**Spec:** `docs/superpowers/specs/2026-12-15-e2e-postgres-design.md`

## Global Constraints

- Database name exactly `lde_e2e`; host `localhost`, `127.0.0.1` or `[::1]`; scheme `postgres:` or `postgresql:`.
- CI image `postgres:16-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea`, port `5432:5432`, `POSTGRES_DB=lde_e2e`, `POSTGRES_USER=lde_e2e`, `POSTGRES_PASSWORD=ci-only-lde-e2e-db-password`.
- `E2E_DATABASE_URL` has no default; local values come from the shell only.
- Names the journeys create start with `E2E `; cleanup never touches status `e2e`.
- Journeys that use credentials carry `test.use({ trace: process.env.CI ? 'retain-on-failure' : 'off' });`.
- No backend or frontend changes. No new dependencies.

## Review Focus

- `E2E_DATABASE_URL` pointing at `lde_assets` (the owner's dev library) → refused before any server starts, naming the reason.
- The database down, or `lde_e2e` not created → the backend's start-up fails and the run stops with its output, not a journey timeout.
- A leftover `E2E ` process from a failed local run → removed by the next run; fixture-bundle processes (status `e2e`) untouched.
- The signed-out local-save journey with a database present → still saves to the browser only, still passes.
- A save the server refuses (403, 409) → the Modeler shows the local-only badge; the save journey fails on it, not on a later step.

---

### Task 1: The database address

**Files:**

- Create: `packages/e2e/support/database.ts`, `packages/e2e/support/database.test.ts`
- Modify: `packages/e2e/playwright.config.ts` (`DATABASE_URL: databaseUrl(process.env)`), `packages/e2e/support/harness.test.ts`, `packages/e2e/README.md`

**Interfaces:**

- Produces: `databaseUrl(env: NodeJS.ProcessEnv): string` — the trimmed URL; throws otherwise.

- [x] **Step 1: Write the failing tests** (`database.test.ts`, node:test):
  - unset or blank → throws, message matches `/E2E_DATABASE_URL/` and `/README/`;
  - `postgresql://u:p@localhost:5432/lde_e2e` → returned unchanged; also `postgres://u:p@127.0.0.1/lde_e2e` and `[::1]`;
  - `postgresql://u:p@db.example.org/lde_e2e` → throws `/not on this machine/`;
  - `postgresql://u:p@localhost:5432/lde_assets` → throws, matches `/lde_e2e/` and `/development library/`;
  - `http://localhost:5432/lde_e2e` → throws `/postgres/`;
  - the message never contains the password (`p@ss` in the URL, not in the error).
- [x] **Step 2: Run** `npm run test:support -w @linked-data-explorer/e2e`. Expected: the new tests fail (module missing).
- [x] **Step 3: Implement `databaseUrl`.** Parse with `URL`; host check by the same set as `local-url.ts` (export `LOCAL_HOSTS` from there rather than copying); database = `pathname` without the leading slash. Errors name the variable and the rule, and print the URL with its password replaced by `***`.
- [x] **Step 4: Wire the config.** `DATABASE_URL: databaseUrl(process.env)`. In `harness.test.ts`, before importing the config, set `process.env.E2E_DATABASE_URL ??= 'postgresql://lde_e2e:x@localhost:5432/lde_e2e'` and switch to `await import(...)`, so the support checks run without a database; add a test that `BACKEND_ENV.DATABASE_URL` equals `databaseUrl(process.env)`.
- [x] **Step 5: Run** test:support and the e2e typecheck. Expected: all pass.
- [x] **Step 6: README** section "The database (#424)": CI's service; locally `ronl-postgres`, created once:
      `docker exec -it ronl-postgres psql -U postgres -c "CREATE USER lde_e2e WITH PASSWORD '…';"` and `… -c "CREATE DATABASE lde_e2e OWNER lde_e2e;"`; never `lde_assets`; `E2E_DATABASE_URL` added to the run command.

### Task 2: The asset journeys

**Files:**

- Create: `packages/e2e/support/sign-in.ts`, `packages/e2e/journeys/assets-bpmn.spec.ts`, `packages/e2e/journeys/assets-api.spec.ts`
- Modify: `packages/e2e/journeys/sign-in.spec.ts` (use the helper), `packages/e2e/journeys/bpmn-local-save.spec.ts` (comment only)

**Interfaces:**

- Consumes: `keycloakCredentials`, `keycloakUrl`, `e2eToken` (`support/keycloak.ts`).
- Produces: `signIn(page: Page): Promise<void>` — the Medewerker popup sign-in of `sign-in.spec.ts`, ending when "Sign out" is visible.

- [x] **Step 1: `signIn`** moves the popup steps out of `sign-in.spec.ts`; that journey keeps its "View only" assertion after `await signIn(page)`.
- [x] **Step 2: `assets-bpmn.spec.ts`**, one test with `test.step`s, `BACKEND = 'http://localhost:3101'`, name `E2E library ${Date.now()}`:
  1. _clear leftovers_: token by `e2eToken`; `GET /v1/assets/bpmn`; `DELETE` each with `name` starting `E2E ` and `status !== 'e2e'`.
  2. _save_: `signIn(page)`; open the Modeler; wait for the seeded example; Create New Process; double-click its name, type the name, Enter; rename the start event as `bpmn-local-save.spec.ts` does; Save; expect Save disabled; expect no `Saved in this browser` text on that card; `GET /v1/assets/bpmn` lists one entry with that name.
  3. _load_: a new context (`browser.newContext()` with the config's `baseURL`), `signIn`, open the Modeler, click the name; the start event's name is visible.
  4. _delete_: in that page, `page.once('dialog', d => d.accept())`, click the card's `Delete` button; the card disappears; poll `GET /v1/assets/bpmn` until the name is gone (`expect.poll`, the delete is fire-and-forget).
- [x] **Step 3: `assets-api.spec.ts`**: with a token, for `forms` (body: `id`, `name`, `schema: { components: [] }`, `createdAt`, `updatedAt`) and `documents` (`id`, `name`, `schemaVersion: 1`, `zones: {}`, `bindings: []`, `assets: []`, `createdAt`, `updatedAt`): POST → 200; GET lists the id; DELETE → 200; GET no longer lists it. Deletes in `finally`. Ids `e2e-<kind>-${Date.now()}`, names `E2E …`. Also: POST without a token → 401.
- [x] **Step 4: Comment** in `bpmn-local-save.spec.ts`: signed out, the save stays in this browser whether or not the backend has a database.
- [x] **Step 5: Run** test:support (the traces test covers the new journeys), typecheck, format, `npx playwright test --list` (expected 16 tests).
- [x] **Step 6: Owner's run** with `E2E_DATABASE_URL` added to part 2's four values. Expected: 16 passed.

**Deviations (15 December 2026):** the support checks that load the config get their stand-in address from `support/test-env.ts`, imported first, because `operaton.test.ts` loads the config as well as `harness.test.ts`. The Modeler journey waits for the library load (`GET /v1/assets/bpmn`), not a seeded example name: signed in, the list holds the library's processes. Its load step re-selects the process until the Modeler keeps it: a fresh browser selects its first process after seeding even when another was chosen (#428); the app is unchanged. The register's Renovate sentence now says a `docker run` image (Keycloak) is bumped by hand, part 2's deferred minor M5.

### Task 3: CI

**Files:**

- Modify: `.github/workflows/e2e.yml`, `SECURITY-PIPELINE.md`

- [x] **Step 1: The service** `postgres` with the Global Constraints' image, port and env, and `options: --health-cmd "pg_isready -U lde_e2e -d lde_e2e" --health-interval 2s --health-timeout 2s --health-retries 30`.
- [x] **Step 2: Job-level env** `E2E_DATABASE_URL: postgresql://lde_e2e:ci-only-lde-e2e-db-password@localhost:5432/lde_e2e` (the support checks load the config too), with a comment that the value is throwaway.
- [x] **Step 3: `SECURITY-PIPELINE.md`**: the image row (Renovate does see a service image; it is bumped with RBA's compose), three services, the throwaway password.
- [x] **Step 4: Checks**: zizmor 1.29.0 offline, `check-supply-chain`, lint, e2e typecheck and format, test:support.
- [ ] **Step 5:** ask to commit, push, open the PR (Refs #424, part 3 of 3; closes #424 once merged), then the failure demo and the final review, each with the owner's yes.

**Final review (15 December 2026):** nothing Critical. Fixed: (I1) a backend that failed to start showed only an exit code, its reason in a log file CI does not keep; its output is now piped into the run. (I2) a password with characters a URL encodes (`;`, `=`) was printed in a refusal; the URL is now masked through the URL object. (I3) `?host=` let pg connect elsewhere than the checked host; a query string is refused. (I4) the check for a refused save looked for the wrong text; the journey now asserts the save's own response is 200, and that nothing is marked as kept in this browser. (I5) a run that failed before the rename left a "New Process" that a later run could pick up; the cleanup removes those too. Corrected on the way: the fixture bundle's processes have status `wip`, named by their process keys, not status `e2e`; the cleanup never matches them because a key has no space. Deferred minors: the build runs before a refused URL is noticed; the API journey's list check ignores the GET status, and its clean-up assertion can replace the save's failure message; `pg_isready` without `-h` can report ready on the init server.

**Failure demo (15 December 2026):** the deliberate wrong answer failed both API journeys, with the report attached. The same run also failed `bpmn-local-save.spec.ts`, which the demo did not touch: after its create, the Modeler selected another process (#428). With a database, the library load returns processes, so the start-up selection can now land after a create, a click or a reload. The two Modeler journeys share `support/modeler.ts`: `openModeler` waits for the library load, and `keepSelected` chooses the process until its card is the active one. The app is unchanged.
