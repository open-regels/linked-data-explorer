# The TTL editor's journeys in LDE's CI (#460)

Date: 16 December 2026. Status: short design, for approval.

## Intent

The TTL editor's CI runs its DMN journeys against a pinned LDE backend, the
stack action's stable image (ttl-editor#305, #461). That pin is deliberate: a
red TTL pull request points at TTL's change. The price: an LDE change that
breaks the editor (a renamed field, a changed response, a stricter validation)
is caught by neither repository until TTL moves its pin, after the release
that shipped it. This job closes that gap on LDE's side: the editor's stack
journeys run against each LDE pull request's own backend.

## Decision (owner, 16 December 2026): the backend from source, outside the action

The job builds the pull request's backend and starts it in a step of its own,
with the action starting only the services. The action is not changed: its
check that a backend image is GHCR's, pinned by digest, stays without an
exception.

## Approaches considered

- **The pull request's image through the action.** Tests what would ship, but
  needs a way past the image check for a locally built image. Not chosen.
- **The editor's journeys inside LDE's Playwright run.** Would import another
  repository's specs into LDE's config, without the editor's own config and
  guards. Ruled out.

## How

A job `TTL editor journeys` in `e2e.yml`, on the same triggers as `E2E`,
`contents: read`, no secrets:

- **Checkouts:** this repository; the TTL editor at a pinned commit, path
  `ttl-editor`, `persist-credentials: false`. The pin starts at
  `10f8a14` (ttl-editor `acc` after #329) and is moved by hand, like `E2E`'s
  own TTL pin.
- **Services:** the stack action from this checkout (`./.github/actions/lde-stack`),
  `backend: 'false'`, default origins (they include `http://localhost:3000`).
- **The backend:** `npm ci`, build the backend, then
  `scripts/start-ci-backend.sh` starts `packages/backend/dist/index.js` in the
  background with `backend-env.json` and the per-run settings the action gives
  its container (port 3001, `CORS_ORIGIN`, `KEYCLOAK_URL`,
  `OPERATON_BASE_URL`, empty Operaton credentials, empty `DATABASE_URL`), and
  waits with `wait-for.sh` (`WAIT_PID`) on `/v1/health/ready`, its log to a
  file.
- **The journeys:** in `ttl-editor`, `npm ci`, Chromium, then as the editor's
  own deploy jobs run them: `node e2e/localGuard.check.mjs`, then
  `npx playwright test --grep-invert @stack-free` with `CI`,
  `E2E_BACKEND_URL`, `E2E_KEYCLOAK_URL`, `E2E_OPERATON_URL` and the CI realm's
  user from the action's outputs. The editor's dev server on :3000 comes from
  its own Playwright config; its `.env.development` already names these ports.
- **On failure:** the editor's `playwright-report/` and `test-results/` as an
  artifact, `ttl-e2e-report`; the backend's log and the services' logs.

**Kept in line:** a support test fails when `start-ci-backend.sh` and the
action's `Start the backend` set different per-run settings.

**Not a required check** to begin with: it runs another repository's tests.
Whether it becomes required is decided after it has run for a while.

**Records:** `SECURITY-PIPELINE.md` (the job, its TTL pin, no secrets), the
README of `packages/e2e` or the action's README (how the TTL pin moves).

## Done when

A pull request that breaks one of the editor's calls fails this job with the
editor's report attached, shown by a failure demo (a deliberately broken
response) and its revert; the job is green otherwise.
