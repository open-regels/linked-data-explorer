# ACC keeps its Operaton engine in step with `e2e-fixtures/`

Date: 8 December 2026. Status: design, for approval.

## Intent

After a deploy to ACC, the Operaton engine ACC uses must hold the versions of
everything in `e2e-fixtures/` that the deployed code carries. Today that depends
on someone deploying the bundles by hand, and it has already gone wrong: the RIP
R2.1 eDOCS step (`4f04bc5`) reached ACC without its process reaching the engine.

The requirement is **by design**: the running ACC build brings its own fixtures
and puts them on the engine itself. Nobody has to remember a step, and no
workflow can skip one.

`e2e-fixtures/` becomes the list of what ACC's engine carries automatically.
Adding a bundle from `examples/` to `e2e-fixtures/` (and its manifest) is how a
bundle gets onto ACC automatically. Every other bundle keeps its current route:
a manual deploy through the LDE BPMN Modeler.

## Goals

- After every ACC backend deploy, and after every restart of the ACC backend,
  the engine holds the latest content of every bundle in `e2e-fixtures/`.
- The engine is checked again periodically, so drift from a hand deploy or an
  engine reset is repaired without a new deploy.
- The result is visible: on `/v1/health`, in the log, and as a failing step in
  the ACC deploy run when the engine does not come into step.
- ronl-business-api's E2E suite (`npm run test:e2e --workspace=@ronl/frontend`)
  runs against ACC with the fixtures as its preconditions.

## Non-goals

- **Bundles outside `e2e-fixtures/`.** They stay a manual deploy in LDE.
- **PROD.** The PROD backend never syncs: the setting is absent there, and the
  production deploy package does not contain `e2e-fixtures/`.
- **Splitting the engine.** PROD gets its own Operaton instance; that is a
  separate project. This design does not depend on it and needs no change when
  it happens.
- **Decisions this repository does not ship.** The manifest's
  `sharedDecisions.external` (today `zorgtoeslag_resultaat`, owned by
  ttl-editor) is checked, not deployed.

## Anti-goals

It fails even if it technically works when:

