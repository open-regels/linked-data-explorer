# Frontend runtime configuration: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The LDE frontend reads its backend, Keycloak and editor-link settings
from a `config.js` loaded before the bundle. No tier hostname remains in
`dist/assets/`, and the shared generator is a byte-identical copy of the TTL
editor's, guarded by a fingerprint in both repositories.

**Architecture:**

- `packages/frontend/scripts/runtime-config.mjs` is a byte-identical copy of
  ttl-editor's (acc `42027ab`), driven by `packages/frontend/runtime-config.json`.
- `src/config.ts` is the only reader of `window.__LDE_CONFIG__`.
- `src/startApp.tsx` gates start-up.
- Each deploy workflow checks what it ships.

**Tech Stack:**

- Vite 8 (`vite.config.ts`), React, TypeScript, Vitest (node environment by
  default, jsdom per file).
- Self-contained `*.test.mjs` scripts.
- GitHub Actions: `azure-frontend-acc.yml`, `azure-frontend-production.yml`.

**Spec:** `docs/superpowers/specs/2026-12-15-frontend-runtime-config-design.md`
(applies ttl-editor's `2026-12-15-runtime-config-design.md` and
`2026-12-15-runtime-config-descriptor-design.md`).

## Global Constraints

- **Global:** `__LDE_CONFIG__`.
- **Settings, in order** (key, variable, type, default):
  - `backendUrl`, `BACKEND_URL`, url;
  - `keycloakUrl`, `KEYCLOAK_URL`, url;
  - `keycloakRealm`, `KEYCLOAK_REALM`, name, default `ronl`;
  - `keycloakClientId`, `KEYCLOAK_CLIENT_ID`, name, default
    `linked-data-explorer`;
  - `cpsvEditorUrl`, `CPSV_EDITOR_URL`, url.
- **Prefixes:** the Vite paths read `VITE_` + variable; a container reads the
  variable as is.
- **`VITE_API_BASE_URL` is renamed to `VITE_BACKEND_URL` everywhere.** No alias
  and no fallback to the old name.
- **`packages/frontend/scripts/runtime-config.mjs`** is byte-identical, after LF
  normalisation, to `scripts/runtime-config.mjs` on ttl-editor `acc` (`42027ab`).
  Never edit it here.
- **Stays as is:** the build ID (`VITE_BUILD_SHA`, `VITE_BUILD_RUN`) and
  `import.meta.env.DEV`.
- **No hostname fallbacks in `src/`.** A missing setting is an error that names
  it.
- **Messages:**
  - absent: `The explorer is not configured: config.js was not loaded. Check that it is served next to index.html.`
  - incomplete: `The explorer is not configured: <keys> missing. Set them where the explorer is deployed.`
- **The six forbidden hostnames:** `acc.backend.linkeddata.open-regels.nl`,
  `backend.linkeddata.open-regels.nl`, `acc.keycloak.open-regels.nl`,
  `keycloak.open-regels.nl`, `acc.cpsv-editor.open-regels.nl`,
  `cpsv-editor.open-regels.nl`.
- **Process:**
  - implementers stage, never commit;
  - every commit has a body, and the owner approves each one;
  - no hook bypass;
  - never start or stop dev servers;
  - reports are in English.

## Review Focus

1. **A developer's `.env.development.local` that still sets
   `VITE_API_BASE_URL`.** The dev server must log `[runtime-config]
VITE_BACKEND_URL ...`, and the page must name `backendUrl`. It must never
   silently use a default. Test it in Task 2, through the plugin's dev handler
   with an env that has only the old name.
2. **A module that read the URL at import** (a top-level `const API_BASE = ...`,
   as 16 files do today) must read it per call. Otherwise importing it before
   the start-up check throws. Test it in Task 4: importing every former reader
   with no global must not throw.
3. **Tests that stub `VITE_API_BASE_URL`** (`sparqlService.test.ts`) must move to
   setting the global, not keep stubbing an env nobody reads. A stub left in
   place would pass vacuously. Test it in Task 4: grep for `stubEnv('VITE_` with
   a URL setting must come back empty.
4. **The E2E build** (`packages/e2e/scripts/build-apps.mjs`) must pass
   `VITE_BACKEND_URL`. With the old name it now fails the build instead of
   building with a default. Covered in Task 1, by its own harness test.
