# Linked Data Explorer

This repository contains the **source code** for the Linked Data Explorer. Full documentation is maintained separately in the [iou-architectuur](https://git.open-regels.nl/showcases/iou-architectuur) repository and published at **[iou-architectuur.open-regels.nl/linked-data-explorer](https://iou-architectuur.open-regels.nl/linked-data-explorer/)**.

---

[![Deployed on Azure Static Web Apps](https://img.shields.io/badge/Azure-Static_Web_Apps-blue?logo=microsoft-azure)](https://linkeddata.open-regels.nl)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue?logo=typescript)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19.2-61dafb?logo=react)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-6.2-646cff?logo=vite)](https://vitejs.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=node.js)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-4.18-000000?logo=express)](https://expressjs.com/)
![License](https://img.shields.io/badge/License-EUPL--1.2-yellow.svg)

🌐 **Production:** [linkeddata.open-regels.nl](https://linkeddata.open-regels.nl)  
🧪 **Acceptance:** [acc.linkeddata.open-regels.nl](https://acc.linkeddata.open-regels.nl)

---

## What is the Linked Data Explorer?

The **Linked Data Explorer** is a web application for discovering, composing, and executing DMN decision model chains from Dutch government knowledge graphs. It is built as part of the **Regels Overheid Nederland (RONL)** initiative and connects directly to TriplyDB knowledge graphs and the Operaton DMN execution engine.

---

## What it does

The Linked Data Explorer lets you work with government decision models end-to-end — from discovery to execution:

- **Discover** available DMN decision models published to TriplyDB by government agencies
- **Build chains** by drag-and-drop, connecting DMN outputs to DMN inputs across agency boundaries
- **Execute chains** sequentially or as unified DRDs, with automatic variable orchestration
- **Query** any SPARQL endpoint with syntax highlighting and interactive graph visualisation
- **Model processes** with a BPMN 2.0 editor that links directly to DMN decision models
- **Track governance** status: see which DMNs have been validated by competent authorities
- **Discover vendor implementations** of reference decision models

---

## Ecosystem position

The Linked Data Explorer is one of three components in the RONL ecosystem:
```mermaid
graph TB
    CPSV[CPSV Editor<br/>cpsv-editor.open-regels.nl]
    LDE[Linked Data Explorer<br/>linkeddata.open-regels.nl]
    BACKEND[Shared Backend<br/>backend.linkeddata.open-regels.nl]
    TRIPLY[TriplyDB<br/>Knowledge Graph]
    OPERATON[Operaton<br/>DMN Engine]

    CPSV -->|publishes TTL + DMN| TRIPLY
    LDE -->|discovers DMNs via SPARQL| TRIPLY
    LDE -->|executes decisions via REST| OPERATON
    LDE -->|API calls| BACKEND
    BACKEND -->|SPARQL| TRIPLY
    BACKEND -->|REST| OPERATON
```

The **CPSV Editor** produces the data — government service definitions and DMN decision models published as Linked Data to TriplyDB. The **Linked Data Explorer** consumes that data — discovering, chaining, and executing those decisions. The **Shared Backend** handles orchestration logic that both applications depend on.

---

## Environments and deployment

| | Frontend | Backend |
|---|---|---|
| **Production** | [linkeddata.open-regels.nl](https://linkeddata.open-regels.nl) | [backend.linkeddata.open-regels.nl](https://backend.linkeddata.open-regels.nl) |
| **Acceptance** | [acc.linkeddata.open-regels.nl](https://acc.linkeddata.open-regels.nl) | [acc.backend.linkeddata.open-regels.nl](https://acc.backend.linkeddata.open-regels.nl) |
| **Branch** | `main` / `acc` | `main` / `acc` |
| **Platform** | Azure Static Web Apps | Azure App Service (Linux, Node.js 22) |

The frontend reads its backend, Keycloak, CPSV Editor and Operaton URLs at runtime from `config.js`, which Vite writes from the `.env.<mode>` files: `VITE_BACKEND_URL`, `VITE_KEYCLOAK_URL`, `VITE_CPSV_EDITOR_URL` and `VITE_OPERATON_URL`, plus the optional `VITE_KEYCLOAK_REALM` and `VITE_KEYCLOAK_CLIENT_ID`. There are no localhost fallbacks: a missing setting stops the build or shows a notice in the page. A container sets the same names without the `VITE_` prefix. `VITE_API_BASE_URL` was renamed to `VITE_BACKEND_URL`; Vite refuses to start while the old name is still set.

### Container images

Besides the Azure deployments, every push to `acc` and `main` publishes two
container images (`linux/amd64`), built by `.github/workflows/images.yml`:

- `ghcr.io/open-regels/lde-backend`: the backend API;
- `ghcr.io/open-regels/lde-frontend`: the explorer, served by a small Node server.

They are for organisations that run the Linked Data Explorer themselves. They are
not what our own tiers deploy: those stay on Azure. Both run as a non-root user
and listen on port 8080. Neither contains a secret, and none of our tier
hostnames is configured in either image; every setting arrives through the
environment at start-up.

To run them, with the TTL editor, start from the compose stack in
[`deploy/compose/`](deploy/compose/) and the
[organisation guide](docs/organisation-guide.md). The same stack runs the RONL
Business API's two images, `ghcr.io/open-regels/rba-backend` and
`ghcr.io/open-regels/rba-frontend`, when its opt-in profile `rba` is switched on;
those images are built and documented in the `open-regels/ronl-business-api`
repository (`docs/container-images.md`).

Tags, the same for both images:

- `sha-<full commit sha>` for each published commit (with quick successive pushes
  an intermediate commit may be skipped; the tier tag always ends on the branch
  head);
- `acc` on a push to `acc`, `stable` on a push to `main`;
- `<version>` (the root `package.json` version, such as `2026.12.5`) on a push to
  `main`, only when that tag does not exist yet. A version tag never moves.

The label `org.opencontainers.image.version` reads `<version>` on `main` and
`<version>-acc.<7-character sha>` on `acc`. The images also carry the
`org.opencontainers.image.revision` (the commit), `source` and `licenses`
(`EUPL-1.2`) labels.

#### `lde-frontend`

At start-up the container writes `config.js` from these variables (the settings in
`packages/frontend/runtime-config.json`, without the `VITE_` prefix). It refuses to
start while a required setting is missing or is not a valid URL, and names the
setting.

| Variable             | Default                | Meaning                                  |
| -------------------- | ---------------------- | ---------------------------------------- |
| `BACKEND_URL`        | required               | Base URL of the LDE backend              |
| `KEYCLOAK_URL`       | required               | Base URL of the Keycloak server          |
| `CPSV_EDITOR_URL`    | required               | Base URL of the CPSV Editor (TTL editor) |
| `OPERATON_URL`       | required               | Base URL of Operaton, for Cockpit links  |
| `KEYCLOAK_REALM`     | `ronl`                 | Keycloak realm                           |
| `KEYCLOAK_CLIENT_ID` | `linked-data-explorer` | Keycloak client of the explorer          |

It sends the same report-only Content-Security-Policy as the Azure frontends,
built from `BACKEND_URL` and `KEYCLOAK_URL`. Violation reports go to the backend,
at `<BACKEND_URL origin>/v1/csp-reports`; that is not a setting.

```
docker run --rm -p 8080:8080 \
  -e BACKEND_URL=https://lde-backend.example.org \
  -e KEYCLOAK_URL=https://keycloak.example.org \
  -e CPSV_EDITOR_URL=https://ttl-editor.example.org \
  -e OPERATON_URL=https://operaton.example.org \
  ghcr.io/open-regels/lde-frontend:stable
```

#### `lde-backend`

The image sets `NODE_ENV=production`, `PORT=8080` and `HOST=0.0.0.0`. With
`NODE_ENV=production` the backend treats itself as a production tier unless
`DEPLOYMENT_ENV` names another:

- **Production (the default) and `DEPLOYMENT_ENV=acc`:** it refuses to start
  without the Operaton credentials and `KEYCLOAK_URL`.
- **Production only:** the `lde-e2e` test client is not trusted; on `acc` it is.
- **`DEPLOYMENT_ENV=dev`:** drops both requirements. For local use only.

The settings, as in `packages/backend/.env.example`:

| Variable                                  | Default                             | Meaning                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                            | unset: asset storage off            | PostgreSQL for BPMN, forms and documents. Migrations run at start-up; a failed migration stops the container, and says why                                                                                                                                                                                                                                   |
| `TRIPLYDB_ENDPOINT` or `TRIPLYDB_ACCOUNT` | one is required                     | The explorer's default SPARQL endpoint, or the TriplyDB account it is derived from                                                                                                                                                                                                                                                                           |
| `TRIPLYDB_BASE_URL`                       | `https://api.open-regels.triply.cc` | The TriplyDB this backend reads from and publishes to                                                                                                                                                                                                                                                                                                        |
| `TRIPLYDB_ALLOWED_HOSTS`                  | `api.open-regels.triply.cc`         | Hosts a TriplyDB call carrying a caller's token may reach; set it with your own `TRIPLYDB_BASE_URL`                                                                                                                                                                                                                                                          |
| `TRIPLYDB_API_TOKEN`                      | unset: publishing answers 503       | Token for publishing to TriplyDB; publishing also needs `TRIPLYDB_ACCOUNT`                                                                                                                                                                                                                                                                                   |
| `OPERATON_BASE_URL`                       | required                            | The Operaton engine's REST API, such as `https://operaton.example.org/engine-rest`                                                                                                                                                                                                                                                                           |
| `OPERATON_USERNAME`, `OPERATON_PASSWORD`  | required                            | The engine's service account                                                                                                                                                                                                                                                                                                                                 |
| `KEYCLOAK_URL`                            | required                            | Keycloak that signs the tokens for the state-changing routes                                                                                                                                                                                                                                                                                                 |
| `KEYCLOAK_REALM`                          | `ronl`                              | Keycloak realm                                                                                                                                                                                                                                                                                                                                               |
| `AUTH_CLIENTS`                            | `linked-data-explorer,ttl-editor`   | Clients whose tokens are accepted (production default)                                                                                                                                                                                                                                                                                                       |
| `CORS_ORIGIN`                             | `http://localhost:3000`             | Comma-separated origins allowed to call the API: set it to your frontend's origin                                                                                                                                                                                                                                                                            |
| `PUBLIC_URL`                              | unset: the request's own origin     | Where the backend is reached from outside, for the `servers` of the OpenAPI documents. An origin: `http` or `https`, no path, query or fragment; the backend refuses to start otherwise. Required behind a reverse proxy that does not pass the original `Host` and `X-Forwarded-Proto` (such as nginx with its default `proxy_set_header Host $proxy_host`) |
| `DEPLOYMENT_ENV`                          | from `NODE_ENV`: `PROD`             | The tier label on the root page and `/v1/health`                                                                                                                                                                                                                                                                                                             |
| `DSO_API_KEY`, `DSO_API_KEY_PROD`         | unset                               | Keys for the DSO APIs                                                                                                                                                                                                                                                                                                                                        |

`TEST_DEPLOY_ENABLED` stays unset in production. `/v1/health/ready` answers 200 once
the backend serves; `/v1/health` also reports the upstream services, the built commit
and the version of the backend package (`packages/backend/package.json`). The
image tags and labels follow the root release version instead, so after a
frontend-only release the two differ.

```
docker run --rm -p 8081:8080 \
  -e DATABASE_URL=postgresql://lde:secret@db.example.org:5432/lde \
  -e TRIPLYDB_ACCOUNT=example \
  -e OPERATON_BASE_URL=https://operaton.example.org/engine-rest \
  -e OPERATON_USERNAME=lde -e OPERATON_PASSWORD=secret \
  -e KEYCLOAK_URL=https://keycloak.example.org \
  -e CORS_ORIGIN=https://lde.example.org \
  -e PUBLIC_URL=https://lde-backend.example.org \
  ghcr.io/open-regels/lde-backend:stable
```

#### Verifying and publishing

Each pushed image carries an SBOM and a signed build-provenance attestation.
Verify an image by its digest:

```
gh attestation verify oci://ghcr.io/open-regels/lde-backend@sha256:<digest> --owner open-regels
gh attestation verify oci://ghcr.io/open-regels/lde-frontend@sha256:<digest> --owner open-regels
```

A package first pushed by the workflow is private. After the first push to `acc`,
an organisation admin sets `lde-backend` and `lde-frontend` to public in the
`open-regels` package settings, and links each to this repository if GitHub has
not. Until then the images cannot be pulled without credentials.

If a publish on `main` fails after the `<version>` tag was pushed (for example at
the attestation step), a re-run will not move or re-attest that tag: publish a new
version instead.

---

## Technology stack

| Layer | Technology | Version |
|---|---|---|
| Frontend framework | React | 19.2.3 |
| Language | TypeScript | 5.8.x |
| Build tool | Vite | 6.2.x |
| Graph visualisation | D3.js | 7.9.x |
| BPMN editor | bpmn-js | 18.12.0 |
| Drag-and-drop | dnd-kit | 6.x / 10.x |
| Backend framework | Node.js + Express | 22 / 4.18.x |
| DMN engine | Operaton | — |
| Knowledge graph | TriplyDB | — |
| Package structure | npm workspaces | monorepo |

---

## Repository structure
```
linked-data-explorer/
├── packages/
│   ├── frontend/                   # React TypeScript SPA
│   │   ├── src/
│   │   │   ├── components/
│   │   │   │   ├── ChainBuilder/   # DMN chain builder (main feature)
│   │   │   │   ├── BpmnModeler/    # BPMN 2.0 process editor
│   │   │   │   ├── GraphView.tsx   # D3.js SPARQL graph visualisation
│   │   │   │   ├── ResultsTable.tsx
│   │   │   │   └── Changelog.tsx
│   │   │   ├── services/
│   │   │   │   ├── sparqlService.ts
│   │   │   │   └── templateService.ts
│   │   │   ├── utils/
│   │   │   │   └── exportService.ts
│   │   │   ├── types/
│   │   │   ├── changelog.json
│   │   │   └── tutorial.json
│   │   ├── .env.development
│   │   ├── .env.acceptance
│   │   └── .env.production
│   │
│   ├── backend/                    # Node.js/Express orchestration API
│   │   ├── src/
│   │   │   ├── routes/             # /v1/dmns, /v1/chains, /v1/health
│   │   │   ├── services/           # SPARQL, Operaton, orchestration
│   │   │   ├── middleware/
│   │   │   └── utils/
│   │   └── .env.example
│   │
│   ├── ropa-site/                  # Public ROPA register (static, no build step)
│   └── dso-map-site/               # Public DSO quality map (Vite, TypeScript, OpenLayers)
│
├── examples/ttl/                   # Test DMN data (6 models)
├── .github/workflows/              # CI/CD pipelines (acc + production)
└── package.json                    # Workspace root
```

---

## Running the public ROPA site locally

`packages/ropa-site` is a static page that reads `GET /v1/ropa/public` from a backend chosen by the hostname it is served on. **Serve it on localhost; do not open `index.html` as a file.** Opened from disk, the page has no hostname and talks to the **production** backend.

With the LDE backend running on port 3001:

```bash
cd packages/ropa-site
npx serve . -l 5500
```

Then open `http://localhost:5500`. The page calls `http://localhost:3001`. Port 5500 is used because the LDE frontend already takes 3000. See [`packages/ropa-site/README.md`](packages/ropa-site/README.md) for the hostname-to-backend table and deployment.

---

## Running the DSO quality map locally

With the LDE backend running on port 3001:

```bash
npm run dev --workspace=packages/dso-map-site
```

Then open `http://localhost:5501`. See [`packages/dso-map-site/README.md`](packages/dso-map-site/README.md), and [`docs/dso-map.md`](docs/dso-map.md) for the nightly batch that fills it.

---

## Adding or changing a backend route

The backend's API is a published contract, not just its code: `packages/backend/openapi/openapi.yaml` describes every `/v1` route, and a gate (`src/openapi/coverage.test.ts`) fails `npm test` when a served operation is undocumented or a documented one is not served. Adding or changing a route means:

1. Document the operation in `packages/backend/openapi/openapi.yaml` — path, parameters, request and response bodies, and every status it can answer.
2. Add an `expectToMatchOperation` assertion per documented status to the route's test file, so a response that drifts from its schema fails the test that touches it.
3. If the handler genuinely cannot answer `400` (there is no invalid input for it to reject), add a narrowly scoped override to `openapi/.spectral.yaml` with a reason a reviewer can check, rather than documenting a status the handler never returns.
4. Run `npm run test:contract --workspace=packages/backend` and `npm run lint:openapi --workspace=packages/backend` before opening a pull request.

`npm run test:contract --workspace=packages/backend` runs the coverage gate together with every `expectToMatchOperation` assertion across the route tests — the one command that answers "does the code still match its description?" A narrower `npm run test:openapi-coverage --workspace=packages/backend` runs only `src/openapi` — the served-vs-documented coverage gate and the document's own tests (that the YAML parses, builds and is internally consistent); it is fast, but validates no route's actual response.

---

## Documentation

Full documentation is at [iou-architectuur.open-regels.nl/linked-data-explorer](https://iou-architectuur.open-regels.nl/linked-data-explorer/).

| Section | URL |
|---|---|
| Getting started | [/linked-data-explorer/user-guide/getting-started/](https://iou-architectuur.open-regels.nl/linked-data-explorer/user-guide/getting-started/) |
| Local development | [/linked-data-explorer/developer/local-development/](https://iou-architectuur.open-regels.nl/linked-data-explorer/developer/local-development/) |
| Architecture | [/linked-data-explorer/developer/architecture/](https://iou-architectuur.open-regels.nl/linked-data-explorer/developer/architecture/) |
| API reference | [/linked-data-explorer/reference/api-reference/](https://iou-architectuur.open-regels.nl/linked-data-explorer/reference/api-reference/) |
| Changelog & roadmap | [/linked-data-explorer/developer/changelog-roadmap/](https://iou-architectuur.open-regels.nl/linked-data-explorer/developer/changelog-roadmap/) |

---

## Licence

[EUPL-1.2](./LICENSE)