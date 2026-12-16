# Container images for LDE and the TTL editor: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish `ghcr.io/open-regels/ttl-editor`, `lde-frontend` and `lde-backend` from CI. Each image is smoke-tested before and after the push, and carries an SBOM and signed provenance. Nothing deploys from the images.

**Architecture:**
- **The frontend images** run a shared, dependency-free Node static server (`serve.mjs`). It writes `config.js` through the shared `runtime-config.mjs` at start-up, then serves the built app.
- **The backend image** packages the same parts as the Azure deploy package.
- **Each repository** gets an `images.yml` workflow modelled on `cprmv`'s `ci.yml`. A shared, tested `image-tags.mjs` decides the tags and the version label.

**Tech Stack:** Node 24 (`node:24.23.0-slim`), Docker BuildKit, GitHub Actions, GHCR, `actions/attest-build-provenance`.

**Spec:** `docs/superpowers/specs/2026-12-16-container-images-design.md` (linked-data-explorer).

**Repositories and branches:**
- **Part A, Tasks 1-3:** in `C:\Users\gorts01\Development\ttl-editor`, on a new branch `feat/container-image` off `acc`. It becomes one pull request into TTL's `acc`.
- **Part B, Tasks 4-7:** in `C:\Users\gorts01\Development\linked-data-explorer`, on `feat/container-images`, which already holds the design. It becomes one pull request into LDE's `acc`.
- **Order:** Part B starts after Part A is merged, so its byte copies come from TTL's `acc`.

## Global Constraints

- **Base image:** `node:24.23.0-slim`, pinned by digest, for every stage of every image. It matches `.nvmrc` (24.23.0). Debian slim, never Alpine (`libxmljs2` ships a glibc binding).
- **Platform:** `linux/amd64` only.
- **User:** every final stage runs as the non-root `node` user (uid 1000) that the base image provides.
- **Port:** every container listens on 8080.
- **Image names:**
  - `ghcr.io/open-regels/ttl-editor`;
  - `ghcr.io/open-regels/lde-frontend`;
  - `ghcr.io/open-regels/lde-backend`.
- **Tags:**
  - on every push: `sha-<full commit sha>`, plus the tier tag: `acc` on `acc`, `stable` on `main`;
  - on `main` only, also the version from the root `package.json`, and only if that version tag does not exist yet. A version tag is never moved.
- **Version label (`org.opencontainers.image.version`):**
  - `<version>` on `main`;
  - `<version>-acc.<7-char sha>` on `acc`.
- **Other OCI labels:** `org.opencontainers.image.source` = the repository URL, `revision` = the commit sha, `licenses` = what the repository's `LICENSE` and `package.json` say.
- **Placeholder settings for frontend builds:** these hosts on `.invalid`. Never a real host.
  - `https://backend.invalid`;
  - `https://keycloak.invalid`;
  - `https://operaton.invalid` (TTL);
  - `https://editor.invalid` (LDE).
- **Forbidden hostnames:**
  - **in the TTL image:** `acc.backend.linkeddata.open-regels.nl`, `backend.linkeddata.open-regels.nl`, `acc.keycloak.open-regels.nl`, `keycloak.open-regels.nl`, `operaton.open-regels.nl`;
  - **in both LDE images:** `acc.backend.linkeddata.open-regels.nl`, `backend.linkeddata.open-regels.nl`, `acc.keycloak.open-regels.nl`, `keycloak.open-regels.nl`, `acc.cpsv-editor.open-regels.nl`, `cpsv-editor.open-regels.nl`.
- **No new npm dependency** in either repository: `serve.mjs`, `image-tags.mjs` and the smoke scripts use Node's standard library, `sh`, `curl`, `jq` and `docker` only.
- **Shared files are byte copies:** TTL owns them, and LDE holds a copy guarded by a fingerprint. The fingerprint is a sha256 of LF-normalised bytes, in the `{"files":{"<name>":"<sha256>"}}` format `check-lockfile-complete.fingerprint.json` uses.
- **Workflow supply chain:**
  - every action pinned by full commit sha with a `# vX.Y.Z` comment, and listed in `SECURITY-PIPELINE.md`'s Pinned table (`check-supply-chain` fails otherwise);
  - `persist-credentials: false` on checkout;
  - no `${{ }}` inside `run:`; pass values through `env:`;
  - top-level permissions `contents: read`. `packages: write`, `id-token: write` and `attestations: write` appear only on the job that pushes.
  - **Action pins to reuse**, from `cprmv` (re-check each against the latest release before use):
    - `docker/setup-buildx-action@f87e5991a6d7451dcb8d9637bfbc97413f497069 # v4.4.1`;
    - `docker/login-action@8aa5831fb8d48d8f76594c7ddde61ae58019f550 # v4.8.0`;
    - `docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc # v7.4.0`;
    - `actions/attest-build-provenance@4d101475d8b20a2381f78447822ac1eab6504dd8 # v4.2.2`;
    - `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`.
