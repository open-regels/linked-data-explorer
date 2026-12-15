# Runtime configuration for the LDE frontend

This is step 1 of "TTL and LDE as container images on GHCR", for the Linked
Data Explorer's frontend. It applies the design the TTL editor shipped in
ttl-editor #312 and #314:

- `docs/superpowers/specs/2026-12-15-runtime-config-design.md`;
- `docs/superpowers/specs/2026-12-15-runtime-config-descriptor-design.md`.

Both are in ttl-editor. This document covers only what is different here.

The frontend reads its settings when it starts in the browser, from a
`config.js` next to `index.html`, instead of having Vite inline them at build
time. ACC and PROD keep their values and behaviour.

## Today

| Setting                                     | Read in                                                                                                      | Fallback in the code    | Set by                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------- | --------------------------------------------------------------- |
| `VITE_API_BASE_URL`                         | 18 files (services, ChainBuilder, BpmnModeler, RopaEditor, `App.tsx`, `logoResolver.ts`, `exportService.ts`) | varies per file         | `.env.<mode>`; `npm run build:acc` / `build:prod` pick the mode |
| `VITE_KEYCLOAK_URL`                         | `services/auth.ts`                                                                                           | none                    | `.env.<mode>`                                                   |
| `VITE_CPSV_EDITOR_URL`                      | `DsoExplorer.tsx`, the "publish in the editor" deep link                                                     | `http://localhost:3002` | `.env.<mode>`                                                   |
| realm `ronl`, client `linked-data-explorer` | `services/auth.ts`                                                                                           | constants               | the code                                                        |
| `VITE_BUILD_SHA`, `VITE_BUILD_RUN`          | `utils/buildInfo.ts`                                                                                         | empty                   | the deploy workflows                                            |
| `import.meta.env.DEV`                       | `utils/constants.ts`, which picks the preset SPARQL endpoints                                                |                         | Vite                                                            |