5. **A copy of `runtime-config.mjs` edited on one side only** must fail that
   repository's tests. Test it in Task 2 and Task 6: a fingerprint mismatch
   exits 1, naming the file.

---

### Task 1: Rename `VITE_API_BASE_URL` to `VITE_BACKEND_URL`

A pure rename. Behaviour is identical; the readers still use `import.meta.env`
until Task 4.

**Files:**

- `packages/frontend/.env.development`, `.env.acceptance`, `.env.production`;
  `.env.example` too, if present;
- the 18 `src/` readers listed by
  `grep -rln "VITE_API_BASE_URL" packages/frontend/src`, and their tests
  (`sparqlService.test.ts`);
- `packages/frontend/vite.config.ts` and `vite/cspPlugin.ts`, with the comments
  and error messages, and `vite/cspPlugin.test.ts`;
- `packages/frontend/src/vite-env.d.ts`, if it declares the variable;
- `packages/e2e/scripts/build-apps.mjs`, `build-apps.d.mts` and
  `support/harness.test.ts`;
- any `README`/docs line that tells a developer to set `VITE_API_BASE_URL`. Run
  `git grep -n VITE_API_BASE_URL` and change every hit, except dated
  `docs/superpowers/**` records.

**Interfaces:**

- Produces: the variable `VITE_BACKEND_URL` with the same values as before.

- [ ] **Step 1: Rename.** `git grep -n VITE_API_BASE_URL -- ':!docs/superpowers'`
      must come back empty afterwards.
- [ ] **Step 2: Verify.**
  - Run `npm run lint --workspace=packages/frontend`, `npm run typecheck
--workspace=packages/frontend`, `npm test --workspace=packages/frontend`,
    and the e2e package's own unit tests (`npm test --workspace=packages/e2e`,
    or its harness test script). Expected: all pass.
  - Run `npm run build:acc` and `npm run build:prod` in `packages/frontend`, then
    check `dist/staticwebapp.config.json`: its `connect-src` names the same
    backend origin as before for each tier.
- [ ] **Step 3: Stage, then ask the owner to commit.**
  - Subject: `refactor: rename VITE_API_BASE_URL to VITE_BACKEND_URL`.
  - The body says that a developer's `.env.development.local` needs the new
    name.

### Task 2: The shared generator, its descriptor and its wiring

**Files:**

- Create `packages/frontend/scripts/runtime-config.mjs`, a byte copy of
  ttl-editor `acc`'s `scripts/runtime-config.mjs`. Fetch it with
  `gh api repos/open-regels/ttl-editor/contents/scripts/runtime-config.mjs?ref=acc`
  and base64-decode it, or `git show` it from the local clone at
  `C:/Users/gorts01/Development/ttl-editor` (`acc`). Write it with LF endings.
- Create `packages/frontend/scripts/runtime-config.d.mts`, declarations for the
  exports `vite.config.ts` and the tests use.
- Create `packages/frontend/scripts/runtime-config.fingerprint.json`:
  `{ "file": "runtime-config.mjs", "sha256": "<hex of the LF-normalised bytes>" }`.
- Create `packages/frontend/scripts/runtime-config.app.test.mjs`, self-contained
  like ttl-editor's script tests (`check()`, a PASS count, exit 1 on failure).
- Create `packages/frontend/runtime-config.json`, the descriptor from the spec,
  verbatim.
- Modify `packages/frontend/vite.config.ts`: register
  `runtimeConfigPlugin({ descriptor: loadDescriptor(<abs path to runtime-config.json>) })`
  in every command, next to `cspPlugin`.
- Modify `packages/frontend/package.json`: `"test"` becomes
  `node scripts/runtime-config.app.test.mjs && vitest run --coverage`.
- Check ESLint, Prettier and tsconfig. The copied `.mjs` must not be
  reformatted: add it to `.prettierignore` (with a comment saying why) and to
  ESLint's ignores if it fails lint rules the TTL copy does not have.

**Interfaces:**

- Consumes: ttl-editor's module API (`loadDescriptor`, `configFromEnv`,
  `renderConfig`, `readConfigFile`, `checkDist`, `runtimeConfigPlugin`, and the
  `--write` / `--check-dist` CLI with `--app` and `--expect`). Read it before
  writing the `.d.mts`.
- Produces: `/config.js` in dev and in `dist/`, plus
  `<script src="/config.js">` injected into `<head>`.