- **Azure is untouched:** no Azure workflow, `.env.*` file or `staticwebapp.config.json` changes behaviour.
- **Process:**
  - never commit, push or merge: stage and report;
  - never bypass a hook (`--no-verify`, `HUSKY=0`, `SKIP`);
  - never start, stop or restart a dev server;
  - all reports in English.

## Review Focus

1. **A request path that escapes the served directory must answer 404 and never a file outside `dist`.** This covers `/../package.json`, `/%2e%2e/package.json`, `/..%2fpackage.json` and `/assets\..\..\x`. Pinned in Task 1.
2. **An unsafe setting must stop the frontend container before it listens, naming the variable.** An example is `BACKEND_URL=javascript:alert(1)`. Pinned in Task 1.
3. **A `config.js` that cannot be written must stop the server with a message naming the path,** for example a read-only or missing root, rather than serving the stale placeholder. Pinned in Task 1.
4. **A forged `Host` header on `/v1/openapi` must not be echoed into `servers`.** Examples: `evil.example/x`, `a b`, `x"y`. Pinned in Task 4.
5. **A push to `main` without a version bump must not move `:<version>`.** Pinned in Task 2.

---

## Part A: ttl-editor

### Task 1: The shared static server

**Files:**
- Create: `scripts/serve.mjs`, `scripts/serve.test.mjs`, `scripts/serve.fingerprint.json`
- Modify: `package.json` (add the script `"test:serve": "node scripts/serve.test.mjs"`), `.gitattributes` (`scripts/serve.* text eol=lf`)

**Interfaces:**
- **Consumes** from `./runtime-config.mjs`, imported as a sibling: `loadDescriptor`, `configFromEnv`, `renderConfig`, `RuntimeConfigError`.
- **Produces:**
  - `resolvePath(root: string, urlPath: string): { status: 200|404, file: string|null }`
    - It decodes the path once and refuses any result outside `root`.
    - Fallback: a path with no file extension and no file answers `index.html`. A path with an extension and no file answers 404.
  - `cacheControl(relativeFile: string): string`
    - `no-store` for `config.js` and `index.html`;
    - `public, max-age=31536000, immutable` for files under `assets/`;
    - `no-cache` otherwise.
  - `startServer({ root, app, headers?, port = 8080, host = '0.0.0.0', env = process.env }): Promise<{ url: string, close(): Promise<void> }>`
    - It writes `<root>/config.js` first, and rejects with `RuntimeConfigError` (problems listed, variable named) or with an `Error` naming the `config.js` path when the write fails.
    - `headers` is a function `(config) => Record<string,string>`, called once. Its result is added to every response.
    - Methods: only `GET` and `HEAD`; anything else answers 405 with `Allow: GET, HEAD`.
    - Every response carries `X-Content-Type-Options: nosniff`.
  - **Command line:** `node serve.mjs --root <dir> --app <runtime-config.json> [--headers <module.mjs>] [--port <n>]`.
    - `--headers` names a module whose named export `headers(config)` is used.
    - On a `RuntimeConfigError` it prints each problem to stderr and exits 1, without listening.

- [ ] **Step 1: Write `scripts/serve.test.mjs`.** Use the self-contained style of `scripts/runtime-config.test.mjs`: a `check(label, actual, expected)` helper, a PASS count, exit 1 on failure.
  - It builds a temporary root holding `index.html`, `assets/app-abc.js` and `auth-callback.html`.
  - It uses a temporary descriptor: global `__T__`, settings `backendUrl`/`BACKEND_URL` (url) and `realm`/`REALM` (name, default `ronl`).
  - It starts the server on port 0 (an ephemeral port), and checks:
    - `GET /config.js` → 200, `text/javascript`, `no-store`, and a body containing `"backendUrl":"https://backend.test.invalid"` when `env.BACKEND_URL` is that value;
    - `GET /` and `GET /some/route` → 200, the `index.html` body, `no-store`;
    - `GET /assets/app-abc.js` → 200, `immutable`;
    - `GET /assets/missing.js` → 404;
    - `GET /auth-callback.html` → 200, that file;
    - `/../package.json`, `/%2e%2e/package.json`, `/..%2fpackage.json` and `/assets%5c..%5c..%5cpackage.json` → 404 (Review Focus 1);
    - `POST /` → 405 with `Allow: GET, HEAD`;
    - `HEAD /` → 200 with no body;
    - with `headers: (c) => ({ 'X-Test': c.backendUrl })`, every response carries `X-Test`, and every response carries `X-Content-Type-Options: nosniff`;
    - `startServer` with `env` lacking `BACKEND_URL` → rejects with `RuntimeConfigError` whose message contains `BACKEND_URL`;
    - `startServer` with `BACKEND_URL=javascript:alert(1)` → rejects with `RuntimeConfigError` (Review Focus 2);
    - `startServer` with a `root` that does not exist → rejects with a message containing `config.js` (Review Focus 3);
    - the command line, run as a child process with `BACKEND_URL` unset, exits 1 and its stderr contains `BACKEND_URL`;
    - **the fingerprint:**
      - `serve.mjs` and `serve.test.mjs` match `serve.fingerprint.json`;
      - a CRLF copy still matches;
      - a tampered copy is refused with a message starting `serve.mjs differs`.
