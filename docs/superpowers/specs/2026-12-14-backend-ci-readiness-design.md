# The backend starts and reports ready in CI (#422)

Date: 14 December 2026. Status: design, for approval.

## Intent

A CI job that starts the built backend with only the services it provides
(an Operaton container, no TriplyDB, often no PostgreSQL) must be able to tell
when the backend is ready, and must see the backend fail loudly when a service
it is configured to use is missing. This is the base for E2E in CI: LDE's own
journeys (#423, #424), the reusable stack action (#425) and, through it, the
TTL editor's DMN journeys (open-regels/ttl-editor#305).

## How it works today

- `startServer()` (`packages/backend/src/index.ts`) awaits `migrate()` and only
  then calls `app.listen()`. Once the backend answers HTTP at all, migrations
  are done, or there are none because `DATABASE_URL` is unset.
- `GET /v1/health` (and the deprecated `/api/health`) calls TriplyDB and
  Operaton and answers 503 when either is down. A job without TriplyDB never
  sees 200 there. ACC's deploy workflow waits on `/api/health`, so its meaning
  stays as it is.
- A failing `migrate()` (for example `DATABASE_URL` set, database down) is an
  unhandled rejection: the process ends without saying why in the log.
- The minimal set of settings a CI start needs is written down nowhere;
  `.env.example` describes a full local stack.

## Goals

- A readiness signal that answers 200 as soon as the backend serves requests,
  without calling TriplyDB, Operaton or anything else.
- A failing migration ends the process with a non-zero exit code and a log line
  that says what failed.
- The minimal CI environment documented, so #423 and #425 can copy it.

## Non-goals

- Changing `/v1/health` or `/api/health`, or what ACC's workflow waits on.
- Operaton's reachability as part of readiness: CI waits on the engine itself,
  with a bound (#423).
- TriplyDB in CI (needs #335), the GHCR image, any workflow change: those are
  #423 to #425.
- Other start-up failures, such as a port already in use.

## Anti-goals

- A readiness route that calls out: it would flip whenever a dependency wobbles
  and make CI and later container probes flaky.
- Logging `DATABASE_URL` or any credential in the failure message.

## Approaches

| | Readiness means | Trade-off |
| --- | --- | --- |
| **A, chosen** | `GET /v1/health/ready`: 200 once the process listens; no outside calls | Stable, and suits container readiness probes later (GHCR plan). CI waits on Operaton separately |
| B | The same route, 503 while Operaton is unreachable | One wait covers both, but readiness flips with the engine |
| C | No new route; CI polls an existing one such as `/v1/dmns/deploy/options` | Cheapest, but ties CI to a route that exists for another reason |

The owner chose A on 14 December 2026.

## Design

1. **`GET /v1/health/ready`** on the health router. It answers 200 with a small
   JSON body: `status: "ready"`, the version and `build` as `/v1/health`
   reports them. It makes no outbound call. Because `listen()` follows
   `migrate()`, a 200 also means migrations are done. It is added to
   `packages/backend/openapi/openapi.yaml` with an example, following the
   repository's contract and version rules (`npm run lint:openapi` passes).
   Mounted on the health router, it also appears under the deprecated
   `/api/health/ready`; that is accepted (builder's call to exclude it if the
   deprecation middleware makes that awkward).
2. **Start-up failure.** `startServer()` catches a rejected `migrate()`, logs an
   error naming the step (database migrations) and the error message, without
   the connection string, and exits with code 1.
3. **Minimal CI environment**, in the backend README and as a comment block in
   `packages/backend/.env.example`: `OPERATON_BASE_URL` (a localhost engine,
   ending in `/engine-rest`), `TRIPLYDB_ENDPOINT` (any URL; TriplyDB views are
   not tested), a tier that is neither ACC nor production (so Operaton and
   Keycloak credentials are not required), `TEST_DEPLOY_ENABLED=true`,
   `CORS_ORIGIN` (the frontend's origin in the job), `HOST` and `PORT`,
   `DATABASE_URL` unset unless PostgreSQL runs. The builder checks each against
   `utils/config.ts` and states the exact variable and value for the tier.
4. **Tests** (Jest, supertest): the ready route answers 200 with the contract's
   shape and makes no outbound call; a rejected `migrate()` leads to exit code 1
   and a log line without the connection string. `startServer()` may be
   exported or split for this; behaviour at start-up stays the same.

## Done when

- All backend checks pass: lint, `lint:openapi`, typecheck, tests (coverage
  floor included), build.
- The owner starts the built backend with the documented minimal environment
  and only an Operaton container, and `GET /v1/health/ready` answers 200 while
  `GET /v1/health` still answers 503 (no TriplyDB). With `DATABASE_URL` pointing
  at nothing, the process exits 1 with the logged reason.

## Left to the builder

The exact response schema name and placement in the contract, how
`startServer()` is made testable, and the README section's place.