Unlike the editor, LDE's deploys do load `.env.acceptance` (`vite build --mode
acceptance`). The workflows set no URLs themselves.

`vite/cspPlugin.ts` writes `dist/staticwebapp.config.json` at build time, with a
Report-Only Content-Security-Policy. Its `connect-src` and `frame-src` admit the
backend and Keycloak origins of the build's mode.

## The design

### Settings: `packages/frontend/runtime-config.json`

```json
{
  "global": "__LDE_CONFIG__",
  "settings": [
    { "key": "backendUrl", "variable": "BACKEND_URL", "type": "url" },
    { "key": "keycloakUrl", "variable": "KEYCLOAK_URL", "type": "url" },
    {
      "key": "keycloakRealm",
      "variable": "KEYCLOAK_REALM",
      "type": "name",
      "default": "ronl"
    },
    {
      "key": "keycloakClientId",
      "variable": "KEYCLOAK_CLIENT_ID",
      "type": "name",
      "default": "linked-data-explorer"
    },
    { "key": "cpsvEditorUrl", "variable": "CPSV_EDITOR_URL", "type": "url" }
  ]
}
```

- **`VITE_API_BASE_URL` becomes `VITE_BACKEND_URL`.** The owner decided this on
  15 December 2026. It is the same name the editor uses, so a compose file sets
  the shared backend once, as `BACKEND_URL`.
  - The rename reaches the three `.env` files, `cspPlugin.ts` and its tests,
    `vite.config.ts`, and `packages/e2e/scripts/build-apps.mjs` with its
    `.d.mts` and test.
  - A developer's own `.env.development.local` (or environment) with the old
    name stops working. It stops loudly: every Vite command checks the `.env`
    files its mode loads, and the shell, and refuses to start or build with a
    message saying `VITE_API_BASE_URL` was renamed to `VITE_BACKEND_URL`
    (`vite/renamedSettings.ts`). A stale `.env.development.local` stops
    `npm run dev`.
- **`cpsvEditorUrl` is required.** Its `localhost:3002` fallback goes, as the
  editor's hostname fallbacks did.
- **Realm and client become settings** with the defaults above. The `name` type
  accepts `ronl` and `linked-data-explorer`. A URL-style client id would be
  refused, loudly, at build or start-up. The ttl-editor #314 review recorded
  that as acceptable for a single-page app.
- **`import.meta.env.DEV` stays.** It says which kind of build this is, not
  which environment it serves. The preset SPARQL endpoints it chooses are step
  2's subject (LDE #335), not this step's.
- **The build ID stays inlined**, as in the editor.

### The shared generator: a byte-identical copy

`packages/frontend/scripts/runtime-config.mjs` is the editor's file, byte for
byte, as of ttl-editor `acc` after #314.

- **TypeScript:** `vite.config.ts` imports it through a declaration file,
  `runtime-config.d.mts`, next to it. That file is LDE's own, because the editor
  is JavaScript and needs none.
- **Tests:** the module's own tests stay in the editor. They exercise it
  through the editor's descriptor and are not app-neutral. Here a small
  `runtime-config.app.test.mjs` checks four things:
  - LDE's descriptor loads;
  - a config rendered from `.env.production`'s values reads back;
  - the plugin is wired with this descriptor;
  - the copy is the shared one (below).
- **Keeping the copies identical** follows the pattern
  `scripts/check-rip-bpmn-copies.mjs` already uses with ronl-business-api.
  - A fingerprint file, `runtime-config.fingerprint.json`, holds the SHA-256 of
    `runtime-config.mjs` with line endings normalised to LF. It is committed
    identically in both repositories.
  - Each repository checks its own copy against it in CI, from its existing
    test step.
  - To change the file you therefore change it, and the fingerprint, in both.
    A copy changed on one side only fails that side's CI.
  - The editor needs a small follow-up pull request to add its fingerprint and
    check. It is listed as the last task of the plan.

### The app side

- **`src/config.ts`** is a TypeScript port of the editor's `src/config.js`:
  - `getConfig()`, `ConfigMissingError` (with `missing` and `absent`), and
    `notConfiguredMessage()`;
  - the global's name and the keys come from `runtime-config.json`;
  - the same two sentences, with "the explorer" in place of "the editor".

  The frontend's tests run in the `node` environment by default, with 71 files
  opting into jsdom. So the global lives on `globalThis.window` where a window
  exists, and `src/test/setup.ts` sets it there to `.env.development`'s values,
  so no existing expectation moves.

- **`src/startApp.tsx`** gives `main.tsx` the editor's start-up gate:
  - when unconfigured, one sentence and no sign-in;
  - otherwise `initAuth` and the app, as `main.tsx` does now.
- **Every reader** of the three URLs calls `getConfig()` when it needs the value,
  never at module load. `auth.ts` creates its Keycloak instance on first use,
  as the editor's `auth.js` now does.

### The CSP stays a build-time file, for Azure

`cspPlugin.ts` keeps writing `dist/staticwebapp.config.json` from the build's
`VITE_BACKEND_URL` and `VITE_KEYCLOAK_URL`.

- **Azure Static Web Apps:** that file is only ever read by SWA, and each SWA
  deploy builds for its own tier, so the policy stays correct.
- **The container image (step 3):** it will not use this file. Its static
  server must send the same policy with the runtime backend and Keycloak
  origins. That belongs to step 3. It is recorded here so it is not lost:
  served as is, the image would report the ACC or PROD origins.

### The deploy gate

Both frontend workflows (`azure-frontend-acc.yml`,
`azure-frontend-production.yml`) get the editor's "Shipped configuration" step
after Build and before Deploy.

- **It runs:**
  `node scripts/runtime-config.mjs --check-dist dist --app runtime-config.json`,
  from `packages/frontend`.
- **It expects:** each tier's own `backendUrl`, `keycloakUrl` and
  `cpsvEditorUrl`.
- **It forbids these hostnames in `dist/assets/`:**
  - `acc.backend.linkeddata.open-regels.nl`
  - `backend.linkeddata.open-regels.nl`
  - `acc.keycloak.open-regels.nl`
  - `keycloak.open-regels.nl`
  - `acc.cpsv-editor.open-regels.nl`
  - `cpsv-editor.open-regels.nl`

  If one of them turns out to be content rather than a setting, the
  implementation stops and reports it. The list is not shortened.

- **The unit-test step** also runs the app test and the fingerprint check.

### Caching

LDE's ACC frontend already serves `index.html` with `Cache-Control: public,
must-revalidate, max-age=30`, the same as the editor's. A new `config.js`
reaches browsers within 30 seconds, and no route rule is needed.

## Not in this step

- **The SPARQL endpoints and LDE #335:** these are step 2.
- **The image, its static server, its runtime CSP, and the placeholder
  `config.js`:** these are step 3.
- **`dso-map-site` and `ropa-site`:** neither reads an environment setting
  beyond the build ID.

## Done when

- **ACC and PROD** deploy with `config.js`, the gate passes, and the frontend
  behaves as before: sign-in, every backend call, and the editor deep link.
- **`dist/assets/`** contains none of the six hostnames.
- **`npm run dev`** works from `.env.development` alone.
- **The frontend unit tests, the E2E run (`packages/e2e`) and the fingerprint
  checks** pass in both repositories.