- [ ] **Step 2: Run it and see it fail.** Run `node scripts/serve.test.mjs`. Expected: it fails, because `serve.mjs` cannot be imported.
- [ ] **Step 3: Implement `scripts/serve.mjs`.** Use `node:http`, `node:fs/promises` and `node:path` only.
  - Content types by extension: at least `.html .js .mjs .css .json .svg .png .ico .webmanifest .woff .woff2 .ttf .txt .xml .map`, with `application/octet-stream` otherwise.
  - The file header comment says that ttl-editor owns the file and that LDE holds a byte copy under `packages/frontend/scripts/`.
- [ ] **Step 4: Write `scripts/serve.fingerprint.json`.** Compute it with `node -e` over the LF-normalised bytes of `serve.mjs` and `serve.test.mjs`.
- [ ] **Step 5: Run the tests.** Run `node scripts/serve.test.mjs`, then `npm run lint`, then `npx prettier --check scripts/serve.mjs scripts/serve.test.mjs`. Expected: all checks PASS, lint clean, prettier clean. If prettier reformats, re-run Step 4 afterwards.
- [ ] **Step 6: Stage, and report the staged files.**

### Task 2: Image tags, the Dockerfile and the smoke test

**Files:**
- Create:
  - `scripts/image-tags.mjs`, `scripts/image-tags.test.mjs`, `scripts/image-tags.fingerprint.json`;
  - `Dockerfile`, `.dockerignore`;
  - `scripts/smoke-image.sh`.
- Modify:
  - `.prettierignore`: add `scripts/image-tags.mjs` and `scripts/image-tags.test.mjs`. They are byte copies in LDE, which formats differently, as with `check-lockfile-complete`.
  - `.gitattributes`: add `scripts/image-tags.* text eol=lf`.

**Interfaces:**
- **Produces:**
  - `resolveImageTags({ image, sha, ref, version, versionTagExists }): { tags: string[], versionLabel: string }`
    - `ref` is `refs/heads/acc` or `refs/heads/main`; any other value throws.
    - `version` must match `^\d{4}\.\d{2}\.\d+$`, or it throws, naming the value.
  - **Command line:** `node scripts/image-tags.mjs --image <name> --sha <sha> --ref <ref> --version <v> --version-tag-exists <true|false>`.
    - It prints `tags<<TAGS_END`, the tags one per line, `TAGS_END`, then `version-label=<label>`. The output is ready to append to `$GITHUB_OUTPUT`.
    - It exits 1 on invalid input.
  - `scripts/smoke-image.sh <image-ref> <expected-sha>`: exits 0 on pass, 1 on failure, 2 on usage.
  - **Build arguments** the workflow passes to the `Dockerfile`: `VITE_BUILD_SHA`, `VITE_BUILD_RUN`, `VERSION_LABEL`, `REVISION`.

- [ ] **Step 1: Write `scripts/image-tags.test.mjs`** (same self-contained style), with `image = ghcr.io/open-regels/ttl-editor`, `sha = 0123456789abcdef0123456789abcdef01234567`, `version = 2026.12.2`. Its cases:
  - `acc` → tags `[image:sha-<sha>, image:acc]`, label `2026.12.2-acc.0123456`;
  - `main` without the tag → `[image:sha-<sha>, image:stable, image:2026.12.2]`, label `2026.12.2`;
  - `main` with the tag → `[image:sha-<sha>, image:stable]`, label `2026.12.2` (Review Focus 5);
  - `refs/heads/feat/x` throws;
  - versions `2026.12` and `v2026.12.2` throw;
  - **the fingerprint**, the same three checks as in Task 1, for `image-tags.mjs` and `image-tags.test.mjs`.
