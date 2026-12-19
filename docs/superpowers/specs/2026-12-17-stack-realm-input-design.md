# The stack action takes a consumer's realm (RBA #265)

## Intent

The RONL Business API's E2E gate (open-regels/ronl-business-api#265) runs on
this repository's stack action (`.github/actions/lde-stack`, #425). Its
journeys need RBA's own realm (`config/keycloak/ronl-realm.json`: the
`ronl-business-api` client, 61 realm roles, 34 test users), while the fixture
bundle is deployed through the LDE backend with an `lde-e2e` token. Both
realms are named `ronl`. Decided on RBA #265 (17 December 2026): one realm,
with RBA's as the base and LDE's CI parts added, as local development already
does (RBA's `scripts/keycloak-add-lde-clients.sh --with-e2e`) and as
production has it.

## Goals

- A new optional input, `realm`: a path, relative to the consumer's
  workspace, to a realm export named `ronl`.
- **Without it,** the action imports `packages/e2e/keycloak/ronl-ci-realm.json`
  exactly as now. The TTL editor's and this repository's jobs are unaffected.
- **With it,** the action imports the consumer's realm with LDE's CI parts
  added, read from `ronl-ci-realm.json` at run time so they cannot drift from
  it:
  - the clients `linked-data-explorer`, `ttl-editor` and `lde-e2e`;
  - the realm role `lde-author`;
  - the user `lde-e2e`.
- Each added client also carries three protocol mappers, `realm_roles`
  (`realm_access.roles`), `username` (`preferred_username`) and `full name`
  (`name`). The LDE backend reads those three claims. A consumer realm may
  define its own client scopes, and then Keycloak does not create its default
  ones: RBA's realm offers only `openid`, `offline_access`, `municipality` and
  `mandate`. A probe (below) showed `lde-e2e`'s token without `realm_access`
  in that case. The mappers are the ones RBA's local script puts on the same
  clients (`scripts/keycloak-lde-clients.json`), committed here as
  `.github/actions/lde-stack/client-mappers.json`.
- `origins` applies afterwards to every public client of the merged realm, as
  now. For RBA that includes `ronl-business-api`, whose committed redirect
  URIs name the ACC hosts.
- **Refusals,** each naming what is wrong, before Keycloak starts:
  - the file is missing or is not JSON;
  - its `realm` is not `ronl`;
  - it already has a client, a realm role or a user that LDE's CI parts add.

  A collision means the consumer's realm has drifted towards LDE's; replacing
  or skipping either side would hide that.

- The `lde-e2e` credentials the action outputs are read from
  `ronl-ci-realm.json` as now, so they are the same in both modes.
- The action's README documents `realm`.

## Non-goals

- RBA's side of #265: its Redis, Postgres, backend, frontend and the gate.
- Any change to the CI realm itself, or to tokens in the mode without `realm`.
- Running the `realm` mode in this repository's CI. RBA's gate is its first
  user; the probe below and the support tests stand in until then.

## Anti-goals

- A consumer that passes nothing sees any difference.
- A merged realm in which LDE's tokens lack `realm_access.roles`: deploys
  would be refused as unauthorised, a failure far from its cause.

## Approaches

- **Chosen: merge into the consumer's realm, with the mappers on LDE's
  clients only.** It touches nothing of the consumer's realm except the
  origins, as the owner decided on #265.
- Add Keycloak's default client scopes (`roles`, `profile`) to the merged
  realm: this changes the consumer's own clients' tokens too.
- Put the mappers in `ronl-ci-realm.json` itself: this changes the tokens of
  the mode without `realm`, next to the default scopes that already carry
  those claims.

## The probe (17 December 2026)

RBA's realm with LDE's three clients, role and user appended, imported into
`quay.io/keycloak/keycloak:23.0` (the action's pin) on a throwaway port, and
a password grant for `lde-e2e`:

- without the mappers: no `realm_access`, `preferred_username` or `name` in
  the access token;
- with them: `realm_access.roles` holds `lde-author`, `preferred_username` is
  `lde-e2e`, `name` is `E2E Author`.

## How

- `realm-origins.mjs` gains `withLdeParts(base, ci, mappers)`, which returns
  a merged copy and throws the refusals above. Its CLI takes an optional
  `--base <path>`; the action passes `inputs.realm`, resolved against
  `GITHUB_WORKSPACE`, when it is set. `realm-origins.d.mts` gets the type.
- Tests in `packages/e2e/support/stack-action.test.ts`:
  - the merge adds exactly the CI realm's clients, role and user, the
    clients with the three mappers;
  - the consumer's clients, roles, users, client scopes and identity
    providers are unchanged;
  - each collision, a realm not named `ronl` and a missing file are refused;
  - `origins` applies to the merged public clients, the consumer's included;
  - the action passes `realm` to the script only when set.

## Left to the builder

The exact CLI argument order and messages, the fixture realm in the tests,
and the README wording.
