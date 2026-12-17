# The stack action takes a consumer's realm — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `.github/actions/lde-stack` takes an optional `realm` input and then imports the consumer's realm with LDE's CI clients (with their three mappers), role and user added; without it, nothing changes.

**Architecture:** A pure `withLdeParts(base, ci, mappers)` in `realm-origins.mjs` merges and refuses; the existing `withOrigins` runs on its result. The CLI grows an optional `--base <path>`; the action's "Start Keycloak" step passes it only when `inputs.realm` is set.

**Tech Stack:** Node 24 (`node --test` with type stripping), GitHub Actions composite action, Keycloak 23.0.

**Spec:** `docs/superpowers/specs/2026-12-17-stack-realm-input-design.md`

## Global Constraints

- Input name `realm`; default `""`; a path relative to `GITHUB_WORKSPACE`.
- Added from `packages/e2e/keycloak/ronl-ci-realm.json` at run time: every client in it (`linked-data-explorer`, `ttl-editor`, `lde-e2e`), every `roles.realm` entry (`lde-author`), every user (`lde-e2e`).
- Mappers file `.github/actions/lde-stack/client-mappers.json`: `{"mappers":[…]}` with exactly `realm_roles` (`oidc-usermodel-realm-role-mapper`, `realm_access.roles`, multivalued), `username` (`oidc-usermodel-attribute-mapper`, `preferred_username`), `full name` (`oidc-full-name-mapper`), copied from ronl-business-api `scripts/keycloak-lde-clients.json`. Each added client gets all three as `protocolMappers`; consumer clients get none.
- Refusals (thrown `Error`, CLI prints `::error::<message>`, exit 1), each message naming the item: base `realm` not `ronl`; a client id, realm role name or username that the CI realm adds already in the base; base file missing or not JSON.
- `withOrigins` runs after the merge, unchanged.
- Without `realm`: the realm written for Keycloak is byte-for-byte what it is today.
- The `lde-e2e` outputs keep reading `ronl-ci-realm.json`.

## Review Focus

1. A consumer realm without `roles` or `users` (a minimal export) → merged without a crash, the CI parts present.
2. The input is passed with spaces or relative segments (`config/keycloak/ronl-realm.json`, `./x.json`) → resolved against `GITHUB_WORKSPACE`, not the action's path.
3. The merge must not mutate its inputs: the action reads the CI realm again for the credential outputs.
4. A consumer client named like an LDE one but in another case (`TTL-Editor`) → Keycloak treats client ids case-sensitively, so not a collision; the test pins that.
5. The default path (no `realm`) still passes the existing realm through unchanged, including its client attributes.

---

### Task 1: The merge and its CLI

**Files:**

- Create: `.github/actions/lde-stack/client-mappers.json`
- Modify: `.github/actions/lde-stack/realm-origins.mjs`, `.github/actions/lde-stack/realm-origins.d.mts`
- Test: `packages/e2e/support/stack-action.test.ts`

**Interfaces:**

- Produces: `withLdeParts(base: object, ci: object, mappers: object[]): object`; CLI `node realm-origins.mjs [--base <path>] <ci-in> <out> <origins>`.

- [x] **Step 1: Write the failing tests** in `stack-action.test.ts`, with a small consumer fixture (realm `ronl`; a public client `consumer-app` with ACC redirect URIs; a confidential client; one realm role; one user; `clientScopes` `[{name:'municipality'}]`; `identityProviders` `[{alias:'digid'}]`):
  - `the merge adds the CI realm's clients, role and user`: client ids of the result = fixture's + `linked-data-explorer`, `ttl-editor`, `lde-e2e`; roles include `lde-author`; users include `lde-e2e`.
  - `each added client carries the three mappers, and only those`: `protocolMappers` names = `['realm_roles','username','full name']`; the fixture's clients have no `protocolMappers` added.
  - `the consumer's realm is otherwise unchanged`: result minus the added entries deep-equals the fixture; inputs not mutated.
  - `a collision is refused by name`: base with client `ttl-editor` → message includes `ttl-editor`; role `lde-author` → includes `lde-author`; user `lde-e2e` → includes `lde-e2e`; client `TTL-Editor` → accepted.
  - `a realm not named ronl is refused`: `{realm:'other'}` → message includes `other`.
  - `a minimal export merges`: `{realm:'ronl'}` → CI parts present.
  - `origins apply to the merged public clients`: `withOrigins(withLdeParts(…), 'http://localhost:5173')` → `consumer-app`, `linked-data-explorer`, `ttl-editor` accept exactly that origin.
  - `the CLI merges with --base and refuses a missing file`: spawn the script with `--base <tmp fixture>` → exit 0 and output with `lde-e2e`; with `--base <missing>` → exit 1, stderr `::error::` naming the path.
  - `without --base the CLI writes today's realm`: output deep-equals `withOrigins(ci, origins)`.
- [x] **Step 2: Run** `npm run test:support --workspace=@linked-data-explorer/e2e`. Expected: the new tests FAIL (`withLdeParts` not exported).
- [x] **Step 3: Create `client-mappers.json`** (Global Constraints) and **implement `withLdeParts`** and the `--base` CLI option in `realm-origins.mjs`; add the declaration to `realm-origins.d.mts`. Update the file's header comment.
- [x] **Step 4: Run** the support tests. Expected: all PASS.

### Task 2: The action input and its documentation

**Files:**

- Modify: `.github/actions/lde-stack/action.yml`, `.github/actions/lde-stack/README.md`
- Test: `packages/e2e/support/stack-action.test.ts`

**Interfaces:**

- Consumes: the CLI from Task 1.

- [x] **Step 1: Write the failing test** `the action passes realm to the script only when set`: the "Start Keycloak" step text sets `REALM: ${{ inputs.realm }}` in `env` and calls the script with `--base "$GITHUB_WORKSPACE/$REALM"` only inside `if [ -n "$REALM" ]`; the `inputs:` block has `realm:` with `default: ""`.
- [x] **Step 2: Run** the support tests. Expected: that test FAILS.
- [x] **Step 3: Add the input and wire the step**: `realm` input with its description; in "Start Keycloak", build the argument list with `--base` when `REALM` is non-empty; the written file name stays `ronl-ci-realm.json`. README: the `realm` row in Inputs, and a short section "A consumer's realm" (what is added, the mappers and why, the refusals, origins on every public client).
- [x] **Step 4: Run** the support tests, `npm run typecheck --workspace=@linked-data-explorer/e2e`, `npm run lint`, `npm run check-format`, `npm run check-supply-chain`, and zizmor on `.github/` as the repository runs it. Expected: all clean.
- [x] **Step 5: Probe the real thing**: run the CLI with `--base` on ronl-business-api's `config/keycloak/ronl-realm.json` into a scratch folder, import it into `quay.io/keycloak/keycloak:23.0@sha256:14e99d6f…` on `127.0.0.1:18090`, take a password grant for `lde-e2e`. Expected: `realm_access.roles` holds `lde-author`, `preferred_username` `lde-e2e`, `name` `E2E Author`. Remove the container. Record the result in the pull request.
- [ ] **Step 6: Commits** (owner approves each): the design and this plan; then the implementation.

## Execution notes

Built 17 December 2026. The probe of Step 5 ran the CLI with `--base` on ronl-business-api's `config/keycloak/ronl-realm.json`: `lde-e2e`'s token held `lde-author`, `preferred_username` `lde-e2e` and `name` `E2E Author`, and `ronl-business-api` accepted `http://localhost:5173` as redirect. No deviations from the steps.