- [ ] **Step 2: Run it and see it fail.** Run `node scripts/image-tags.test.mjs`. Expected: it fails on the import.
- [ ] **Step 3: Implement `scripts/image-tags.mjs`, and write its fingerprint.**
- [ ] **Step 4: Run the test.** Run `node scripts/image-tags.test.mjs`. Expected: all PASS.
- [ ] **Step 5: Write `.dockerignore`.** It excludes `.git`, `node_modules`, `dist`, `coverage`, `test-results`, `playwright-report`, `e2e*`, `docs`, `.env*` (so the committed `.env.acceptance` and `.env.production` can never reach the build) and `*.log`.
- [ ] **Step 6: Write the `Dockerfile`.**
  - **Both stages:** `FROM node:24.23.0-slim@sha256:<digest>`. Resolve the digest with `docker buildx imagetools inspect node:24.23.0-slim`; if Docker is unavailable, use the Docker Hub registry API. Use the digest of the multi-arch index.
  - **The build stage:**
    1. `npm ci --ignore-scripts`.
    2. `ENV` the three placeholders as `VITE_BACKEND_URL`, `VITE_KEYCLOAK_URL` and `VITE_OPERATON_URL`, and `ARG`/`ENV` `VITE_BUILD_SHA` and `VITE_BUILD_RUN`.
    3. `npm run build`.
    4. `node scripts/runtime-config.mjs --check-dist dist --app runtime-config.json --expect backendUrl=https://backend.invalid --expect keycloakUrl=https://keycloak.invalid --forbid <the five TTL hostnames>`.
  - **The final stage:**
    - `WORKDIR /app`;
    - copy `dist`, `scripts/serve.mjs`, `scripts/runtime-config.mjs` and `runtime-config.json` into `/app`, owned by `node:node` (`config.js` is rewritten at start-up);
    - `USER node`, `ENV NODE_ENV=production`, `EXPOSE 8080`;
    - `LABEL` the OCI labels from `ARG VERSION_LABEL` and `ARG REVISION`;
    - `CMD ["node", "serve.mjs", "--root", "dist", "--app", "runtime-config.json"]`.
- [ ] **Step 7: Write `scripts/smoke-image.sh`.** Use POSIX `sh`, in the style of `cprmv/scripts/smoke-health.sh`; the container is always removed by a `trap`. It:
  1. runs the image with `-p 127.0.0.1:18080:8080` and `BACKEND_URL=https://backend.smoke.invalid`, `KEYCLOAK_URL=https://keycloak.smoke.invalid`, `OPERATON_URL=https://operaton.smoke.invalid`, then waits up to `SMOKE_TIMEOUT` seconds (default 30) for `/`;
  2. checks that `/config.js` contains `"backendUrl":"https://backend.smoke.invalid"`;
  3. checks that `/` and `/some/route` answer 200 with `<div id="root">`;
  4. checks that `/assets/does-not-exist.js` answers 404;
  5. checks that `/auth-callback.html` and `/silent-check-sso.html` answer 200;
  6. checks that `grep -rl <expected-sha> /app/dist/assets` inside the container finds the build id;
  7. runs the image once more without `BACKEND_URL`: it must exit non-zero within 15 seconds, and its log must contain `BACKEND_URL`.
- [ ] **Step 8: Check the image locally,** if Docker is available. Run `docker build --build-arg VITE_BUILD_SHA=0123456789abcdef0123456789abcdef01234567 --build-arg VITE_BUILD_RUN=1 -t ttl-editor:local .`, then `sh scripts/smoke-image.sh ttl-editor:local 0123456789abcdef0123456789abcdef01234567`. Expected: the build passes `--check-dist`, and the smoke test ends `ok`. If Docker is unavailable, say so in the report; Task 3's workflow runs it on the pull request.
- [ ] **Step 9: Stage, and report.**

### Task 3: `images.yml`, the register and the README

**Files:**
- Create: `.github/workflows/images.yml`
- Modify: `SECURITY-PIPELINE.md` (Pinned table: each new action and the `node:24.23.0-slim` digest), `README.md` (a section "Container image" under "Deployment pipeline")

**Interfaces:**
- **Consumes:**
  - `node scripts/serve.test.mjs` and `node scripts/image-tags.test.mjs`, run where they are used, like `check-lockfile-complete`;
  - `node scripts/image-tags.mjs`;
  - `sh scripts/smoke-image.sh`.