- [ ] **Step 1: Write the failing app test**, covering:
  - the descriptor loads, and its keys equal the Global Constraints list in
    order;
  - `configFromEnv` with `.env.production`'s three `VITE_` URLs and
    `{prefix:'VITE_'}` renders a `config.js` that reads back with realm `ronl`
    and client `linked-data-explorer`;
  - an env with only `VITE_API_BASE_URL` set gives a refusal naming
    `VITE_BACKEND_URL` (Review Focus 1);
  - the dev handler of `runtimeConfigPlugin` (fake server, as in ttl-editor's
    test) answers 200 and logs `[runtime-config] VITE_BACKEND_URL` for that env;
  - the fingerprint: `sha256(readFileSync(runtime-config.mjs) with \r\n → \n)`
    equals `runtime-config.fingerprint.json`'s, and a tampered copy (the same
    bytes plus `\n// x`) gives a mismatch naming the file (Review Focus 5).
- [ ] **Step 2: Run it.** `node scripts/runtime-config.app.test.mjs` fails on
      the missing module.
- [ ] **Step 3: Copy, declare, wire.**
- [ ] **Step 4: Verify.**
  - Run the app test (PASS), `npm test`, `lint`, `typecheck` and `check-format`
    for the workspace.
  - Run `npm run build:prod`, then `node scripts/runtime-config.mjs --check-dist
dist --app runtime-config.json --expect
backendUrl=https://backend.linkeddata.open-regels.nl --expect
keycloakUrl=https://keycloak.open-regels.nl --expect
cpsvEditorUrl=https://cpsv-editor.open-regels.nl` (no `--forbid` yet). It
    exits 0.
  - The build prints no `can't be bundled` warning.
  - `cmp` the copy against ttl-editor's after LF normalisation: identical.
- [ ] **Step 5: Stage, then ask the owner to commit.**
  - Subject: `feat(frontend): config.js from the shared runtime-config generator`.

### Task 3: `src/config.ts` and the start-up gate

**Files:**

- Create `packages/frontend/src/config.ts` and `src/config.test.ts`.
- Create `packages/frontend/src/startApp.tsx` and `src/startApp.test.tsx` (jsdom).
- Modify `packages/frontend/src/main.tsx`: it keeps the root-element check and
  calls `startApp(rootElement)`.
- Modify `packages/frontend/src/test/setup.ts`: where `globalThis.window`
  exists, set `window.__LDE_CONFIG__` to `.env.development`'s values plus the
  realm and client defaults.
- Modify `src/vite-env.d.ts` or a new `src/global.d.ts`: declare
  `Window.__LDE_CONFIG__`.

**Interfaces:**

- Produces:
  - `getConfig(): LdeConfig`, where `LdeConfig` is
    `{ backendUrl; keycloakUrl; keycloakRealm; keycloakClientId; cpsvEditorUrl }`,
    all strings. It reads the global on every call.
  - `class ConfigMissingError extends Error { missing: string[]; absent: boolean }`.
  - `notConfiguredMessage(e)`, with the two exact texts from the Global
    Constraints.
  - `startApp(root: HTMLElement): void`.
- The key list and the global's name come from importing
  `../runtime-config.json`.

- [ ] **Step 1: Write the failing tests**, a port of ttl-editor's
      `src/config.test.js` and `src/startApp.test.jsx` (with
      `@vitest-environment jsdom` where needed):
  - absent: `missing` holds all five keys, `absent === true`, and the absent
    message;
  - incomplete: `{ ...complete, cpsvEditorUrl: '' }` gives
    `['cpsvEditorUrl']` and the incomplete message;
  - complete: the object is returned;
  - `startApp`: with no global it shows a `role="alert"` with the absent
    message and does not call `initAuth`; with an incomplete global it names the
    keys and does not call `initAuth`; with a complete global it calls
    `initAuth` once and renders `App`;
  - other errors are rethrown;
  - the cleanup deletes the global before restoring it.
- [ ] **Step 2: Run them** (`npx vitest run src/config.test.ts
src/startApp.test.tsx`). They fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** The two files pass, and `npm test`, `lint` and
      `typecheck` pass for the workspace, with the per-file 80% branch floor
      holding.
- [ ] **Step 5: Stage, then ask the owner to commit.**
  - Subject: `feat(frontend): read the settings from config.js and gate start-up on them`.

### Task 4: Every reader goes through `getConfig()`

**Files:**