- it deploys a new version of every bundle on every restart or check (version
  churn in the engine and in LDE's store);
- it reaches PROD's App Service or its settings;
- it deploys around LDE's own deploy path, so LDE's store and the board owner
  no longer match the engine;
- it needs a new Keycloak client, secret or GitHub secret.

## Constraints and facts

- **ACC and PROD share one engine today**: both App Services have
  `OPERATON_BASE_URL=https://operaton.open-regels.nl/engine-rest` (read
  8 December 2026; also ronl-business-api `e2e/helpers/target.ts` and
  `docs/promote-ACC-to-PROD.md` §4.4). Until PROD has its own instance, what the
  ACC sync deploys is also what PROD runs. **Accepted by the owner on
  8 December 2026**: PROD is a sandbox too, and gets its own instance.
- **The fixtures keep their labels** (decided 8 December 2026). Three shell
  processes share their key with the example ACC ran before:
  `AwbShellProcess`, `ThuisbatterijSubsidieAanvraagProcess`,
  `AwbZorgtoeslagProcess`. The fixture copies call the `…E2E` sub-processes and
  carry the "⚠️ E2E FIXTURE" annotation. After the first sync they are the
  latest version of those keys on the engine, and a manual Modeler deploy of the
  example copies is undone by the next check. That is intended: these bundles
  are there to run the E2E tests.
- `public-example-fixture-parity.test.ts` already guarantees that fixtures and
  examples differ only by those labels. RIP R2.1, R2.2 and the Heusden bundle
  are byte-identical to their examples.
- The ACC backend workflow (`azure-backend-acc.yml`) already runs on a change
  under `e2e-fixtures/**`, so a fixture change always produces an ACC deploy.
- Operaton duplicate filtering is off in LDE (`enable-duplicate-filtering=false`
  in `operaton.service.ts`): every deploy is a new version. Change detection is
  therefore this design's job.
- The App Service runs one instance (plan B2). The backend already runs one
  in-process periodic job the same way (`services/dsoMap.timer.ts`).

## Approaches

1. **A step in the ACC deploy workflow** that runs
   `scripts/deploy-e2e-fixtures.mjs` against the ACC backend after the deploy.
   Visible in the run, but needs a pipeline account in Keycloak and a GitHub
   secret, and "always" holds only for deploys through that workflow: a
   restart or engine reset in between goes unnoticed.
2. **The ACC backend syncs the fixtures itself (chosen).** The fixtures ship in
   the ACC deploy package; behind an ACC-only setting the backend compares them
   with the engine at start-up and periodically, and deploys what differs
   through its own deploy code. No new credentials; the running build always
   brings its own fixtures. The deploy workflow still fails when the sync does
   not succeed, by reading `/v1/health`.
3. **Deploy straight to Operaton's REST API** from the workflow. Dropped: it
   bypasses LDE's store and board-owner logic, which the current script was
   written to avoid.

The owner chose 2 on 8 December 2026, and B over A for the labels (keep them).

## Design

### What ships

- `azure-backend-acc.yml`, "Prepare deployment package": copy the repository's
  `e2e-fixtures/` to `deploy/e2e-fixtures/`. `azure-backend-production.yml`
  does not.
- The backend finds them at `<package root>/e2e-fixtures`, the way it finds
  `config/` and `shapes/`; in a local checkout at the repository root.

### Setting

- `E2E_FIXTURES_SYNC`: the engine address the sync is meant for, on ACC
  `https://operaton.open-regels.nl/engine-rest`. The sync runs only when it is
  set **and** equals `OPERATON_BASE_URL`; absent means off, and a value that
  differs is logged as an error and reported as `failed`. So a local `.env` with
  the setting copied cannot sync into another engine. Set on the ACC App Service
  only, by the owner (a settings write). `.env.example` documents it, empty.
  (Builder-check point; designer's call.)
- If it is on but `e2e-fixtures/manifest.json` cannot be found or read, the
  backend logs an error and reports `failed`; it does not stop the server.

### What is compared

Each **unit** gets a fingerprint: SHA-256 over the bytes of its files, in a fixed
order, with CRLF normalised to LF (so a checkout's line endings cannot cause a
redeploy). For a process unit it also covers the board owner the deploy derives
(`deriveBoardOwner`), and for every unit a `SYNC_VERSION` constant in the sync
code, raised by hand whenever the way it deploys changes (serialisation of
forms and documents, which resources go along). A change in deploy code that
alters what reaches the engine then redeploys too. (Builder-check point;
designer's call.)

- A **process unit** is one top-level manifest entry: its BPMN, its
  sub-process BPMNs, its forms and its documents, deployed in one request, as
  one Modeler action is.
- A **decision unit** is one file of `sharedDecisions.files`.

Every deploy by the sync gets the Operaton deployment name
`e2e-fixtures:<unit>:<first 12 hex of the fingerprint>`, where `<unit>` is the
process key or the decision file name. A unit is **in step** when:

- process: the latest process definition of its key under its tenant (the
  manifest's tenant directory) belongs to a deployment with exactly that name;
- decision: a deployment with exactly that name exists on the engine (any age),
  **and** every decision key that file provides has an untenanted definition.

The two rules differ on purpose:

- **Processes are strict.** Anything other than the sync's own latest
  deployment (missing, older content, or a newer hand deploy) is out of step and
  is deployed again. That is the owner's choice B: these bundles exist to run the
  E2E tests, so on this engine the fixture copy wins.
- **Decisions are deployed when the fixture itself changes or a key is
  missing**, never to undo someone else's newer version (owner's choice (ii),
  8 December 2026). Some of the same keys are published from ttl-editor or LDE
  as well; a newer version from there stays, and the E2E runs use it. A changed
  fixture file has a new fingerprint, has never been deployed under that name,
  and is deployed once.

A unit already in step is not touched, so a restart deploys nothing.

External decisions are only checked: the latest untenanted definition must
exist. If it does not, the result is `failed` with a message naming ttl-editor as
the owner of that file.

### How it deploys

Through the same code as the routes, never around them:

- decisions: `operatonService.deployDrd(xml, name, resourceName)` without a
  tenant, as `POST /v1/dmns/deploy` does for a signed-in author;
- processes: the body of `POST /v1/dmns/process/deploy` (from
  `operatonService.deployProcess` through `recordDeployedBundle`) is extracted
  into one function that the route and the sync both call, with no change in
  the route's behaviour. `organization` is the tenant directory; the board
  owner is derived as for a Modeler deploy that passes none.

Order: decision units first, then process units (the processes call the
decisions). One unit at a time. A failing unit is logged and reported; the sync
continues with the next unit and retries the failed one at the next check.

**LDE's store is recorded as the route records it, unchanged.**
`recordDeployedBundle` (`services/assets.service.ts`) writes the XML only when
the store has no row for the process id and tenant; otherwise it stamps the
existing row with the new deployment id, forms and documents. On ACC the three
shared shell keys already have rows holding the authored example copy, so after
a sync those rows keep the example XML and carry the fixture deployment's stamp.
The Modeler therefore keeps showing the authored example, which suits it: the
Modeler is the route for manual bundles. Bundles new to the store (for example a
fixture with an `…E2E` key) get a row with the fixture XML, as a Modeler deploy
would. (Builder-check point; designer's call, so the route's behaviour does not
change.)

### When it runs

- At start-up, after the server listens, without blocking it.
- Then every 15 minutes (a constant, like the DSO timer's tick).
- Never two at once (an in-process flag); a check that finds everything in step
  makes only read calls.

### What it reports

An in-memory status:

```
e2eFixtures: {
  state: 'off' | 'checking' | 'in-sync' | 'failed',
  checkedAt: ISO time of the last completed check,
  deployed: [unit names deployed by the last check],
  problems: [one readable line per failing unit]
}
```

- `/v1/health` includes it. It does not change the overall `status` (monitors
  read that), so a fixture problem cannot mark the API unhealthy.
- Log lines start with `[E2E fixtures]`: one per deployed unit, one summary per
  check, one error per failing unit.

### The deploy run fails when the engine does not come into step

A new step in `azure-backend-acc.yml`, after the existing health and probe
checks: poll `/v1/health` until the reported build is the deployed commit and
`e2eFixtures.state` is `in-sync`, for at most 5 minutes; fail the step on
`failed` or on time-out, printing `problems`. It runs on push only, like the
deploy.

### ronl-business-api's E2E suite

On ACC the engine now runs the fixture shells, which call the `…E2E`
sub-processes. `packages/frontend/e2e/helpers/required-processes.ts` checks the
plain sub-process keys (`deployedKey`) on a shared tier; it has to check the
fixture keys on ACC too. Change: use `fixtureKey` on every target and drop
`deployedKey` (the suite refuses production already). Separate pull request in
ronl-business-api.

Acceptance: once the first sync reports `in-sync`, the owner runs the suite
against ACC with the environment variables from `target.ts`:

```
FRONTEND_URL=https://acc.mijn.open-regels.nl BACKEND_URL=https://acc.api.open-regels.nl \
KEYCLOAK_URL=https://acc.keycloak.open-regels.nl OPERATON_URL=https://operaton.open-regels.nl/engine-rest \
npm run test:e2e --workspace=@ronl/frontend
```

Expected: global-setup finds every required process and decision, and the
journeys pass.

### What stays

`scripts/deploy-e2e-fixtures.mjs` stays the route for the local engine and keeps
refusing a remote one; its header changes from "a fixture bundle on a shared
tier is drift" to say that ACC syncs itself (this design).

### Tests

- Fingerprint: same bytes give the same value; CRLF and LF give the same value;
  any file change gives another.
- Fingerprint: a different derived board owner or `SYNC_VERSION` gives another
  value.
- In-step decision for processes, from mocked Operaton answers: matching name,
  older name, hand-deployed newer version, missing, wrong tenant.
- In-step decision for decision files: a deployment with the name exists and
  every key is present (in step, even when a newer version by someone else is
  latest); no deployment with the name (out of step); a key missing (out of
  step).
- A check deploys only what is out of step, decisions before processes, and
  keeps going after a failing unit.
- Off when `E2E_FIXTURES_SYNC` is absent; `failed` when it differs from
  `OPERATON_BASE_URL`; a missing manifest gives `failed`.
- `/v1/health` includes the status and keeps `status` unchanged.
- The extracted process-deploy function: the existing route tests keep passing
  unchanged.
- The workflow's polling script, if written as a script, with a small test like
  `scripts/wake-deploy-service.test.mjs`.

### Docs

- `e2e-fixtures/manifest.json` note and the docs that describe the fixtures:
  adding a bundle here puts it on ACC's engine automatically.
- The deploy-script header (above).
- `docs/sign-in-rollout.md` and the ACC App Service settings list: the new
  setting.

## Rollout

1. LDE pull request: the sync, package copy, health field, workflow step (the
   step tolerates `off` until the setting exists, then requires `in-sync`; or
   the setting is set before the merge, see below).
2. The owner sets `E2E_FIXTURES_SYNC=https://operaton.open-regels.nl/engine-rest`
   on `ronl-linkeddata-backend-acc`
   (script handed over, as for other settings) **before** merging, so the first
   deploy syncs and the new step can require `in-sync` from the start.
3. Merge; the ACC deploy syncs; the step passes.
4. RBA pull request (`required-processes.ts`), then the E2E run against ACC.

## Left to the builder

- File and function names; where the manifest loader lives (it may share code
  with `src/e2e-fixtures.test.ts`, which already reads the manifest).
- Exact shape of the extracted deploy function and of the polling step.
- How the decision keys of a decision file are found (from the manifest's
  `sharedDecisions` entries or by parsing the DMN).