- [ ] **Step 1: Write `images.yml`.**
  - **Name:** `Container image`.
  - **Triggers:**
    - `pull_request` into `acc` and `main`;
    - `push` to `acc` and `main`, with no paths filter (the tier tag must always name the branch head);
    - no `workflow_dispatch`.
  - **Concurrency:** `images-${{ github.ref }}`, without cancelling pushes.
  - **Env:** `IMAGE: ghcr.io/open-regels/ttl-editor`.
  - **Job `build`** (all events, `contents: read`):
    1. Check out, then set up Node from `.nvmrc` using the repository's existing `actions/setup-node` pin.
    2. Run `node scripts/serve.test.mjs` and `node scripts/image-tags.test.mjs`.
    3. Set up Buildx.
    4. `build-push-action` with `load: true`, `push: false`, tag `ttl-editor:ci`, `platforms: linux/amd64`, the build arguments, and `cache-from`/`cache-to: type=gha`.
    5. Run `sh scripts/smoke-image.sh ttl-editor:ci "$SHA"`, with `SHA` from `env`.
  - **Job `publish`:**
    - **Runs** only on a push to `acc` or `main`, and `needs: build`.
    - **Permissions:** `contents: read`, `packages: write`, `id-token: write`, `attestations: write`.
    - **Steps:**
      1. Read `version` from `package.json` with `node -p`.
      2. Log in to GHCR with `GITHUB_TOKEN`.
      3. Check whether `$IMAGE:$VERSION` exists, with `docker buildx imagetools inspect`. Exit status 0 means it exists. A "not found" answer means it does not. Any other failure, such as authentication or the network, fails the job, so a transient error can never move a version tag.
      4. Resolve the tags with `node scripts/image-tags.mjs … >> "$GITHUB_OUTPUT"`.
      5. Build and push with `sbom: true`, `provenance: false` (the attestation below is the provenance), the tags, the labels and the build arguments.
      6. Run `sh scripts/smoke-image.sh "$IMAGE@$DIGEST" "$SHA"`.
      7. Run `attest-build-provenance` with `subject-name: ghcr.io/open-regels/ttl-editor`, `subject-digest`, `push-to-registry: true`.
- [ ] **Step 2: Update the register.** Add the new action pins and the base image digest to `SECURITY-PIPELINE.md`. Then run `node scripts/check-supply-chain.mjs`. Expected: it passes.
  - **Renovate:** check that `renovate.json` lets Renovate's `dockerfile` manager update the `FROM` digest (no `enabledManagers` list that leaves it out). If something does leave it out, add it, and report the change.
- [ ] **Step 3: Run zizmor** locally, the way `zizmor.yml` does, if zizmor is installed. Expected: no findings in `images.yml`. Otherwise, say so; the required `audit` check runs it on the pull request.
- [ ] **Step 4: Write the README section.** It covers:
  - the image name and tags, with the rule that a version tag never moves and an `acc` label reads `<version>-acc.<sha>`;
  - the settings: `BACKEND_URL`, `KEYCLOAK_URL`, `KEYCLOAK_REALM` (default `ronl`), `KEYCLOAK_CLIENT_ID` (default `ttl-editor`), `OPERATON_URL`;
  - port 8080;
  - `gh attestation verify oci://ghcr.io/open-regels/ttl-editor@sha256:<digest> --owner open-regels`;
  - that the image is not what our tiers deploy.

  Name no tier hostname.
- [ ] **Step 5: Run `npm run format`, `npm run lint`, `npm run test:serve`, and `npm run test:ci`.** The last is for the user to confirm; hand them the command. Then stage and report. **Part A ends here:** the controller asks the owner to commit, push, and open the pull request into TTL's `acc`.

---

## Part B: linked-data-explorer (after Part A is merged)

### Task 4: OpenAPI servers set when served

**Files:**
- Modify:
  - `packages/backend/openapi/openapi.yaml` and `openapi.v2.yaml`: `servers` becomes a single `https://backend.example.invalid/v1` (or `/v2`), with the description `Replaced when served`;
  - the generated `openapi.json` and `openapi.v2.json` (`npm run build:openapi --workspace=@linked-data-explorer/backend`);
  - `packages/backend/src/utils/config.ts`: `publicUrl`, from `PUBLIC_URL`, optional, an absolute http(s) URL without a path, otherwise a start-up error naming `PUBLIC_URL`;
  - `packages/backend/src/routes/openapi.routes.ts` and its v2 mount in `registry.ts`.
- Create: `packages/backend/src/openapi/servers.ts`, `servers.test.ts`
- Test: `src/openapi/document.test.ts`, `src/routes/openapi.routes.test.ts`