- The 18 backend readers, `src/services/auth.ts` and
  `src/components/DsoExplorer/DsoExplorer.tsx`, as `grep -rn
"import.meta.env.VITE_\(BACKEND_URL\|KEYCLOAK_URL\|CPSV_EDITOR_URL\)"
packages/frontend/src` lists them after Task 1.
- Their tests.
- A new `src/config.readers.test.ts` for Review Focus 2.

**Interfaces:**

- Consumes `getConfig()` (Task 3).

- [ ] **Step 1: Write the failing test.** `src/config.readers.test.ts` deletes
      the global, then dynamically imports each former reader module. None throws
      at import.
- [ ] **Step 2: Move every reader.**
  - A top-level `const API_BASE = ...` becomes a call at use time:
    `getConfig().backendUrl`, or a `const apiBase = () => getConfig().backendUrl`
    thunk.
  - Every `|| 'http://localhost:…'` fallback goes.
  - In `auth.ts`, `url`, `realm` and `clientId` come from `getConfig()`, and
    the instance is created on first use, never at import, with no stale-instance
    path after a popup sign-in. Port the shape ttl-editor's `src/utils/auth.js`
    got in #312, and update the header comment's realm sentence.
  - `sparqlService.test.ts` sets the global instead of stubbing env. Its "falls
    back to localhost:3001" test becomes "an unset backendUrl is an error"
    (Review Focus 3).
- [ ] **Step 3: Verify.**
  - `grep -rnE "import\.meta\.env\.VITE_(BACKEND|KEYCLOAK|CPSV_EDITOR)_URL|localhost:300[12]" packages/frontend/src`
    finds only test files that set the global, or nothing.
  - `grep -rn "stubEnv('VITE_\(BACKEND\|KEYCLOAK\|CPSV\)" packages/frontend/src`
    is empty.
  - `npm test`, `lint`, `typecheck` and `check-format` for the workspace pass,
    with the floor holding.
  - Run `npm run build:prod`, then `--check-dist` with the three `--expect`
    values and `--forbid` set to the six hostnames. It exits 0. If a forbidden
    hostname is legitimate content, stop and report it with the file and its
    context.
- [ ] **Step 4: Stage, then ask the owner to commit.**
  - Subject: `feat(frontend): take every endpoint from config.js, not the bundle`.

### Task 5: The frontend deploy workflows check what they ship

**Files:**

- `.github/workflows/azure-frontend-acc.yml`
- `.github/workflows/azure-frontend-production.yml`

- [ ] **Step 1: Add the step.** After each "Build frontend for …" step and
      before `Deploy`, add a step named `Shipped configuration`:
  - `working-directory: packages/frontend`;
  - `run: >-` with `node scripts/runtime-config.mjs --check-dist dist --app
runtime-config.json`, then `--expect` for that tier's three URLs, and
    `--forbid` for the six hostnames;
  - literal URLs, no `${{ }}`;
  - a comment in the files' style.

  Also update the Build step's comment: the URLs now reach `config.js`, while
  the build ID stays inlined.

- [ ] **Step 2: Verify.**
  - `npm run check-supply-chain` (or its script) passes, with no `uses:`
    changed.
  - Locally: `build:acc` with the ACC check exits 0; `build:prod` with the PROD
    check exits 0; the ACC check against the PROD build exits 1, naming
    `backendUrl`.
- [ ] **Step 3: Stage, then ask the owner to commit.**
  - Subject: `ci(frontend): check the shipped config.js and the bundle before each deploy`.
- [ ] **Step 4: Hand the E2E run to the owner** (`packages/e2e`, as the
      repository runs it). Wait for green before the pull request.

### Task 6: ttl-editor guards its copy too (separate pull request)

**Repository:** ttl-editor, on a branch from `acc`, in its main checkout.

**Files:**

- Create `scripts/runtime-config.fingerprint.json`, identical to LDE's.
- Modify `scripts/runtime-config.test.mjs`: add the fingerprint check (match
  passes; a tampered copy gives a mismatch naming the file).
- Add one line to the header comment of the design doc, or a README line,
  saying that a change needs both repositories and both fingerprints.

- [ ] **Step 1: Add the file and the check.** Then run
      `node scripts/runtime-config.test.mjs` (PASS) and `npm run check-format`.
- [ ] **Step 2: Stage, then ask the owner to commit, push and open the pull
      request into ttl-editor `acc`.**
  - Subject: `test: guard the shared runtime-config copy with a fingerprint`.
