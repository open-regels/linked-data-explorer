# TriplyDB read target: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every TriplyDB read in LDE and TTL follows the backend's
`TRIPLYDB_BASE_URL` and `TRIPLYDB_ACCOUNT`. They reach it through a new public
`GET /v1/triplydb/read-target`, so moving a stack to another TriplyDB moves the
reads with the writes.

**Architecture:**

- The backend builds the read target from its settings and fixed dataset names,
  and uses the configured base URL for its own asset and logo lookups.
- LDE's frontend fetches the read target once in `startApp` and derives its
  presets and defaults from it.
- TTL follows in its own pull request.

**Tech Stack:**

- Backend: Express + TypeScript + Jest. Run it with the workspace script:
  `npm test --workspace=packages/backend`. Never run `npx jest` from the repo
  root.
- Frontend: React + TypeScript + Vitest. Default environment `node`, jsdom per
  file, 80% per-file branch floor.
- OpenAPI: `packages/backend/openapi/openapi.yaml`, built by
  `npm run build:openapi`, with contract tests under `src/openapi`.

**Spec:** `docs/superpowers/specs/2026-12-16-triplydb-read-target-design.md`

## Global Constraints

- **Settings:** `TRIPLYDB_BASE_URL` (default
  `https://api.open-regels.triply.cc`, trailing slashes stripped, must pass
  `checkTriplyDbBaseUrl`) and `TRIPLYDB_ACCOUNT` (no default) drive reads and
  publishing. `TRIPLYDB_API_TOKEN` stays publish-only.
- **Datasets:** fixed, in one backend module: `dmnDiscovery` → `DMN-discovery`,
  `ronl` → `RONL`, `facts` → `facts`.
- **Endpoint shape:**
  `<baseUrl>/datasets/<account>/<dataset>/services/<dataset>/sparql`, with the
  account and the dataset URI-encoded.
- **`GET /v1/triplydb/read-target`:**
  - public, needs no token;
  - 200 `{ baseUrl, account, endpoints: { dmnDiscovery, ronl, facts } }` with
    an `API-Version` header;
  - 503 Problem (title `TriplyDB not configured`) when the account is unset or
    the base URL is refused;
  - never includes the token.
- **`publish-target`** keeps its contract.
- **`TRIPLYDB_ENDPOINT`:** optional; unset, it defaults to the read target's
  `dmnDiscovery`.
- **Asset URLs** are recognised by path, not domain:
  - complete: `/datasets/<a>/<d>/assets/<id>/<version>`;
  - incomplete: `/<a>/<d>/assets/<file>`.

  Lookups go only to the configured base URL.

- **Frontend notice when the read target is missing:** `The backend has no
TriplyDB configured, so there are no preset endpoints. You can still add
one.`
- **Allowed literals:** no non-test source names `open-regels.triply.cc` or
  `stevengort`, except:
  - the base URL default and the `TRIPLYDB_ALLOWED_HOSTS` default in
    `config.ts`;
  - `cspPlugin.ts`;
  - docs, `.env.example` and `openapi.yaml` examples;
  - comments that only illustrate a URL shape. Rewrite them to `<base>` form
    where cheap.
- **Process:**
  - implementers stage, never commit;
  - the owner approves each commit, and each has a body;
  - no hook bypass;
  - never start or stop dev servers;
  - reports are in English.

## Review Focus

1. **The token must never leak** through read-target, its logs or the 503
   detail. Test it in Task 1: with a token set, the response body and the
   Problem contain no part of it.
2. **An account or dataset with URL-special characters** must be encoded, not
   produce a different path. Test it in Task 1: account `a b/c` gives
   `a%20b%2Fc` in every endpoint.
3. **A read target that is down, 503, invalid JSON or missing a field** must
   leave the explorer usable: no crash, the notice shown, and the presets
   without TriplyDB. Test it in Task 3 for each case.
4. **Path-based asset recognition** must never make the backend fetch a
   host it was not configured for. Test it in Task 2: an incomplete-shape URL
   on `https://evil.example/...` leads to a lookup on the configured base URL
   only, and that lookup is asserted.
5. **Existing endpoints a user saved or selected** must not be rewritten. Only
   defaults change. Test it in Task 3: a user-added endpoint survives "reset
   defaults" exactly as today's behaviour does, and the selection on load is
   `dmnDiscovery`.

---

### Task 1: The backend's read target

**Files:**

- `packages/backend/src/utils/config.ts`:
  - move `baseUrl` and `account` from `triplydb.publish` to `triplydb`, and
    update every user;
  - `triplydb.endpoint` defaults to the derived `dmnDiscovery` endpoint when
    `TRIPLYDB_ENDPOINT` is unset and the account is set;
  - `validateConfig` keeps requiring `triplydb.endpoint`. With the default
    that means "set `TRIPLYDB_ENDPOINT` or `TRIPLYDB_ACCOUNT`": say so in the
    error.
- `packages/backend/src/services/triplydb.service.ts`:
  - `TRIPLYDB_DATASETS` (the constants);
  - `sparqlEndpoint(baseUrl, account, dataset)`;
  - `readTarget(): ReadTarget | null`;
  - `readConfigProblem(): string | null`, mirroring `publishConfigProblem`.