**Interfaces:**
- **Produces:**
  - `publicBaseUrl(req: { headers: Record<string, string|string[]|undefined>, protocol: string }, publicUrl?: string): string | null`
    - It returns `publicUrl` when set. Otherwise it uses the first `X-Forwarded-Proto` value (`http`/`https` only), or `req.protocol`, together with `Host`.
    - It returns `null` when `Host` does not match `^[A-Za-z0-9.-]+(:\d{1,5})?$`.
  - `withServers(doc: OpenApiDocument, base: string | null, major: 'v1' | 'v2'): OpenApiDocument`
    - It returns a copy whose `servers` is `[{ url: base + '/' + major }]`, or the stored document unchanged when `base` is null.
  - `createOpenApiRouter(load, major)`: it applies the two functions per request.

- [ ] **Step 1: Write the failing tests.**
  - In `servers.test.ts`:
    - `publicUrl` `https://regels.example.org` wins over `Host`;
    - `Host: api.example.org:8443` with `X-Forwarded-Proto: https, http` → `https://api.example.org:8443`;
    - `Host` values `evil.example/x`, `a b`, `x"y` → `null` (Review Focus 4);
    - `X-Forwarded-Proto: javascript` is ignored in favour of `req.protocol`.
  - In `document.test.ts`: the two "lists only HTTPS servers" tests expect `['https://backend.example.invalid/v1']` and `['https://backend.example.invalid/v2']`.
  - In `openapi.routes.test.ts`:
    - a request with `Host: lde.example.org` gets `servers[0].url === 'http://lde.example.org/v1'`;
    - with `PUBLIC_URL` set, it gets the `PUBLIC_URL` value;
    - with a forged `Host`, it gets the placeholder.
- [ ] **Step 2: Run the tests and see them fail.** Run `npm test --workspace=@linked-data-explorer/backend -- src/openapi src/routes/openapi.routes.test.ts`. Expected: they fail.
- [ ] **Step 3: Implement the change,** then regenerate the JSON documents.
- [ ] **Step 4: Run the backend's checks.** Run `npm run lint:openapi --workspace=@linked-data-explorer/backend`, the backend's lint and typecheck, and `npm test --workspace=@linked-data-explorer/backend`. Expected:
  - spectral reports no error;
  - all tests pass;
  - `grep -rE "backend\.linkeddata\.open-regels\.nl" packages/backend/openapi` finds nothing.
- [ ] **Step 5: Stage, and report.** Also report any other place that read the stored `servers`; check the ROPA site and the frontend's API links with `grep -rn "servers" packages/*/src`.

### Task 5: The `lde-backend` image

**Files:**
- Create:
  - `packages/backend/Dockerfile` (build context: the repository root);
  - `.dockerignore` at the repository root, shared with Task 6;
  - `scripts/smoke-backend.sh`;
  - the byte copies `scripts/image-tags.mjs`, `scripts/image-tags.test.mjs` and `scripts/image-tags.fingerprint.json`, taken from TTL's `acc`.
- Modify: `package.json` (append `&& node scripts/image-tags.test.mjs` to `test:scripts`)

**Interfaces:**
- **Consumes:** `resolveImageTags` and its command line (Task 2); `PUBLIC_URL` and the served `servers` (Task 4).
- **Produces:**
  - `scripts/smoke-backend.sh <image-ref> <expected-sha> <expected-version>`: exits 0, 1 or 2, like the other smoke scripts;
  - **Build arguments:** `BUILD_SHA`, `BUILD_RUN`, `BUILD_RUN_ID`, `VERSION_LABEL`, `REVISION`.

- [ ] **Step 1: Copy the three `image-tags` files byte for byte from TTL's `acc`** (`git -C ../ttl-editor show origin/acc:scripts/<file>`). Run `node scripts/image-tags.test.mjs`. Expected: all PASS, including the fingerprint.
- [ ] **Step 2: Write `.dockerignore`.** It excludes `.git`, every `node_modules`, every `dist`, `coverage`, `e2e*`, `docs`, `**/.env*`, `*.log`, `packages/ropa-site` and `packages/dso-map-site`.
  - **Keep in the context** every `packages/*/package.json`: `npm ci` with workspaces needs every workspace manifest the lockfile names.
