# A reusable LDE stack action for CI (#425)

## Intent

Other repositories' CI needs "an LDE stack": the TTL editor's DMN journeys
(ttl-editor#305) first, later RBA's frontend E2E (ronl-business-api#265).
Today only LDE's own `e2e.yml` knows how to start Operaton, Keycloak with the
CI realm, Postgres and the backend, and it does so in its own job. This puts
that knowledge in one composite action that LDE's job and the consumers share,
so the services, digests, realm and waits cannot drift apart.

## Goals

- `.github/actions/lde-stack/action.yml`, a composite action, used as
  `open-regels/linked-data-explorer/.github/actions/lde-stack@<commit sha>`.
- It starts, by digest, with a bounded wait on each:
  - Operaton (`operaton/operaton:2.1.5`, part 1's digest), auth off;
  - Keycloak (`quay.io/keycloak/keycloak:23.0`, part 2's digest) with the CI
    realm, its origins set from an input;
  - Postgres (`postgres:16-alpine`, part 3's digest), when asked;
  - the LDE backend, when asked.
- LDE's own `E2E` job uses it for the services; its Playwright harness keeps
  building and starting the backend from the pull request's code.
- Usage documented for a consuming repository.

## Non-goals

- The GHCR backend image (later; the action then starts it by digest).
- ttl-editor#305 itself, and any change in the TTL editor or RBA.
- A required check for the backend path (see Decisions).

## Anti-goals

- The stack never reaches a shared service: everything runs on the runner, on
  `localhost`.
- No secrets: the realm's credentials stay the committed throwaway values.

## Decisions

- **Backend is an input, off by default for LDE (owner, 15 December 2026).**
  `backend: 'true'` builds and starts the backend; LDE's job leaves it off,
  because it must test the backend as changed in the pull request. TTL and RBA
  turn it on.
- **Backend source = the action's own commit.** A `uses: …@<sha>` downloads
  LDE at that commit; the action finds the repository root from
  `github.action_path` and runs `npm ci --workspace=@linked-data-explorer/backend`
  and the backend build there. The pinned SHA is the backend's version; no
  separate checkout input. Cost: about 1–2 minutes per run.
- **Node:** the action does not set up Node, because that would change the
  consumer's later steps. With `backend: 'true'` it requires Node 24 on the
  PATH and fails, naming it, otherwise. LDE, the TTL editor and RBA all use
  24.22.3.
- **Containers by `docker run`:** a composite action cannot declare job
  services. LDE's job therefore moves Operaton and Postgres from `services:`
  to the action. Names `lde-operaton`, `lde-keycloak`, `lde-postgres`.
- **Inputs** (all strings, as action inputs are):

  | Input           | Default                                                             | Meaning                                                 |
  | --------------- | ------------------------------------------------------------------- | ------------------------------------------------------- |
  | `origins`       | `http://localhost:4173,http://localhost:3000,http://localhost:4174` | The app origins Keycloak's public clients accept        |
  | `postgres`      | `false`                                                             | Start Postgres (`lde_e2e`)                              |
  | `backend`       | `false`                                                             | Build and start the backend                             |
  | `backend-port`  | `3001`                                                              | Where it listens (the TTL editor's default LDE address) |
  | `operaton-port` | `8081`                                                              | Host port for Operaton                                  |

  Keycloak stays on 8080 and Postgres on 5432: the realm's issuer is
  `http://localhost:8080/realms/ronl`, and LDE's harness and RBA's compose
  assume both.

- **Origins:** the realm file is copied to `$RUNNER_TEMP`, and `jq` sets every
  public client's `redirectUris` (`<origin>/*`, plus each origin bare) and
  `webOrigins` to the input, before Keycloak imports it. The committed realm
  is unchanged and stays the default.
- **Backend environment:** the minimal CI environment LDE's harness uses
  (`playwright.config.ts`'s `BACKEND_ENV`), with `PORT` from the input,
  `HOST=127.0.0.1`, `CORS_ORIGIN` = the origins, `KEYCLOAK_URL`, the engine
  URL, `TEST_DEPLOY_ENABLED=true`, and `DATABASE_URL` when Postgres runs (else
  empty: asset routes answer 503). Started from a folder without a `.env`, in
  the background, its log to a file under `$RUNNER_TEMP`, the wait on
  `GET /v1/health/ready`. On a failed wait the action prints that log.
- **Outputs:** `backend-url`, `operaton-url`, `keycloak-url`, `database-url`
  (empty without Postgres), `e2e-username`, `e2e-password`,
  `e2e-client-secret` (the realm's throwaway values), and `backend-log` (the
  log file's path, for a consumer's failure step).
- **The backend path is proven in LDE's CI** by a second job in `e2e.yml`,
  `Stack action (backend)`: it runs the action with `backend: 'true'` and
  `postgres: 'true'`, then checks readiness, an `lde-e2e` token, and an author
  deploy and evaluate of `fixtures/author-deploy.dmn` against the started
  backend. Not a required check: it guards the action for its consumers, and
  the required `E2E` already covers the services.
- **Records:** `SECURITY-PIPELINE.md` (the images move from services to
  `docker run`; Renovate then sees none of them: they are bumped by hand with
  RBA's compose file), the README of the action, the e2e README.

## Approaches considered

- **A, chosen:** the backend is an input; LDE's job uses the services only.
- **B:** the action always starts the backend and LDE's harness reuses it:
  drops the harness's "no server reused" guard and splits the backend's
  settings between the action and `playwright.config.ts`, so local runs and CI
  would start it differently.

## Left to the builder

- The exact shell of each step, and where the waits live (one script per
  service in the action folder, or inline).
- Whether the realm rewrite is a `jq` one-liner or a small Node script (Node is
  on every GitHub runner).
