# LDE stack for CI

A composite action that starts an LDE stack on the runner (#425), for
journeys in this repository and in others (the TTL editor, ttl-editor#305;
later RBA, ronl-business-api#265):

| Service     | Image (by digest)                        | Address                               | When               |
| ----------- | ---------------------------------------- | ------------------------------------- | ------------------ |
| Operaton    | `ghcr.io/open-regels/operaton:2.1.5`     | `http://localhost:8081/engine-rest`   | always             |
| Keycloak    | `quay.io/keycloak/keycloak:23.0`         | `http://localhost:8080`, realm `ronl` | always             |
| Postgres    | `ghcr.io/open-regels/postgres:16-alpine` | `localhost:5432`, database `lde_e2e`  | `postgres: 'true'` |
| LDE backend | `backend-image`, pinned by digest        | `http://localhost:3001`               | `backend: 'true'`  |

The digests are the ones `ronl-business-api`'s `docker-compose.yml` runs.
Nothing reaches a shared service: everything listens on the runner.

## Use

Pin it by commit SHA, as every action is pinned:

```yaml
- id: lde
  uses: open-regels/linked-data-explorer/.github/actions/lde-stack@<commit sha>
  with:
    origins: http://localhost:5173
    postgres: "true"
    backend: "true"
- run: npm run test:e2e
  env:
    LDE_URL: ${{ steps.lde.outputs.backend-url }}
    KEYCLOAK_URL: ${{ steps.lde.outputs.keycloak-url }}
    E2E_PASSWORD: ${{ steps.lde.outputs.e2e-password }}
```

The backend is the image `backend-image` names, by default the stable release
that the commit pins: the same `ghcr.io/open-regels/lde-backend:<version>@sha256:<digest>`
as `LDE_BACKEND_IMAGE` in `deploy/compose/.env.example`, moved together at each
release. Moving to a newer LDE is a pull request in the consumer that moves the
SHA. To test against unreleased work, name an `acc` build, by digest:

```yaml
with:
  backend: "true"
  backend-image: ghcr.io/open-regels/lde-backend:sha-<commit>@sha256:<digest>
```

`docker buildx imagetools inspect ghcr.io/open-regels/lde-backend:sha-<commit>`
shows the digest. A tag without a digest, or another image, is refused.

## Inputs

| Input           | Default                                                             | Meaning                                                                                                         |
| --------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `origins`       | `http://localhost:4173,http://localhost:3000,http://localhost:4174` | The app origins Keycloak's public clients accept, and the backend's CORS list: `http://host:port`, no path      |
| `realm`         | `""`                                                                | A consumer's realm export, as a path in its workspace: see [A consumer's realm](#a-consumers-realm)             |
| `themes`        | `""`                                                                | A consumer's Keycloak themes folder, as a path in its workspace: see [A consumer's themes](#a-consumers-themes) |
| `postgres`      | `false`                                                             | Start Postgres                                                                                                  |
| `backend`       | `false`                                                             | Start the backend from `backend-image`, as the container `lde-backend`                                          |
| `backend-port`  | `3001`                                                              | The backend's port                                                                                              |
| `operaton-port` | `8081`                                                              | Operaton's host port                                                                                            |

`postgres` and `backend` take exactly `true` or `false`; anything else is
refused. Keycloak stays on 8080 (the realm's token issuer is
`http://localhost:8080/realms/ronl`) and Postgres on 5432.

## A consumer's realm

A consumer whose app needs its own realm passes it as `realm`, a path in the
consumer's workspace, for example `realm: config/keycloak/ronl-realm.json` (the
RONL Business API's E2E gate, ronl-business-api#265). Keycloak then imports
that realm with this repository's CI parts added, read from
`packages/e2e/keycloak/ronl-ci-realm.json`: the clients
`linked-data-explorer`, `ttl-editor` and `lde-e2e`, the realm role
`lde-author` and the user `lde-e2e`. The outputs `e2e-username`,
`e2e-password` and `e2e-client-secret` are the same as without it.

Each added client carries three protocol mappers (`client-mappers.json`):
realm roles to `realm_access.roles`, the username to `preferred_username`, the
full name to `name`. A realm that defines its own client scopes gets none of
Keycloak's default ones, and without these mappers `lde-e2e`'s tokens would
carry no `lde-author`. The consumer's own clients are not changed, except
that `origins` applies to every public client, theirs included.

The step refuses, naming the cause, a file it cannot read or that is not
JSON, a realm not named `ronl`, and a realm that already has one of the
clients, the role or the user it adds.

## A consumer's themes

A consumer whose realm selects its own login theme passes its themes folder as
`themes`, a path in its workspace holding one folder per theme, for example
`themes: keycloak-themes` (the RONL Business API's E2E gate, whose
accessibility scans cover its login pages, ronl-business-api#265). It is
mounted read-only as `/opt/keycloak/themes`; the realm selects the theme with
`loginTheme`. A folder that does not exist is refused by name. Without it,
Keycloak serves its own themes.

## Outputs

`backend-url`, `operaton-url`, `keycloak-url`, `database-url` (empty when not
started), `e2e-username`, `e2e-password`, `e2e-client-secret`, `backend-log`
(the backend's log file).

The account `lde-e2e` has the realm role `lde-author`. Its password and the
client `lde-e2e`'s secret come from `packages/e2e/keycloak/ronl-ci-realm.json`:
throwaway values, CI-only, not secrets. They open nothing outside the job.

## What it costs

Measured on LDE's own CI (#434): the services alone, 44 s; with
`backend: 'true'`, 56 s in all when the backend was still built from source.
Keycloak's realm import is the slowest part; the backend image is pulled
while it runs.

## Reaching the backend

The backend listens on `127.0.0.1:<backend-port>` only: a browser, `curl` or
Node on the runner reaches it at `backend-url`; a consumer's own containers do
not, unless they run on the host network too. Its CORS list is `origins`, so an
app served on one of those origins can call it directly. It runs in a
container, so the job's `env:` does not reach it: it sees only the settings in
`backend-env.json`, the per-run ones the action sets (port, origins, Keycloak,
Operaton, database) and the image's own defaults. The services take ports 8080 (Keycloak) and 5432
(Postgres): do not run a service of your own on them.

## Consumers' journeys in LDE's own CI

A consumer pins the stable backend, so an LDE change that breaks it would show
only when the consumer moves its pin. LDE's CI therefore also runs the TTL
editor's journeys against each pull request's own backend (job `TTL editor
journeys`, #460), with the editor at a pinned commit.

## When it fails

Each service has a bounded wait (Operaton 120 s, Keycloak 180 s, Postgres
60 s, the backend 120 s); a timeout names the service and prints its log. For a
failure later in the job, print the logs in a failure step:

```yaml
- if: ${{ failure() }}
  env:
    BACKEND_LOG: ${{ steps.lde.outputs.backend-log }}
  run: |
    [ -n "$BACKEND_LOG" ] && tail -200 "$BACKEND_LOG"
    for c in lde-keycloak lde-operaton lde-postgres; do docker logs --tail 100 "$c" 2>&1 || true; done
```

To end the stack before a later step (a deploy, say), remove all four
containers; the backend is the container `lde-backend`, not a process:

```yaml
- if: ${{ always() }}
  run: docker rm -f lde-backend lde-keycloak lde-operaton lde-postgres > /dev/null 2>&1 || true
```