- [ ] **Step 3: Write `packages/backend/Dockerfile`.**
  - **The build stage:**
    1. Copy the root `package.json`, `package-lock.json` and the workspace manifests.
    2. `npm ci` with scripts enabled: `libxmljs2` fetches its binding in its install script.
    3. Copy `packages/backend`.
    4. `npm run build --workspace=@linked-data-explorer/backend`.
    5. Assemble the production dependencies with an `npm ci --omit=dev --workspace=@linked-data-explorer/backend` into a separate directory. The builder chooses how, provided the final `node_modules` holds production dependencies only and the `libxmljs2` binding.
  - **The final stage:**
    - `/app` containing `dist`, `package.json`, `shapes`, `config`, `openapi/openapi.json`, `openapi/openapi.v2.json` and `node_modules`;
    - `build-info.json` written from the build arguments as `{"sha":…,"run":…,"runId":…}`, the shape `azure-backend-acc.yml` writes;
    - no `e2e-fixtures`;
    - `ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0`, `USER node`, `EXPOSE 8080`, the OCI labels;
    - `CMD ["node", "dist/index.js"]`.
  - **Checks in the build,** failing it otherwise (as the deploy package does):
    - the SHACL files `shapes/cpsv-ap/3.2.0/cpsv-ap-SHACL.ttl`, `shapes/cprmv/0.4.1/cprmv.shacl.ttl` and at least one `shapes/ronl/*.ttl`;
    - `config/dso-map-activities.json` and `config/dso-authorities.json`;
    - a `grep -rlE` of the six LDE hostnames over `/app/dist /app/openapi /app/config /app/shapes` finds nothing.
- [ ] **Step 4: Write `scripts/smoke-backend.sh`.**
  1. Create a docker network, and start `postgres:16-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea` (the pin in `.github/actions/lde-stack`) on it.
  2. Start the image on the same network, with:
     - `DATABASE_URL`;
     - `OPERATON_BASE_URL=https://operaton.smoke.invalid/engine-rest`, `OPERATON_USERNAME=smoke`, `OPERATON_PASSWORD=smoke`;
     - `KEYCLOAK_URL=https://keycloak.smoke.invalid`;
     - any other variable `validateConfig` still requires, found by starting it.
  3. Publish the backend on `127.0.0.1:18081`.
  4. Wait up to `SMOKE_TIMEOUT` (default 90) for `/v1/health/ready` to answer 200.
  5. Check that `/v1/health` reports `.build.sha == <expected-sha>` and `.version == <expected-version>`.
  6. Post the probe DMN from `azure-backend-acc.yml`'s native-binding step to `/v1/dmns/validate`. Expect `.data.layers.base`, and no issue matching `NODE_MODULE_VERSION|was compiled against`.
  7. Check that `/v1/openapi`'s `servers[0].url` is `http://127.0.0.1:18081/v1`.
  8. Remove both containers and the network in the `trap`.
- [ ] **Step 5: Check the image locally,** if Docker is available. Run `docker build -f packages/backend/Dockerfile --build-arg BUILD_SHA=0123456789abcdef0123456789abcdef01234567 -t lde-backend:local .`, then `sh scripts/smoke-backend.sh lde-backend:local 0123456789abcdef0123456789abcdef01234567 "$(node -p "require('./package.json').version")"`. Expected: it ends `ok`. Otherwise, say so in the report.
- [ ] **Step 6: Stage, and report.**

### Task 6: The `lde-frontend` image

**Files:**
- Create:
  - the byte copies `packages/frontend/scripts/serve.mjs`, `serve.test.mjs` and `serve.fingerprint.json`, taken from TTL's `acc`;
  - `packages/frontend/vite/cspPolicy.mjs` and `cspPolicy.d.mts`;
  - `packages/frontend/serve-headers.mjs`;
  - `packages/frontend/Dockerfile`;
  - `scripts/smoke-frontend.sh`.
- Modify:
  - `packages/frontend/vite/cspPlugin.ts`: it imports `buildCspConfig` from `./cspPolicy.mjs` and keeps only the Vite wiring;
  - `packages/frontend/package.json`: `test` also runs `node scripts/serve.test.mjs`;
  - `packages/frontend/scripts/runtime-config.app.test.mjs`: one check that `serve-headers.mjs`'s headers for `{ backendUrl: 'https://b.invalid', keycloakUrl: 'https://k.invalid' }` equal `buildCspConfig('https://b.invalid', 'https://k.invalid').globalHeaders`.

**Interfaces:**
- **Consumes:** `serve.mjs`'s command line and its `--headers` contract (Task 1); `image-tags.mjs` (Task 5).
- **Produces:**
  - `buildCspConfig(apiBaseUrl: string, keycloakUrl?: string): { globalHeaders: Record<string,string> }`, moved unchanged into `cspPolicy.mjs`;
  - `serve-headers.mjs` exports `headers(config)`, returning `buildCspConfig(config.backendUrl, config.keycloakUrl).globalHeaders`;
  - `scripts/smoke-frontend.sh <image-ref> <expected-sha>`.

