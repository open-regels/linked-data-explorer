# E2E: the job's own Keycloak and the signed-in journeys (#424, part 2 of 3)

## Intent

Part 1 (#431) gave the e2e run its own Operaton and proved the signed-out test
deploy. Part 2 signs in: a Keycloak the CI job starts itself, with a realm
committed here, and journeys that sign in as `lde-e2e` through "Medewerker",
deploy and evaluate as an author, and put the e2e fixture bundle on the run's
engine. The same realm serves the TTL editor's CI later (ttl-editor#305), so it
lives in this repository. Part 3 adds Postgres and the asset journeys.

## Goals

- **The realm**, `packages/e2e/keycloak/ronl-ci-realm.json`, imported only by
  the CI job: realm `ronl`; realm role `lde-author`; public clients
  `linked-data-explorer` and `ttl-editor` with redirect URIs and web origins
  for the harness app (`http://localhost:4173`) and the TTL editor's dev and
  stack-free origins (`http://localhost:3000`, `http://localhost:4174`);
  confidential client `lde-e2e` with direct access grants; user `lde-e2e` with
  `lde-author`. The user's password and the client's secret are throwaway
  values, marked in the file as CI-only and never imported anywhere else.
- **In CI:** `quay.io/keycloak/keycloak:23.0`, pinned by the digest RBA's
  `docker-compose.yml` uses
  (`sha256:14e99d6f5dd0516a5bdc82537b732cb85469ecdb15ad7fe5f11ff67521544db8`),
  started by a `docker run` step (`start-dev --import-realm` with the realm
  mounted; a `services:` container cannot take either), on host port 8080,
  `KC_HOSTNAME=localhost`, with a bounded wait on the realm's
  `/.well-known/openid-configuration`.
- **Signed-in journeys:**
  - sign in through the sign-in menu's "Medewerker" in the popup, as
    `lde-e2e`, and see the signed-in state in the app;
  - as an author, deploy a DMN untenanted and evaluate it, with exact
    outputs;
  - `npm run e2e:deploy-fixtures` against the run's backend and engine
    succeeds.
- The CI job is renamed from `E2E (signed out)` to `E2E`, with the ruleset's
  required check changed in the same step (owner's yes at that moment).

## Local runs (owner, 15 December 2026)

A local run signs in against the owner's RBA Keycloak (`localhost:8080`, realm
`ronl`, RBA's login theme), as part 1 uses the owner's `ronl-operaton`. CI uses
Keycloak's stock login page, so the two pages are both covered: RBA's theme
hides the `__medewerker__` hint, the stock page prefills it as the username,
and the journey fills the username either way.

What that needs:

- **The harness moves to `localhost`** (app `http://localhost:4173`, backend
  `http://localhost:3101`): RBA's Keycloak insists on `localhost`, and the
  silent check-sso after the popup needs the app and Keycloak on the same site.
- **The owner adds `http://localhost:4173`** to the local `linked-data-explorer`
  client once, in the Keycloak admin console (Valid redirect URIs and Web
  origins), keeping what is there. Not RBA's `keycloak-add-lde-clients.sh`: it
  sets exactly one origin and would drop `http://localhost:3000`. Done by the
  owner on 15 December 2026.
- **Credentials from the shell only:** `E2E_KEYCLOAK_PASSWORD` (user
  `lde-e2e`) and `E2E_KEYCLOAK_CLIENT_SECRET` (client `lde-e2e`, for
  `e2e:deploy-fixtures`). In CI the job sets them to the realm's throwaway
  values.
- A preflight, as part 1's: the realm must answer, and the `lde-e2e` password
  grant must succeed; each failure says what to do.

## Constraints

- Keycloak must be on this machine: `E2E_KEYCLOAK_URL` (default
  `http://localhost:8080`) is refused unless its host is local, the same rule
  as `E2E_OPERATON_URL`.
- The frontend build and the backend use the same Keycloak URL: the backend
  accepts only `${KEYCLOAK_URL}/realms/ronl` as issuer
  (`auth.middleware.ts`), with `azp` in `AUTH_CLIENTS` and the role
  `lde-author`.
- The author deploy uses its own decision key (`E2E_AuthorDeploy_Check`),
  never part 1's `E2E_TestDeploy_Check`: an untenanted copy of that key would
  make every later test deploy of it refused.
- Author deploys are untenanted and are not swept: on the owner's engine each
  run adds a version. Accepted.
- **`e2e:deploy-fixtures` reads one decision from a ttl-editor checkout**
  (`TTL_EDITOR_REPO`, default `../ttl-editor`). In CI the job checks out
  `open-regels/ttl-editor` at a pinned commit, read-only
  (`persist-credentials: false`). My call: a pinned commit, not a branch, so a
  ttl-editor change cannot break LDE's CI unseen; it moves by a pull request
  here.
- `SECURITY-PIPELINE.md` lists the Keycloak image and the ttl-editor checkout.

## Approaches

|                | Local sign-in                                                                  | Trade-off                                                          |
| -------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| **Chosen (A)** | The owner's RBA Keycloak; the harness on `localhost`; a one-time client update | CI and local test different login pages, which covers both         |
| Not chosen (B) | The same throwaway Keycloak as CI, started by the harness in Docker            | No realm setup, but a test run manages containers and needs Docker |

The order of #424's three parts (Operaton, Keycloak, Postgres) was agreed
before part 1.

## Non-goals

- No Postgres and no asset journeys (part 3).
- No change to the backend or the frontend.
- No TTL editor journeys; the realm only makes them possible.

## Left to the builder

- The realm file's exact content, within the goals above (exported from a
  Keycloak 23 or written by hand; checked by a CI import).
- How the popup is driven (Playwright's `popup` event) and what marks the
  signed-in state.
- The DMN for the author deploy: one decision, exact outputs.
