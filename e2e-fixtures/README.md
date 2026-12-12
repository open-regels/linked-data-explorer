# e2e-fixtures

The bundles the RBA E2E suite runs against. `manifest.json` lists them: the
shared decisions, and the processes per tenant.

## Adding a bundle

Add the files here and a `manifest.json` entry. After the next ACC backend
deploy the bundle is on ACC's engine: the ACC backend checks the engine at
start-up and every 15 minutes, and deploys whatever is out of step. Design:
`docs/superpowers/specs/2026-12-08-acc-e2e-fixtures-sync-design.md`.

`/v1/health` shows the state under `e2eFixtures`.

A bundle that is not in this folder is a manual deploy in the LDE Modeler.

## Local engine

Run `node scripts/deploy-e2e-fixtures.mjs` (or `npm run e2e:deploy-fixtures`) from
the repository root. It deploys through the LDE backend to the engine that
backend is configured for; see the header of the script for the settings.
