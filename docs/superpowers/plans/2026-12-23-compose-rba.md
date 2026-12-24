# RBA in the compose stack Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** RBA's backend and frontend run in `deploy/compose/` as the opt-in profile `rba`, in the shared realm `ronl`, and the organisation guide covers the TTL editor, LDE and RBA.

**Architecture:** Two new services (`rba-backend`, `rba-frontend`) behind a third Caddy site `RBA_URL`, switched on with `--profile rba`. With `own` they use the stack's PostgreSQL (database `rba`), Operaton and Keycloak; two idempotent one-shots make a fresh or an existing installation ready (database and role; RBA's client, mappers, attributes and roles in the realm). Without `rba` the stack is unchanged.

**Tech Stack:** Docker Compose (≥ 2.24.4, already required by `compose.https.yaml`), Caddy 2.11.9, Keycloak 23 (`kcadm.sh`), PostgreSQL 16, Operaton 2.1.5, the GHCR images `rba-backend`/`rba-frontend` 2026.12.4.

**Spec:** `docs/superpowers/specs/2026-12-23-compose-rba-design.md`

## Global Constraints

- Branch `feat/compose-rba` in linked-data-explorer, main checkout, no worktree. Implementers stage only; every commit needs the owner's approval.
- One realm `ronl` for all three applications. RBA's realm file in ronl-business-api (`git show origin/acc:config/keycloak/ronl-realm.json`) is the reference for the client `ronl-business-api` and its mappers; never import it.
- RBA client: public, standard flow with PKCE (S256), no direct access grants, no implicit flow; redirect URIs and web origins only from `RBA_URL`.
- Realm roles added: exactly `citizen`, `caseworker`, `admin`. No users, no identity providers, no confidential clients.
- Mappers: `municipality`, `organisation_type`, `assurance_level`, `bsn`, `employee_id`, `mandate`, realm roles, audience `ronl-business-api`, and the name and email claims, with the claim names and token types RBA's realm uses.
- Images by tag and digest: `RBA_BACKEND_IMAGE=ghcr.io/open-regels/rba-backend:2026.12.4@sha256:<digest>`, `RBA_FRONTEND_IMAGE=ghcr.io/open-regels/rba-frontend:2026.12.4@sha256:<digest>`, digests read with `docker buildx imagetools inspect`.
- Every RBA integration stubbed or off (`VALIDSIGN_STUB_MODE=true`, `EDOCS_STUB_MODE=true`, `DOCCLE_STUB_MODE=true`, `MCP_ENABLED=false`); no Redis.
- Without `--profile rba` the rendered config (`docker compose config`) for the default and `own` profiles changes only by the added LDE `CORS_ORIGIN` entry and the inert Caddy site.
- Secrets: `change-me-…` placeholders in `.env.example`; the preflight refuses empty or placeholder values, for RBA's settings only when `rba` is on. `ANTHROPIC_API_KEY`: a server refuses the placeholder; the local trial may run the LLM stub (spec, "Left to the builder"); the guide says which is which.
- Everything the security review already holds stays: `ADMIN_ALLOW` gate, `;` → 400 on Keycloak, the copied Operaton allowlist byte-identical to ronl-business-api, only Caddy publishes a port.
- No tier hostname (`*.open-regels.nl` tiers) in any file under `deploy/` or `docs/organisation-guide.md`; no Dutch prose except quoted UX copy and identifiers.
- Docker Hub images in this stack stay on Docker Hub names (owner decision in #459: only CI moves to `mirror.gcr.io`).

## Review Focus

1. Switching RBA on in an existing `own` installation (volumes from a run without `rba`): the one-shots create database, role, client, mappers, attributes and roles; running them a second time changes nothing and exits 0 — Task 1 and Task 2 test it.
2. `rba` without `own` (Keycloak, Operaton, PostgreSQL elsewhere): no one-shot touches an external server; the stack starts or fails with a message naming what to set — Task 2 tests `docker compose --profile rba config` and a start against a non-existent external host.
3. A caseworker whose `municipality` is not in RBA's `tenants.json`, and one whose is (`flevoland`): what each sees is what the guide says — Task 3 records both.
4. One sign-in across the three origins on `*.localhost` and with `compose.https.yaml`: an RBA session does not lose LDE's or the editor's, and the `3p-cookies` pages stay frameable — Task 3, and the owner's check in Task 4.
5. The `;` and `ADMIN_ALLOW` matrix on Keycloak and Operaton still holds with RBA's client and site added, and RBA's site does not open a path to `/admin` or the master realm — Task 3.

---

### Task 1: The realm: fresh import and idempotent additions

**Files:**

- Modify: `deploy/compose/keycloak/ronl-realm.json`
- Create: `deploy/compose/keycloak/rba-realm.sh` (kcadm script: adds what is missing, changes nothing that is there)
- Test: a scripted check run in Task 1 Step 4 (commands recorded in the task report)

**Interfaces:**

- Produces: realm `ronl` holding client `ronl-business-api`, its mappers, the user-profile attributes, roles `citizen`/`caseworker`/`admin`; `rba-realm.sh` reads `KEYCLOAK_ADMIN`, `KEYCLOAK_ADMIN_PASSWORD`, `RBA_URL` and a Keycloak base URL from its environment and exits 0 when everything is present.

- [ ] **Step 1:** Extract from RBA's realm (`git show origin/acc:config/keycloak/ronl-realm.json` in ronl-business-api) the client `ronl-business-api` with its protocol mappers, the client scopes `municipality` and `mandate` if the client uses them, and the user-profile attributes those mappers read. Drop users, identity providers, confidential clients, secrets and every role other than the three.
- [ ] **Step 2:** Add them to `deploy/compose/keycloak/ronl-realm.json` with redirect URIs `${RBA_URL}/*` and web origin `${RBA_URL}` in the substitution style the file already uses, PKCE S256, `directAccessGrantsEnabled: false`.
- [ ] **Step 3:** Write `rba-realm.sh` (POSIX sh, runs in the stack's Keycloak image with `kcadm.sh`): for each of client, mappers, attributes, roles — create when missing, otherwise leave it.
- [ ] **Step 4:** Verify on throwaway containers (own project name, scratch env outside the repo, `down -v` after):
  - fresh `--import-realm`: `kcadm.sh get clients -r ronl -q clientId=ronl-business-api` returns one client with the mappers; `get roles -r ronl` lists the three;
  - a realm imported from `acc`'s `ronl-realm.json` (without RBA): `rba-realm.sh` adds everything; a second run reports nothing added and exits 0;
  - both realms then give an equal `kcadm.sh get clients/<id>/protocol-mappers/models` listing.
- [ ] **Step 5:** Stage; report.

### Task 2: The services, the site, the settings

**Files:**

- Modify: `deploy/compose/compose.yaml`, `deploy/compose/Caddyfile`, `deploy/compose/.env.example`, `deploy/compose/postgres/init-databases.sh`
- Create: `deploy/compose/postgres/rba-database.sh` (idempotent: role and database `rba` when missing)

**Interfaces:**

- Consumes: Task 1's realm and `rba-realm.sh`.
- Produces: services `rba-backend`, `rba-frontend` (profile `rba`); one-shots `rba-database` and `rba-realm` (run only when `rba` and `own` are both on); `.env` settings `RBA_URL`, `RBA_BACKEND_IMAGE`, `RBA_FRONTEND_IMAGE`, `RBA_DB_PASSWORD`, `ANTHROPIC_API_KEY` and the LLM-stub switch for the local trial.

- [ ] **Step 1:** Caddy: site `{$RBA_URL}` — `/v1/*` to `rba-backend:8080`, everything else to `rba-frontend:8080`; without the profile it answers 502 like the `LOCAL_*` sites. LDE backend `CORS_ORIGIN`: `${LDE_URL},${EDITOR_URL},${RBA_URL}`.
- [ ] **Step 2:** `rba-backend`: settings from RBA's `docs/container-images.md` ("Required" and "Set these too") — `DATABASE_URL` to `rba`, Operaton as LDE's backend uses it, `LDE_API_URL=http://lde-backend:8080/v1`, `KEYCLOAK_URL`/`JWT_ISSUER` on the issuer the browser sees (the existing Keycloak alias), `JWT_AUDIENCE=ronl-business-api`, `CORS_ORIGIN=${RBA_URL}`, `TRUST_PROXY=true`, `PUBLIC_URL=${RBA_URL}`, `DEPLOYMENT_ENV`, integrations per Global Constraints. Health check on the image's own; starts after `lde-backend`, and with `own` after Operaton, PostgreSQL and the one-shots.
- [ ] **Step 3:** `rba-frontend`: `API_URL=${RBA_URL}/v1`, `KEYCLOAK_URL`, `KEYCLOAK_REALM=ronl`, `KEYCLOAK_CLIENT_ID=ronl-business-api`, `LDE_API_URL=${LDE_URL}/v1`.
- [ ] **Step 4:** One-shots: `rba-database` runs `rba-database.sh` against the stack's PostgreSQL, `rba-realm` runs `rba-realm.sh` against the stack's Keycloak; both only with `rba` and `own`, both no-ops on a second run. `init-databases.sh` stays as it is or delegates to the same script (one definition of the `rba` database).
- [ ] **Step 5:** Preflight: with `rba`, refuse empty or `change-me` `RBA_DB_PASSWORD`, and `ANTHROPIC_API_KEY` per the rule decided for the trial vs a server; name the setting.
- [ ] **Step 6:** `.env.example`: the RBA block, commented as opt-in, with digests read now; a note that `ANTHROPIC_API_KEY` is required for a server.
- [ ] **Step 7:** Verify: `docker compose config -q` for default, `own`, `rba`, `own rba`, and each with `compose.https.yaml`; `caddy validate` with the pinned image; `--profile rba` alone with `DATABASE_URL` and Keycloak pointing at `.invalid` hosts fails with a message naming them and touches nothing; `--profile own` renders the same services as `acc` (diff of `docker compose config --services`).
- [ ] **Step 8:** Stage; report.

### Task 3: The run

**Files:** none changed unless the run finds a defect (then the owning task's files, through a fix round).

- [ ] **Step 1:** Fresh volumes, `--profile own --profile rba`, port of choice, scratch env outside the repo: all services healthy; `rba-backend /v1/health` up with database and Operaton; a throwaway caseworker with `municipality=flevoland` and one with an id not in `tenants.json` — record what RBA shows each, signed out and signed in; one sign-in reaches LDE and the editor.
- [ ] **Step 2:** Volumes from a run with `--profile own` only, then `--profile own --profile rba`: the one-shots add database and realm parts; a restart runs them again without change.
- [ ] **Step 3:** The existing gate matrix (`ADMIN_ALLOW` inside and outside, `;` → 400, Operaton public paths 200, credentialed 403 outside) plus RBA's site: no route to `/admin` or the master realm through it.
- [ ] **Step 4:** `down -v`; append the run to the report, including what each caseworker saw (Task 4 writes the guide from it).

### Task 4: The guide and the release step

**Files:**

- Modify: `docs/organisation-guide.md`, `deploy/compose/README.md`, `README.md` (the "Container images" paragraph), `.claude/commands/bump-release.md` (step 8)

**Interfaces:**

- Consumes: Task 2's setting names and profile.

- [ ] **Step 1:** Guide, retitled "Running the Linked Data Explorer, the TTL editor and the RONL Business API in your organisation"; every section extended where RBA differs: the diagram and container table, the images (RBA's attestation repository `open-regels/ronl-business-api`), trying it (with and without `rba`), three origins, the service table, Keycloak (RBA's client, the three roles, a user with `municipality` and `organisation_type`; adding a pilot's roles), settings (RBA's required ones, the stubbed integrations and a pointer to RBA's `docs/container-images.md`), logs, upgrading (switching RBA on later runs the one-shots), before production (the key, `DEPLOYMENT_ENV`).
- [ ] **Step 2:** Guide, new subsection on tenants and processes: what the signed-out landing page shows (our boards, entry points for identity providers the stack lacks), that `municipality` must be a tenant id from RBA's `tenants.json` (`flevoland` is the default), that another organisation asks us for its tenant, and the shortest honest path to a first process RBA lists — written from what Task 3 recorded.
- [ ] **Step 3:** `bump-release.md` step 8: `RBA_BACKEND_IMAGE`/`RBA_FRONTEND_IMAGE` come from ronl-business-api's own promotion, as `TTL_EDITOR_IMAGE` from ttl-editor's.
- [ ] **Step 4:** `npm run check-format`; the hostname scan of `deploy/` and the guide; stage; report.
- [ ] **Step 5:** Hand the owner the browser check (commands, URLs, what to watch: one session across the three origins, the Flevoland landing page).