- [ ] **Step 1: Copy the three `serve` files byte for byte from TTL's `acc`.** Run `node packages/frontend/scripts/serve.test.mjs`. Expected: all PASS.
- [ ] **Step 2: Move `buildCspConfig` into `cspPolicy.mjs`, with a `.d.mts`** in the pattern of `scripts/runtime-config.d.mts`. Then run `npm test --workspace=@linked-data-explorer/frontend -- vite/cspPlugin.test.ts`. Expected: the existing CSP tests pass unchanged.
- [ ] **Step 3: Add `serve-headers.mjs` and its check.** Run `npm test --workspace=@linked-data-explorer/frontend`. Expected: all pass.
- [ ] **Step 4: Write `packages/frontend/Dockerfile`** (build context: the repository root).
  - **The build stage:**
    1. `npm ci --ignore-scripts`.
    2. `ENV VITE_BACKEND_URL=https://backend.invalid VITE_KEYCLOAK_URL=https://keycloak.invalid VITE_CPSV_EDITOR_URL=https://editor.invalid`, and `ARG`/`ENV` `VITE_BUILD_SHA` and `VITE_BUILD_RUN`.
    3. `npm run build --workspace=@linked-data-explorer/frontend`.
    4. `node scripts/runtime-config.mjs --check-dist dist --app runtime-config.json --expect backendUrl=https://backend.invalid --expect keycloakUrl=https://keycloak.invalid --forbid <the six LDE hostnames>`, run in `packages/frontend`.
  - **The final stage:**
    - `/app` holding `dist` without `staticwebapp.config.json`;
    - `serve.mjs`, `runtime-config.mjs`, `runtime-config.json`, `serve-headers.mjs` and `vite/cspPolicy.mjs`, at the relative paths `serve-headers.mjs` imports;
    - owned by `node`, `USER node`, the labels;
    - `CMD ["node", "serve.mjs", "--root", "dist", "--app", "runtime-config.json", "--headers", "serve-headers.mjs"]`.
- [ ] **Step 5: Write `scripts/smoke-frontend.sh`.** It runs the same checks as TTL's `smoke-image.sh`, with:
  - the settings `BACKEND_URL`, `KEYCLOAK_URL` and `CPSV_EDITOR_URL` on `.smoke.invalid`;
  - `<div id="root">` checked in the same way;
  - `/silent-check-sso.html` and `/auth-callback.html` answering 200;
  - two extra checks: `Content-Security-Policy-Report-Only` contains `connect-src 'self' https://backend.smoke.invalid https://keycloak.smoke.invalid`, and `/staticwebapp.config.json` answers 404.
- [ ] **Step 6: Check the image locally,** if Docker is available, as in Task 5 Step 5.
- [ ] **Step 7: Run the frontend's lint, typecheck and tests, and `npm run test:scripts`.** Then stage and report.

### Task 7: `images.yml`, the register and the README

**Files:**
- Create: `.github/workflows/images.yml`
- Modify: `SECURITY-PIPELINE.md`, `README.md`

- [ ] **Step 1: Write `images.yml`.** It has the same shape, triggers, permissions and steps as TTL's (Task 3).
  - **A matrix** over two entries:
    - `{ name: lde-backend, dockerfile: packages/backend/Dockerfile, smoke: scripts/smoke-backend.sh }`;
    - `{ name: lde-frontend, dockerfile: packages/frontend/Dockerfile, smoke: scripts/smoke-frontend.sh }`.
  - **Context:** the repository root, for both.
  - **The tests it runs first:** `node scripts/image-tags.test.mjs` and `node packages/frontend/scripts/serve.test.mjs`.
  - **The backend's smoke** takes the version as its third argument.
  - **Settings:** `fail-fast: false`; a separate cache scope per image (`scope=<name>`).
- [ ] **Step 2: Update the register,** then run `node scripts/check-supply-chain.mjs`. Expected: it passes.
- [ ] **Step 3: Write the README section** "Container images":
  - both images, their tags and labels;
  - the settings each reads: the frontend's from `runtime-config.json`; the backend's from the design's settings table, plus `PUBLIC_URL`;
  - that the backend defaults to `NODE_ENV=production`, and what that requires;
  - provenance verification;
  - no tier hostname.
- [ ] **Step 4: Run `npm run format`, the workspaces' lint and typecheck, and `npm run test:scripts`.** Hand the user the full test commands. Then stage and report. **Part B ends here:** the controller asks the owner to commit, push, and open the pull request into LDE's `acc`.

---

## After the pull requests merge (owner, manual)

1. **Make the packages public.** After the first push to `acc` in each repository, an organisation admin sets `ttl-editor`, `lde-frontend` and `lde-backend` to public in the `open-regels` package settings, and links each to its repository if GitHub has not.
2. **Check that the images can be pulled without credentials:** `docker logout ghcr.io && docker pull ghcr.io/open-regels/<image>:acc`.
3. **After each app's next release,** check `docker pull ghcr.io/open-regels/<image>:<version>@sha256:<digest>` and `gh attestation verify`.