- `packages/backend/src/routes/triplydb.routes.ts`:
  - `GET /read-target`;
  - a `requireReadTarget` guard like `requirePublishTarget`.
- `packages/backend/src/index.ts`: log `readConfigProblem()` at start-up, next
  to the publish problem.
- `packages/backend/openapi/openapi.yaml`: the new path and its schema, tag
  `Discovery`.
- Tests:
  - `triplydb.service.test.ts` and `triplydb.routes.test.ts`;
  - a config test for the default endpoint, if a config test exists. Otherwise
    cover it through the service.
- `packages/backend/.env.example`: `TRIPLYDB_BASE_URL` and `TRIPLYDB_ACCOUNT`
  now say "reads and publishing". `TRIPLYDB_ENDPOINT` is optional, and the
  file says its default.

**Interfaces:**

- Produces `interface ReadTarget { baseUrl: string; account: string; endpoints: { dmnDiscovery: string; ronl: string; facts: string } }`.
- Produces `readTarget()`, `sparqlEndpoint()` and `TRIPLYDB_DATASETS`.
- The route answers exactly as the Global Constraints say.

- [ ] **Step 1: Write the failing tests.**
  - **Service:** `readTarget()` gives the exact JSON from the spec for the
    default base and account `stevengort`. Base `https://triply.example.org/`
    and account `org` give
    `https://triply.example.org/datasets/org/RONL/services/RONL/sparql` (one
    slash). It is null without an account, and null for an `http:` base or one
    outside the allowed hosts.
  - **Encoding (Review Focus 2):** account `a b/c` gives `a%20b%2Fc` in every
    endpoint.
  - **Route:** 200 with that body and an `API-Version` header; 503 Problem
    without an account. With `TRIPLYDB_API_TOKEN=tok-SECRET` set, neither
    body contains `tok-SECRET` (Review Focus 1).
  - **Default endpoint:** `TRIPLYDB_ENDPOINT` unset plus an account gives
    `config.triplydb.endpoint` equal to `readTarget().endpoints.dmnDiscovery`.
    Use the module-reload pattern the existing config tests use.
  - **Contract:** the OpenAPI contract test covers the new path.
- [ ] **Step 2: Run them.** They fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** Run `npm test --workspace=packages/backend` (counts),
      `npm run test:contract --workspace=packages/backend`, and `lint`,
      `typecheck` and `check-format` for the workspace. All pass.
- [ ] **Step 5: Stage, then ask the owner to commit.**
  - Subject: `feat(backend): GET /v1/triplydb/read-target from the TriplyDB settings`.

### Task 2: The backend reads from the configured instance

**Files:**

- `packages/backend/src/routes/triplydb.routes.ts`:
  - the assets route lists on `config.triplydb.baseUrl`;
  - its fallback asset URL is built from the same base, using the
    `/<account>/<dataset>/assets/<id>` shape on the API host, which TriplyDB
    redirects.

  Check the redirect with one `curl -I`: a GET with no credentials to
  `https://api.open-regels.triply.cc/stevengort/facts/assets/<some id>` (any
  id). If the API host does not serve that shape, keep the UI-host form,
  derived by dropping a leading `api.` from the configured host, and say so
  in the report.

- `packages/backend/src/services/sparql.service.ts` (`resolveLogoUrl`) and
  `packages/backend/src/services/vendor.service.ts` (`resolveVendorLogo`): the
  assets URL comes from the configured base URL, never from the endpoint's
  host or a literal.
- A shared helper, e.g. `packages/backend/src/utils/triplydbAssets.ts`:
  - `classifyAssetUrl(url): 'complete' | 'incomplete' | 'other'`, by path;
  - `assetsListUrl(account, dataset)`, on the configured base.

  Both services use it.

- The tests of all of these.
- `openapi.yaml`: the assets route description stops naming the host.

**Interfaces:**

- Consumes `config.triplydb.baseUrl` (Task 1).
- Produces `classifyAssetUrl` and `assetsListUrl`.

- [ ] **Step 1: Write the failing tests.**
  - **Base URL:** with base `https://triply.example.org`, the assets route
    fetches `https://triply.example.org/datasets/org/facts/assets`. Assert the
    mocked fetch URL.
  - **Logo lookups:** the two logo resolvers query the same base.
  - **Classification:** both shapes classify correctly on a non-`triply.cc`
    host, and `https://cdn.example/logo.png` is `other`.
  - **Review Focus 4:** an incomplete-shape URL on `https://evil.example/...`
    makes the resolver query only `https://triply.example.org/...`.
- [ ] **Step 2: Run them.** They fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** The workspace tests and the contract tests pass, and
      `lint`, `typecheck` and `check-format` are clean. `git grep -n
"open-regels.triply.cc\|stevengort" packages/backend/src` finds only the two
      defaults in `config.ts`, tests, and comments rewritten to `<base>` form.
- [ ] **Step 5: Stage, then ask the owner to commit.**
  - Subject: `feat(backend): look up TriplyDB assets on the configured instance`.

### Task 3: LDE's frontend reads its defaults from the read target

