# E2E: the job's own Operaton and the anonymous test deploy (#424, part 1 of 3)

## Intent

LDE's CI journeys (#423) run signed out against a backend whose Operaton is a
dead port. #424 brings in the services the signed-in journeys need. This first
part adds only the engine: an Operaton the job starts itself, and the one
deploy that needs no sign-in, the anonymous test deploy to tenant `TestOnly`
(#163), proven end to end: deploy, evaluate, exact outputs.

## Order (owner, 15 December 2026)

#424 is built as three pull requests, in order:

1. **Operaton** (this design): the engine and the `TestOnly` check.
2. **Keycloak**: the CI realm, sign-in through "Medewerker", an author deploy
   and evaluate, `npm run e2e:deploy-fixtures` against the job's engine.
3. **Postgres**: the asset journeys (save, list, load, delete a BPMN, a form
   and a document as an author).

Each can be reviewed on its own, and the Keycloak risk (the stock login page
and `login_hint=__medewerker__`) does not hold up the engine.

## Goals

- In CI: `operaton/operaton:2.1.5` as a service container, pinned by the
  digest RBA's `docker-compose.yml` uses
  (`sha256:ed5d68637e2024dee93c3de19472d3ba4e835073c7c8d66f2bd3f36c15616892`),
  authentication off, a bounded wait on `/engine-rest/version` before the
  journeys start.
- A journey that, signed out, deploys a fixture DMN through
  `POST /v1/dmns/deploy` (body `{ xml, deploymentName, filename }`, no token), then evaluates it through
  `POST /v1/dmns/evaluate/<key>?tenantId=TestOnly` with known inputs, and
  checks the outputs exactly.
- The harness backend gets `OPERATON_BASE_URL` pointing at that engine and
  `TEST_DEPLOY_ENABLED=true`.

## Local runs (owner, 15 December 2026)

A local `npm run test:e2e` uses the owner's local Operaton, the
`ronl-operaton` container of the RBA stack on `localhost:8081`, unless
`E2E_OPERATON_URL` says otherwise. When it is not answering, the run fails at
once with a message that names the URL and says to start it; nothing is
skipped. Its test deploys land under `TestOnly` there, which the backend
removes after 48 hours.

## Engine credentials (owner, 15 December 2026)

The owner's local `ronl-operaton` runs with authentication and authorization
on (RBA #415). CI's engine runs with authentication off: it is a throwaway
container that exists only for the job. Locally, the harness takes
`E2E_OPERATON_USERNAME` and `E2E_OPERATON_PASSWORD` from the shell, never from
a `.env`, and hands them to the backend as `OPERATON_USERNAME` and
`OPERATON_PASSWORD`; unset, they stay empty, as today. A 401 from the engine
fails the run with a message to set them. Accepted cost: CI does not exercise
the backend's sign-in to Operaton; local runs do. Not chosen: authentication
on in CI too, with a job step that creates an account, as RBA's
`operaton-accounts` one-shot does.

## Constraints

- The engine must be on this machine: the harness refuses an
  `E2E_OPERATON_URL` whose host is not `localhost` or `127.0.0.1`, before any
  server starts. CI never reaches `operaton.open-regels.nl` or ACC.
- The fixture has its own decision key, used nowhere else (for example
  `E2E_TestDeploy_Check`): the backend refuses a test deploy of a key that
  exists outside `TestOnly`, and `valid.dmn`'s `ReplacementTreeDecision` may
  well exist untenanted on a local engine.
- The backend allows 10 test deploys per client address per hour; one
  journey run makes one. Ten runs within the hour locally would hit it; the
  failure names the limit, and that is accepted.
- `SECURITY-PIPELINE.md` lists the Operaton image, pinned by digest.
  `dependency-register.json` holds no container images, so it is unchanged.

## Approaches

|                | Local runs                                                                         | Trade-off                                                                              |
| -------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| **Chosen (A)** | Every journey runs; the local Operaton is required, a loud failure when it is down | A local run needs the RBA stack's Operaton up                                          |
| Not chosen (B) | A separate Playwright project for the engine journeys, run on request and in CI    | Local runs stay as today, but the engine journeys can drift out of local use unnoticed |

## Non-goals

- No signed-in journey, no Keycloak, no Postgres (parts 2 and 3).
- No change to the backend: it already has the test deploy and the
  `TestOnly` evaluate.

## Left to the builder

- How the wait on `/engine-rest/version` is done (service health check or a
  step), within a bounded time.
- Where the preflight lives (the harness's global setup or a fixture).
- The fixture DMN's content: one decision, typed inputs and outputs whose
  exact values the journey checks.
