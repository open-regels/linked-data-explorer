# Container images for LDE and the TTL editor (step 3)

Date: 16 December 2026. Step 3 of the proposal "TTL and LDE as container images on GHCR"
(https://claude.ai/artifact/BWFBr1ngGvoxhU3Wi2zwsK). Steps 1 (runtime `config.js`) and 2
(the TriplyDB read target, #335) are in production as of v2026.12.5 (LDE) and
v2026.12.2 (ttl-editor).

This document covers both repositories. The two LDE images are built here. The
`ttl-editor` image and the static server the frontends share are built in ttl-editor,
which owns that server.

## Intent

An organisation should be able to run the Linked Data Explorer and the TTL editor
itself. It pulls three public images from GHCR, pins them by version and digest, and
points them at its own PostgreSQL, Keycloak, Operaton and TriplyDB, or at ours.

This step publishes the images and proves that each one starts and serves. The compose
file and the organisation guide are step 4. Our own tiers keep deploying to Azure exactly
as today; nothing deploys from the images yet.

## Goals

- **Three images** under `ghcr.io/open-regels`: `lde-backend` and `lde-frontend` from
  this repository, and `ttl-editor` from ttl-editor. They are public and can be pulled
  without credentials.
- **Published on every push to `acc` and `main`:**
  - **Tags:** `sha-<commit>`, plus the tier tag, `acc` or `stable`. On `main` also the
    release version from the root `package.json`, such as `2026.12.5`.
  - **OCI labels:** the version is also the `org.opencontainers.image.version` label,
    together with the source, revision and licence.
- **Supply chain:** each pushed image carries a BuildKit SBOM, stored with the image,
  and signed build provenance (`actions/attest-build-provenance`), as `cprmv` does.
- **Checked before and after the push:**
  - **On every pull request:** each image is built and smoke-tested, without being
    pushed.
  - **After the push:** each image is pulled back by digest and smoke-tested before the
    job succeeds.
- **No tier settings in any image:** no secret and no tier hostname.
  - **Which hostnames:** the six on the `--forbid` lists of the Azure deploys, plus
    Operaton's for TTL.
  - **Where CI checks:** the frontend bundles, and the files the backend serves.
  - **Not a tier setting:** the backend's default TriplyDB, `https://api.open-regels.triply.cc`,
    used for `TRIPLYDB_BASE_URL` and `TRIPLYDB_ALLOWED_HOSTS`. Using our TriplyDB is one of
    the per-service choices the proposal offers. An organisation configures its own
    instance with the settings, and the guide (step 4) says so.

## Non-goals

- **Deploying from the images:** ACC, PROD and the pull-request previews stay on Azure.
  Moving them is a later proposal.
- **The compose file, Caddy and the organisation guide:** step 4.
- **Images for `ropa-site` and `dso-map-site`.**
- **`linux/arm64`:** decided 16 December 2026. Only `linux/amd64` for now, as `cprmv`.
  ARM is added when an organisation asks for it.
- **A live TriplyDB check in the Azure deploy gate.** It is still open (see the project
  notes), but it concerns the Azure deploys, not the images.
- **Making the new image job a required check on `acc`:** the owner decides that after
  the job has run for a while.

## Anti-goals

This would be a failure even if everything technically works:

- **A frontend image that starts with a missing or unsafe setting and serves a half-
  configured app.** It must refuse to start, naming the setting, as the Azure build
  refuses to build.
- **Logic duplicated between the two repositories that can drift.** The static server is
  shared byte for byte under a fingerprint, like `runtime-config.mjs` and
  `check-lockfile-complete.mjs`; #447 records what happens otherwise.
- **The Azure deploys changing behaviour.** The image work must not alter what ACC or
  PROD build or serve.

## Constraints

- **The supply-chain posture applies to the new workflows as to every other:**
  - actions pinned by digest and recorded in `SECURITY-PIPELINE.md`;
  - zizmor;
  - the 14-day cooldown;
  - `lockfile-review` for any new dependency, with an entry in `dependency-register.json`;
  - write permissions only in the job that pushes.
- **Base image:** `node:24-slim`, pinned by digest, Node 24.23.0 to match `.nvmrc`.
  - Debian, not Alpine, because `libxmljs2`'s prebuilt binding is for glibc.
  - The frontends use the same base, so there is one base to keep current.
- **Non-root:** every image runs as a non-root user.
- **Tier hostnames:** none of the six (backend, Keycloak and CPSV Editor, for ACC and
  PROD) may appear in a built image. Nor may Operaton's, in the TTL image. The same
  `--forbid` lists the Azure deploys use apply.

## Approaches considered

How the two frontend images write `config.js` and serve the app:

- **A. A Node image (chosen, owner, 16 December 2026).**
  - At start-up, `runtime-config.mjs` writes and validates `config.js` from the
    environment, exactly as the Azure builds and the dev server do.
  - A small static server in the same process then serves `dist`.
  - The cost: a larger image (about 200 MB), and a small server we own and test.
- **B. Caddy or nginx with a shell entrypoint** that writes `config.js`.
  - Smaller, about 50 MB.
  - Rejected: the writer would be duplicated in shell, without `runtime-config.mjs`'s
    validation and escaping. That is the duplication the shared, fingerprinted script was
    built to avoid.

For the backend there was one sensible way: the same parts the ACC workflow already
assembles into its deploy package, in an image.

## Design

### The shared static server (owned by ttl-editor)

**Where it lives:** `scripts/serve.mjs` in ttl-editor, with its test. The byte copy is
`packages/frontend/scripts/serve.mjs` here.
- **Fingerprint:** `serve.fingerprint.json` in both repositories, checked by the tests in
  each, as for `runtime-config.mjs`.
- **Dependencies:** it uses Node's standard library only, so no new dependency enters
  either lockfile.

**At start-up it:**
1. Writes `config.js` into the served directory, using `runtime-config.mjs` with the
   app's `runtime-config.json`.
   - If a setting is missing or unsafe, it prints the problems and exits non-zero before
     it listens, so the container stops and says why.
   - The environment variables are the descriptor's own names, with no `VITE_` prefix:
     `BACKEND_URL`, `KEYCLOAK_URL`, and so on.
2. Listens on port 8080. That needs no root, and 8080 is the port the smoke test and the
   compose example will use.

**Serving rules:**
- **Files:** a file that exists under the served directory is served with its content
  type. Path traversal outside that directory is refused.
- **SPA fallback:** an unknown path without a file extension answers `index.html`. An
  unknown path with an extension answers 404, so a missing asset is not masked as HTML.
- **`auth-callback.html` and `silent-check-sso.html`** stay at the root, as files.
- **Caching:**
  - `config.js` and `index.html`: `Cache-Control: no-store`, so a changed setting or a
    new release is picked up on reload;
  - the hashed files under `assets/`: long-lived and immutable.
- **Headers:** the app can declare response headers, built at start-up from its settings.
  - **LDE** sends the Content-Security-Policy it sends on Azure today: report-only, with
    `connect-src` and `report-uri` built from `backendUrl` and `keycloakUrl`. The policy
    builder in `packages/frontend/vite/cspPlugin.ts` is reused, not rewritten, so the two
    cannot differ.
    - **A constraint:** `cspPlugin.ts` is TypeScript, with a type-only import from `vite`.
      Either ship it and load it through Node 24's type stripping, or move
      `buildCspConfig` into a plain module that both the plugin and the image use.
    - The builder chooses; the final stage must contain whatever the server loads.
  - **TTL** sends none, as on Azure today.
  - How an app declares its headers to the shared server is left to the builder. The
    constraint: the server file stays free of anything specific to either app.

**Known limit:** LDE's policy lists the open-regels TriplyDB hosts in `img-src`. An
organisation on another TriplyDB gets report-only violations for logos from its own
instance. Nothing is blocked, because the policy is report-only. Taking `img-src` from
the read target is a follow-up, and it becomes necessary before the policy is ever
enforced.

### Building the frontend images

**Build stage:** `npm ci` and `vite build`, inside the Dockerfile (multi-stage), from the
lockfile, with `--ignore-scripts` where the build allows it.
- **The committed `.env.acceptance` and `.env.production`** are excluded by
  `.dockerignore`, so a tier URL cannot reach the build at all. The placeholders then do
  not depend on `process.env` winning over a loaded file.
- **The build ID:** `VITE_BUILD_SHA` and `VITE_BUILD_RUN` are passed in as build
  arguments, as the Azure builds inline them. The app then shows the commit it was built
  from, rather than "local build".
- **Placeholder settings:** the build cannot run without settings, because
  `runtime-config.mjs` fails a build without them. It therefore runs with placeholder
  values on the reserved `.invalid` domain, such as `https://backend.invalid`.
  - The `dist/config.js` this produces is a placeholder, overwritten at start-up.
  - Every tier hostname stays out of the bundle by construction.
- **After the build:** the stage runs `runtime-config.mjs --check-dist`. It expects the
  placeholders and forbids the tier hostnames. A hostname creeping into `src/` fails the
  image build, as it fails the Azure deploy.
- **Azure-only output:** LDE's build also writes `dist/staticwebapp.config.json`. The
  image does not ship it: it is not served, and it carries a placeholder policy.

**Final stage:**
- `node:24-slim`, a non-root user;
- `dist`, `serve.mjs`, `runtime-config.mjs` and `runtime-config.json`;
- nothing from `node_modules`.

### The backend image

**Build stage:** `npm ci`, `npm run build` and the production install, for the backend
workspace.

**Final stage:** `node:24-slim`, a non-root user, and the same parts the ACC workflow puts
in its deploy package:
- `dist`, `package.json`, `shapes`, `config`, `openapi`, and the production
  `node_modules`;
- `build-info.json`, with the commit SHA and run, passed in as build arguments, so
  `/v1/health` reports the built commit as it does on Azure.
- **Not shipped:** the E2E fixtures. They exist to keep our ACC's Operaton in step, and
  stay out of the image.
- **Defaults set in the image:** `NODE_ENV=production`, `PORT=8080` and `HOST=0.0.0.0`.
  - **Why the port and host:** the backend defaults to port 3001 and `localhost`, and a
    container cannot be reached there.
  - **Why `NODE_ENV=production`:** it makes the safe behaviour the default. Operaton
    credentials and `KEYCLOAK_URL` are required at start-up, and the `lde-e2e` test client
    is not trusted.
  - **Another tier label:** an organisation that wants one sets `DEPLOYMENT_ENV`.
- **Start command:** `node dist/index.js`. Migrations run at start-up as they do today: a
  failed migration ends the process with a reason.
- **Install:** the build stage's `npm ci` runs install scripts. `libxmljs2` fetches its
  prebuilt binding through its install script, so `--ignore-scripts` is not used for the
  backend, and the build needs network access.

**The OpenAPI documents' `servers` are set when they are served.** Decided by the owner,
16 December 2026. It replaces an earlier choice of relative servers: the API Design Rules
lint (`nlgov:servers-use-https`) rejects a server that does not start with `https://`.
- **Today:** `openapi.json` and `openapi.v2.json`, and their YAML sources, list the
  acceptance and production backends by hostname, and `/v1/openapi` serves them as they
  are.
- **Stored:** each document lists one server,
  `https://backend.example.invalid/v1` (or `/v2`). It passes the lint and names no host
  of ours.
- **Served:** `/v1/openapi` and `/v2/openapi.json` replace that server with the base
  URL of the instance, plus the major version.
  - **The base URL** comes from a new, optional `PUBLIC_URL` setting.
  - **When it is unset,** it is the request's own origin: the scheme from
    `X-Forwarded-Proto` when present, otherwise the request's, and the `Host` header.
    ACC and PROD then serve their own host as today, with no new App Service setting.
  - **A Host header** that is not a plain host and port is not echoed; the stored
    placeholder is served instead.
- **Tests:** the document tests that assert the two absolute servers are updated to the
  placeholder; new route tests cover `PUBLIC_URL`, the request origin and the refused
  Host.
- **The effect:** this removes the last tier hostname from what the backend image ships,
  so the hostname check can cover the backend image too.

### CI: `images.yml` in each repository

A new workflow, separate from the Azure workflows, modelled on `cprmv`'s `ci.yml`.

- **On a pull request:** build each image locally (`load`, no push) and run its smoke
  test. No write permissions.
- **On a push to `acc` and `main`:**
  - **Build and push,** with `sbom: true`, the tags and the OCI labels.
  - **Pull back** each image by the pushed digest and run the same smoke test.
  - **Attest** build provenance for the digest.
  - `packages: write`, `id-token: write` and `attestations: write` exist only in this
    job.
- **Paths:** the workflow runs on every push to `acc` and `main`, so each tier tag always
  names the current commit. A paths filter would leave `acc` pointing at an older image.

**Smoke tests**, a script per repository, run against both the local build and the pulled
digest:

- **Frontend images:**
  1. Start with a full set of `.invalid` settings, then check that:
     - `/config.js` contains those values;
     - `/` and an unknown path like `/some/route` answer `index.html`;
     - an unknown `/assets/x.js` answers 404;
     - in LDE, the CSP header names the configured backend.
  2. Start once more without `BACKEND_URL`. The container must exit non-zero, naming the
     setting.
- **Backend image:**
  - Start against a throwaway PostgreSQL in the job, with the minimum other settings.
  - `/v1/health/ready` must answer 200, and `/v1/health` must report the built commit
    SHA and the release version.
  - **The native module must work:** a minimal DMN posted to `/v1/dmns/validate` must not
    come back with `BASE-ERR`.
    - The Azure deploys added this check after the `libxmljs2` binary mismatch recorded in
      `SECURITY-PIPELINE.md` §3.
    - An image built for the wrong Node ABI fails the same way, and the health check
      alone does not show it.
  - External services such as Keycloak, Operaton and TriplyDB may report `down`. The
    smoke test checks that the image starts and serves, not that a stack works; that is
    step 4.

**The release version** for the tag and label comes from the root `package.json`. That
is the version `/bump-release` writes, and the one the changelog uses.
- **A version tag is never moved.** On `main`, the version tag is pushed only if it does
  not exist yet.
  - A later push to `main` without a version bump moves `stable` and adds its `sha-` tag.
  - `:<version>` keeps the digest it was first published with, so "pinned by version"
    means what it says.
- **On `acc`:** the version label reads `<version>-acc.<short sha>`, because an `acc`
  image contains commits made after the last release. `acc` images get no version tag.

**An organisation admin must make the packages public, once.** A package first pushed with
`GITHUB_TOKEN` is private.
- **When:** after the first push to `acc`.
- **What:** the owner sets each of the three packages to public in the organisation's
  package settings, and links it to its repository if GitHub has not.
- **Until then,** the anonymous pull in "Done when" cannot be checked.

### Documentation in this step

- **A short section in each README:**
  - the image names and tags;
  - how to verify provenance (`gh attestation verify`);
  - the settings each image reads.
- **`SECURITY-PIPELINE.md`** in both repositories records the new actions and the base
  image digest.
- **The full organisation guide** is step 4.

## Order of work

1. **ttl-editor:** `serve.mjs` with its tests and fingerprint, the `ttl-editor` image,
   `images.yml`, the smoke test and the README section. One pull request.
2. **linked-data-explorer:**
   - the byte copy of `serve.mjs` with its fingerprint;
   - the `lde-frontend` and `lde-backend` images;
   - `images.yml`, the smoke tests and the README section.

   One pull request, after (1) is merged, so the copy is taken from TTL's `acc`.

## Done when

- **All three images pass their smoke test,** both as local builds on a pull request and
  by digest after the push.
- **Provenance:** `gh attestation verify` succeeds for each pushed digest.
- **Pulling a released image:** after the next release of each app, the image can be
  pulled anonymously as `<image>:<version>@sha256:<digest>`.
- **Azure is untouched:** ACC and PROD build, deploy and behave exactly as before.

## Left to the builder

- How the shared server receives app-specific headers, within the constraint above.
- The exact Dockerfile layout, cache mounts and `.dockerignore` contents.
- Whether the smoke tests are shell or Node, following what each repository already
  uses.
- The names of the non-root user and of the internal paths.
