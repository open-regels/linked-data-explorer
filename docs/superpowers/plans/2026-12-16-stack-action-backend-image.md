# The stack action starts the backend image (#425, follow-up) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** `backend: 'true'` starts the pinned backend image instead of building from source; the TTL editor moves its pin.

**Architecture:** Two pull requests. LDE on `feat/425-backend-image`: an image-reference check (module + CLI, like `realm-origins.mjs`), `WAIT_CONTAINER` in `wait-for.sh`, the action's backend as a container, records. Then the TTL editor on its own branch: the pin and its stop step.

**Tech Stack:** GitHub composite action (bash), Docker, Node 24 `node --test` support checks (`packages/e2e/support/*.test.ts`).

**Spec:** `docs/superpowers/specs/2026-12-16-stack-action-backend-image-design.md`

## Global Constraints

- Default `backend-image`: `ghcr.io/open-regels/lde-backend:2026.12.6@sha256:adec8c1def0732bbb5474967f9ff451a3c6942da536c85888f6515639aadbcd3`, equal to `LDE_BACKEND_IMAGE` in `deploy/compose/.env.example`.
- Accepted form: `ghcr.io/open-regels/lde-backend:<tag>@sha256:<64 lowercase hex>`, `<tag>` matching `[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}`.
- Container: name `lde-backend`, `--network host`, `HOST=127.0.0.1`, `PORT=<backend-port>`, the settings of `backend-env.json` plus the per-run ones the action sets today. Wait 120 s on `/v1/health/ready`.
- `backend-log` output unchanged: `$RUNNER_TEMP/lde-backend.log`, filled by `docker logs -f lde-backend`.
- No Node 24 requirement for the backend; the source build step is removed.
- Every commit has a descriptive body and is asked of the owner first. Never `--no-verify`.

## Review Focus

1. An image without a digest, with an uppercase or short digest, or from another repository is refused by name before any container starts. Test in Task 1.
2. The action's default and the compose pin cannot drift apart unnoticed. Test in Task 1.
3. A backend container that exits at start-up (a refused setting, a failed migration) fails the wait at once with its log. Test in Task 2; proven in CI by the failure demo.
4. The token issuer and the backend's own reach: Keycloak on `localhost:8080` as seen from the container. Proven by `Stack action (backend)` (sign-in, deploy, evaluate).
5. A consumer's cleanup that only knows the process leaves the container behind. Covered by the README and the TTL editor's pull request (Task 4).

---

### Task 1: the image reference is checked, and the pin kept equal

**Files:** Create `.github/actions/lde-stack/backend-image.mjs`, `.github/actions/lde-stack/backend-image.d.mts`; Modify `packages/e2e/support/stack-action.test.ts`.

**Interfaces:** Produces `checkBackendImage(ref: string): string` (returns `ref`, throws an `Error` naming the value otherwise) and the CLI `node backend-image.mjs <ref>` (exit 1 with `::error::`).

- [x] **Step 1: Write the failing tests:** accepted: the default pin, an `acc` build `…:sha-0123abc@sha256:<64 hex>`. Refused, each naming the value: `…:2026.12.6` (no digest), `…:stable`, `…@sha256:ABC…` (uppercase), a 63-hex digest, `ghcr.io/open-regels/lde-frontend:…@sha256:…`, `docker.io/library/node:24@sha256:…`, an empty string. And: the `default:` of `backend-image` in `action.yml` equals `LDE_BACKEND_IMAGE` in `deploy/compose/.env.example` (read both files as text).
- [x] **Step 2: Run** `npm run test:support --workspace=@linked-data-explorer/e2e`. Expected: FAIL (module missing; `backend-image` not in `action.yml`).
- [x] **Step 3: Implement** the module and CLI; add the input to `action.yml` with the default above (the pin test then passes).
- [x] **Step 4: Run** the support checks. Expected: PASS.

### Task 2: the wait fails at once when its container stops

**Files:** Modify `.github/actions/lde-stack/wait-for.sh`, `packages/e2e/support/wait-for.test.ts`.

- [x] **Step 1: Write the failing test:** with a fake `docker` first on the `PATH` that answers `docker inspect -f '{{.State.Running}}' lde-backend` with `false`, `WAIT_CONTAINER=lde-backend wait-for.sh "The LDE backend" 60 - false` fails within 8 s with "The LDE backend exited before it became ready". With the fake answering `true`, the bound still applies (3 s).
- [x] **Step 2: Run** the support checks. Expected: FAIL (waits the full bound).
- [x] **Step 3: Implement** `WAIT_CONTAINER` beside `WAIT_PID`.
- [x] **Step 4: Run** the support checks. Expected: PASS.

### Task 3: the action starts the container; records

**Files:** Modify `.github/actions/lde-stack/action.yml`, `.github/actions/lde-stack/README.md`, `SECURITY-PIPELINE.md`, `.claude/commands/bump-release.md` (step 8).

- [x] **Step 1: The action.** The input check runs `node backend-image.mjs "$BACKEND_IMAGE"` when `backend` is `true`, and drops the Node 24 check. Remove `Build the backend`. `Start the backend`: build the `-e` list from `backend-env.json` and the per-run values, `docker run -d --name lde-backend --network host … "$BACKEND_IMAGE"`, start `docker logs -f lde-backend > "$RUNNER_TEMP/lde-backend.log" 2>&1 &`, then wait with `WAIT_CONTAINER=lde-backend`; on failure `docker logs --tail 200 lde-backend`. Update the input descriptions.
- [x] **Step 2: Records.** README: `backend-image` (default, the `acc` form, digest required), the container `lde-backend` and the cleanup snippet, no Node needed, the cost. `SECURITY-PIPELINE.md`: the backend image pinned by version and digest, equal to the compose pin, signed with provenance; no build in consumers. Step 8 of `/bump-release`: move the action's default together with `LDE_BACKEND_IMAGE`.
- [ ] **Step 3: Checks.** Support checks; zizmor offline on `.github/`; `npm run check-supply-chain`; `npm run lint`; e2e typecheck and format; Prettier on changed files. Tick, stage.
- [ ] **Step 4: Ask** to commit, push, open the pull request. Both `E2E` and `Stack action (backend)` green. Then, each with the owner's yes: the failure demo (a backend setting that refuses start-up, showing the fast failure and the log) with its revert, and the final review.

**Found by the failure demo (16 December 2026):** the fast failure printed no container log, so the backend's own error showed nowhere (`backend-log` is empty when the outputs step is skipped). Step 1's "on failure `docker logs --tail 200 lde-backend`" was missed; fixed in `wait-for.sh`, which now prints the container's log on an early exit as on a timeout, with a test in `wait-for.test.ts`.

### Task 4: the TTL editor moves its pin

**Files (ttl-editor):** both deploy workflows; `SECURITY-PIPELINE.md` (register row and the stack-journeys section).

- [ ] **Step 1:** After the LDE pull request merges: the pin to its merge commit; `Stop the LDE stack` removes `lde-backend` with the other containers and drops the process kill and check; the register row and text follow.
- [ ] **Step 2:** `npm run check-supply-chain` (the new SHA in `acc`'s history), zizmor, lint, Prettier. Ask to commit, push, open the pull request; both deploy-job runs green.
