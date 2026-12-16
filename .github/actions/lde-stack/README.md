# LDE stack for CI

A composite action that starts an LDE stack on the runner (#425), for
journeys in this repository and in others (the TTL editor, ttl-editor#305;
later RBA, ronl-business-api#265):

| Service     | Image (by digest)                          | Address                               | When               |
| ----------- | ------------------------------------------ | ------------------------------------- | ------------------ |
| Operaton    | `mirror.gcr.io/operaton/operaton:2.1.5`    | `http://localhost:8081/engine-rest`   | always             |
| Keycloak    | `quay.io/keycloak/keycloak:23.0`           | `http://localhost:8080`, realm `ronl` | always             |
| Postgres    | `mirror.gcr.io/library/postgres:16-alpine` | `localhost:5432`, database `lde_e2e`  | `postgres: 'true'` |
| LDE backend | built from this action's commit            | `http://localhost:3001`               | `backend: 'true'`  |

The digests are the ones `ronl-business-api`'s `docker-compose.yml` runs.
Nothing reaches a shared service: everything listens on the runner.

## Use

Pin it by commit SHA, as every action is pinned:

```yaml
- uses: actions/setup-node@<sha> # vX — Node 24, needed for backend: 'true'
  with:
    node-version: 24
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

The commit is also the backend's version: the action builds the backend from
the repository at that commit. Moving to a newer LDE is a pull request in the
consumer that moves the SHA.

## Inputs

| Input           | Default                                                             | Meaning                                                                                                    |
| --------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `origins`       | `http://localhost:4173,http://localhost:3000,http://localhost:4174` | The app origins Keycloak's public clients accept, and the backend's CORS list: `http://host:port`, no path |
| `postgres`      | `false`                                                             | Start Postgres                                                                                             |
| `backend`       | `false`                                                             | Build and start the backend; needs Node 24 on the PATH                                                     |
| `backend-port`  | `3001`                                                              | The backend's port                                                                                         |
| `operaton-port` | `8081`                                                              | Operaton's host port                                                                                       |

`postgres` and `backend` take exactly `true` or `false`; anything else is
refused. Keycloak stays on 8080 (the realm's token issuer is
`http://localhost:8080/realms/ronl`) and Postgres on 5432.

## Outputs

`backend-url`, `operaton-url`, `keycloak-url`, `database-url` (empty when not
started), `e2e-username`, `e2e-password`, `e2e-client-secret`, `backend-log`
(the backend's log file).

The account `lde-e2e` has the realm role `lde-author`. Its password and the
client `lde-e2e`'s secret come from `packages/e2e/keycloak/ronl-ci-realm.json`:
throwaway values, CI-only, not secrets. They open nothing outside the job.

## What it costs

Measured on LDE's own CI (#434): the services alone, 44 s; with
`backend: 'true'`, 56 s in all. Keycloak's realm import is the slowest part;
`npm ci` and the backend build run while the containers boot.

## Reaching the backend

The backend listens on `127.0.0.1:<backend-port>` only: a browser, `curl` or
Node on the runner reaches it at `backend-url`; a consumer's own containers do
not. Its CORS list is `origins`, so an app served on one of those origins can
call it directly. It inherits the job's environment apart from the settings
the action sets, so leave settings such as `KEYCLOAK_REALM` or `LOG_LEVEL` out
of the job's `env:`. The services take ports 8080 (Keycloak) and 5432
(Postgres): do not run a service of your own on them.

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

## Later

When `ghcr.io/open-regels/lde-backend` is published, the action starts that
image by digest instead of building the backend.
