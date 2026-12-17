# The TTL editor's journeys in LDE's CI (#460) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** A non-required job `TTL editor journeys` runs the TTL editor's stack journeys against each pull request's own backend.

**Architecture:** One branch, `feat/460-ttl-journeys`. A script starts the built backend with the action's settings (kept equal by a support test); a job in `e2e.yml` uses the action for the services, the script for the backend, and the editor's own Playwright run at a pinned commit.

**Tech Stack:** GitHub Actions, bash, Node 24 `node --test` support checks, Playwright (the editor's own).

**Spec:** `docs/superpowers/specs/2026-12-16-ttl-journeys-in-lde-ci-design.md`

## Global Constraints

- TTL editor pin: `10f8a14` in full (`git rev-parse` of ttl-editor `origin/acc` after #329), path `ttl-editor`, `persist-credentials: false`.
- Backend: port 3001; settings = `backend-env.json` + `PORT`, `CORS_ORIGIN`, `KEYCLOAK_URL=http://localhost:8080`, `OPERATON_BASE_URL=http://localhost:8081/engine-rest`, `OPERATON_USERNAME=`, `OPERATON_PASSWORD=`, `DATABASE_URL=` (no Postgres); log `$RUNNER_TEMP/lde-backend.log`; wait 120 s on `/v1/health/ready` with `WAIT_PID`.
- Journeys: `node e2e/localGuard.check.mjs`, then `npx playwright test --grep-invert @stack-free`, env `CI=true`, `E2E_BACKEND_URL`, `E2E_KEYCLOAK_URL`, `E2E_OPERATON_URL` (Operaton without `/engine-rest`), `LDE_E2E_USERNAME`, `LDE_E2E_PASSWORD` from the action's outputs.
- Job: `contents: read`, no secrets, timeout 30 min, not required. Artifact `ttl-e2e-report`.
- Every commit has a descriptive body and is asked of the owner first. Never `--no-verify`.

## Review Focus

1. The script and the action drift apart (a per-run setting added to one): the support test fails. Task 1.
2. A backend that exits at start-up fails the wait at once with its log. Task 1 (script uses `WAIT_PID` and the log-printing wait); proven by the failure demo's neighbour, not repeated.
3. The editor's run reaches a shared service: its own `localGuard.check.mjs` refuses before any journey. Task 2.
4. The TTL pin moves silently: it is a full SHA in the workflow, recorded in `SECURITY-PIPELINE.md`. Task 2.
5. An LDE change that breaks an editor call fails this job with the editor's report. Task 3, failure demo.

---

### Task 1: the backend starts with the action's settings

**Files:** Create `scripts/start-ci-backend.sh`; Modify `packages/e2e/support/stack-action.test.ts`.

**Interfaces:** Produces `scripts/start-ci-backend.sh` (env `ORIGINS`, `BACKEND_PORT`, `OPERATON_PORT`; runs from the repository root after the backend is built; exit 1 with the log when the backend is not ready).

- [x] **Step 1: Write the failing test:** the setting names the script passes (beyond `backend-env.json`) equal the `-e` names in the action's `Start the backend` step: `PORT`, `CORS_ORIGIN`, `KEYCLOAK_URL`, `OPERATON_BASE_URL`, `OPERATON_USERNAME`, `OPERATON_PASSWORD`, `DATABASE_URL`. And the script reads `backend-env.json` from the action's folder.
- [x] **Step 2: Run** `npm run test:support --workspace=@linked-data-explorer/e2e`. Expected: FAIL (script missing).
- [x] **Step 3: Implement** the script: `set -euo pipefail`, export the settings, `nohup node packages/backend/dist/index.js` from a folder without `.env`, then `WAIT_PID` + `wait-for.sh`; on failure print the log's last 200 lines.
- [x] **Step 4: Run** the support checks and `bash -n`. Expected: PASS.

### Task 2: the job

**Files:** Modify `.github/workflows/e2e.yml`, `SECURITY-PIPELINE.md`, `.github/actions/lde-stack/README.md` (a line on the job).

- [x] **Step 1:** Job `ttl-journeys`, name `TTL editor journeys`: checkouts, the action (`backend: 'false'`), Node from `.nvmrc`, `npm ci`, backend build, `start-ci-backend.sh`, editor `npm ci` and Chromium (its own `npx playwright install --with-deps chromium` script, `e2e:install-browser`), the journeys with the constraints' env, then on failure: the editor's report as `ttl-e2e-report`, the backend's log, the services' logs.
- [x] **Step 2:** `SECURITY-PIPELINE.md`: the job, the TTL pin and how it moves, no secrets, not required. README: consumers' journeys also run here against each pull request.
- [ ] **Step 3: Checks:** zizmor offline, `check-supply-chain`, support tests, lint, Prettier. Tick, stage.

### Task 3: pull request, demo, review

- [ ] **Step 1:** Ask to commit, push, open the pull request; the new job green.
- [ ] **Step 2:** With the owner's yes: failure demo (a deliberately broken response on a call the editor makes, e.g. the deploy options) and its revert; the job fails with `ttl-e2e-report` attached, then passes.
- [ ] **Step 3:** With the owner's yes: final review; fixes test-first.