**Files:**

- Create `packages/frontend/src/readTarget.ts` and its test:
  - `loadReadTarget(): Promise<void>`: GET `${backendUrl}/v1/triplydb/read-target`.
    It stores the parsed target, or null on any failure: network, non-200,
    invalid JSON, or a missing or non-string field. It never throws.
  - `getReadTarget(): ReadTarget | null`.
- Modify `packages/frontend/src/startApp.tsx` and its test: after the
  configuration check, `await loadReadTarget()`, then `initAuth` and the
  render. The config gate is unchanged.
- Modify `packages/frontend/src/utils/constants.ts`:
  - `presetEndpoints(isDev, target)` returns Local Jena (dev only) plus
    DMN Discovery and RONL from `target.endpoints` when there is a target;
  - `defaultSelectedEndpoint(target)` returns `target?.endpoints.dmnDiscovery
?? ''`;
  - remove the URL constants.
- Modify `packages/frontend/src/App.tsx`: initial state and "reset defaults"
  use these with `getReadTarget()`. When the target is null, the endpoint
  picker shows the notice from the Global Constraints.
- Modify `packages/frontend/src/services/defaultTestCases.ts`: the default
  endpoint parameter becomes `getReadTarget()?.endpoints.facts`. When it is
  absent, the example test cases are not seeded (log once).
- Modify `packages/frontend/src/components/RopaEditor/RopaRecordEditor.tsx`:
  the services list queries `getReadTarget()?.endpoints.ronl`. When it is
  absent, the list shows the notice and makes no request.
- Modify `packages/frontend/src/utils/logoResolver.ts`: recognise asset URLs
  by path, with the same two shapes as the backend.
- Modify `packages/frontend/src/test/setup.ts`, or the shared test helper:
  give tests a read target with the default base and account `stevengort`,
  where a window exists. Node-environment tests set it as the config readers
  do.
- The tests of all of these.

**Interfaces:**

- Consumes the route from Task 1.
- Produces `ReadTarget` (the same shape as the backend's), `loadReadTarget`
  and `getReadTarget`.

- [ ] **Step 1: Write the failing tests.**
  - **`readTarget.test.ts`:** a 200 with a good body is stored. Each of these
    gives null and does not throw: network error, 503, invalid JSON, a missing
    `endpoints.ronl`, and `account: 42`.
  - **`startApp`:** `loadReadTarget` runs after the config check and before
    `initAuth`. An unconfigured start does not call it.
  - **Review Focus 3:** with a null target, App renders, the notice is shown,
    and the presets are Local Jena only in dev and none in a production
    build.
  - **Review Focus 5:** "reset defaults" restores the target's presets, and a
    user-added endpoint behaves as today. The selection on load is
    `dmnDiscovery`.
  - **Test cases:** they seed with `facts` and are skipped with no target.
  - **ROPA:** it queries `ronl`. With no target it shows the notice and makes
    no request.
  - **`logoResolver`:** recognises both shapes on a non-`triply.cc` host.
- [ ] **Step 2: Run them.** They fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.**
  - `npm test --workspace=packages/frontend` passes with the floor.
  - `lint`, `typecheck` and `check-format` are clean.
  - `git grep -nE "open-regels\.triply\.cc|stevengort" packages/frontend/src`
    finds only tests, the changelog prose, and `<base>`-style comments.
  - The `config.readers.test.ts` cross-check still passes. `readTarget.ts`
    calls `getConfig()`, so add it to READERS.
- [ ] **Step 5: Stage, then ask the owner to commit.**
  - Subject: `feat(frontend): take the TriplyDB endpoints from the backend's read target`.
- [ ] **Step 6: Hand the E2E run to the owner.** The E2E backend sets only
      `TRIPLYDB_ENDPOINT=https://triplydb.invalid/sparql` and no account, so the
      explorer starts with the notice. If a journey depends on the presets, report
      it rather than changing the stack. Wait for green before the pull request.

### Task 4: TTL reads RONL from the read target (separate pull request, after LDE is live on ACC)

**Repository:** ttl-editor, on a branch from `acc`, in its main checkout.

**Files:**

- `src/utils/triplydbHelper.js`: `fetchReadTarget()` next to
  `fetchPublishTarget()`, with the same failure handling (null on any
  failure).
- `src/hooks/useEditorState.js`: the RONL concepts come from
  `readTarget.endpoints.ronl`. When it is null, the concepts picker shows
  "The backend has no TriplyDB configured, so RONL concepts cannot be
  loaded." and makes no request.
- Their tests.

- [ ] **Step 1: Write the failing tests:**
  - the concepts load from the target's `ronl`;
  - no request and the message with a null target;
  - `fetchReadTarget` gives null on each failure.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Verify.** `npm run test:ci`, `lint` and `check-format` pass,
      and the phase-scripts rule still holds. `git grep -n
"open-regels.triply.cc\|stevengort" src` finds only tests and the changelog.
- [ ] **Step 4: Stage, then ask the owner to commit, push and open the pull
      request into ttl-editor `acc`.**
  - Subject: `feat: read RONL concepts from the backend's TriplyDB read target`.
