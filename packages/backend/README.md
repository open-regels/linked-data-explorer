# Linked Data Explorer — Backend

> Node.js/Express backend service for DMN chain orchestration and execution

This package is part of the [linked-data-explorer](../../README.md) monorepo.

Full documentation is at [iou-architectuur.open-regels.nl/linked-data-explorer](https://iou-architectuur.open-regels.nl/linked-data-explorer/).

| Section              | URL                                                                                                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend architecture | [/linked-data-explorer/developer/backend/](https://iou-architectuur.open-regels.nl/linked-data-explorer/developer/backend/)                     |
| API reference        | [/linked-data-explorer/reference/api-reference/](https://iou-architectuur.open-regels.nl/linked-data-explorer/reference/api-reference/)         |
| Chain export         | [/linked-data-explorer/developer/chain-export/](https://iou-architectuur.open-regels.nl/linked-data-explorer/developer/chain-export/)           |
| Local development    | [/linked-data-explorer/developer/local-development/](https://iou-architectuur.open-regels.nl/linked-data-explorer/developer/local-development/) |
| Deployment           | [/linked-data-explorer/developer/deployment/](https://iou-architectuur.open-regels.nl/linked-data-explorer/developer/deployment/)               |

## Running in CI

A CI job can start the built backend with only an Operaton engine
([#422](https://github.com/open-regels/linked-data-explorer/issues/422)); the
E2E jobs build on this ([#423](https://github.com/open-regels/linked-data-explorer/issues/423),
[#425](https://github.com/open-regels/linked-data-explorer/issues/425)).

```bash
npm run build -w @linked-data-explorer/backend

# Not ACC or PROD, so no Operaton or Keycloak credentials are required,
# and lde-e2e stays in the default AUTH_CLIENTS. The TriplyDB is made up and
# nothing reaches it, so the read target answers.
DEPLOYMENT_ENV=dev \
HOST=127.0.0.1 PORT=3001 \
OPERATON_BASE_URL=http://localhost:8081/engine-rest \
TRIPLYDB_ENDPOINT=https://triplydb.invalid/sparql \
TRIPLYDB_BASE_URL=https://api.triplydb.invalid \
TRIPLYDB_ACCOUNT=e2e-account \
TRIPLYDB_ALLOWED_HOSTS=api.triplydb.invalid \
TEST_DEPLOY_ENABLED=true \
CORS_ORIGIN=http://localhost:3000 \
npm start -w @linked-data-explorer/backend
```

- **A local `packages/backend/.env` changes this.** The backend loads it at
  start-up (dotenv), and it fills every variable the block above leaves unset,
  such as `DATABASE_URL` and the Operaton credentials. A CI checkout has none;
  to try the CI environment locally, move `.env` aside first.
- **Wait on `GET /v1/health/ready`.** It answers 200 once the backend serves
  requests (after its migrations) and calls nothing else. Wait on the engine
  separately, on `/engine-rest/version`.
- **`GET /v1/health` reports `degraded` here, by design:** it checks TriplyDB and
  Operaton, and the CI `TRIPLYDB_ENDPOINT` is a placeholder. TriplyDB views are
  not tested in CI. It answers 503 only while Operaton is unreachable. `services.triplydb.endpoints` names each probed TriplyDB
  endpoint (`default`, or with a read target `dmnDiscovery`, `ronl` and
  `facts`) with its own `status`, `latency` and `url`; `services.triplydb.status`
  is `down` when any of them is, which makes the overall `status`
  `degraded` but leaves the HTTP code at 200 (only Operaton down gives 503), so
  the deploy gates keep passing. The ACC and production deploys read the
  endpoints and warn about each one that is down.
- **Operaton:** an engine with authentication off; leave `OPERATON_USERNAME`
  and `OPERATON_PASSWORD` unset.
- **`HOST`:** `127.0.0.1` on the runner; `0.0.0.0` when another container must
  reach the backend.
- **`CORS_ORIGIN`:** the frontend's origin in the job.
- **`DATABASE_URL`:** leave it unset unless PostgreSQL runs in the job. Set
  and unreachable, the backend logs `[DB] Database migrations failed; stopping`
  and exits with code 1.
- **`KEYCLOAK_URL`:** unset until the job starts a Keycloak
  ([#424](https://github.com/open-regels/linked-data-explorer/issues/424));
  signed out, `TEST_DEPLOY_ENABLED=true` allows anonymous deploys to tenant
  `TestOnly`.
