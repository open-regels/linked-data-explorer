# E2E part 3: Postgres and the asset journeys (#424)

Part 3 of 3 of #424. Part 1 (#431) gave the run its own Operaton; part 2
(#432) its own Keycloak and the signed-in journeys. This part gives it a
database, so the author's shared library is tested end to end: a process
saved in the Modeler is stored by the backend, listed, loaded after a reload
and deleted.

## Intent

The asset routes (`/v1/assets/bpmn`, `/forms`, `/documents`) are the one
part of the backend the journeys cannot reach today: the harness sets
`DATABASE_URL` to empty, so they answer 503 and the Modeler keeps everything
in the browser. A regression in the save path, the migrations, or the
merge of server and browser copies (`hydrateFromServer`) would reach `acc`
unnoticed.

## Goals

- A Postgres in the CI job, pinned by digest, with throwaway credentials.
- The harness backend runs against it; its own start-up migrations create
  the schema (no SQL in the harness).
- Journeys:
  1. **Signed in, the Modeler saves a process to the shared library**: create,
     rename the start event, Save; the backend lists it (API check), with no
     "Saved in this browser" badge in the UI.
  2. **It loads after a reload**: in a fresh browser context, signed in, the
     process and its start-event name come from the server.
  3. **It deletes**: Delete in the Modeler (confirm dialog accepted); the
     backend no longer lists it.
  4. **Forms and documents through the API**: an author's token saves, lists
     and deletes one form schema and one document template. The UI paths for
     them are not in scope (they sit behind deploy flows).
- The signed-out local-save journey keeps passing with a database present:
  signed out, the save stays in the browser, marked local-only. Its comment
  is updated (it no longer relies on a 503).

## Non-goals

- RoPA, DSO map, and `seed-ropa`: their tables are created by the migrations,
  nothing more.
- Deploy from the Modeler (`PATCH /bpmn/:id/deploy`): it needs a process
  that deploys and is part of #425/TTL #305's scope if anywhere.
- Changes to the backend or the frontend.

## Anti-goals

- **A run must never write into the owner's development library.** Locally
  the database is `lde_e2e`, never `lde_assets`.
- No skip when the database is missing: the run fails, saying what to do.

## Decisions

- **CI:** a `postgres` job service, `postgres:16-alpine` at the digest
  `ronl-business-api`'s `docker-compose.yml` runs
  (`sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea`),
  on `5432:5432`, `POSTGRES_DB=lde_e2e`, `POSTGRES_USER=lde_e2e`,
  `POSTGRES_PASSWORD=ci-only-lde-e2e-db-password` (throwaway, CI-only, in
  plain text like part 2's), with a `pg_isready` health check.
- **Local (owner, 15 December 2026):** the owner's `ronl-postgres`, a
  separate database `lde_e2e`, created once with the commands in the README
  (`CREATE USER lde_e2e …; CREATE DATABASE lde_e2e OWNER lde_e2e;`).
- **Address:** `E2E_DATABASE_URL`, from the shell locally, set in
  `e2e.yml` in CI. No default: it carries a password. Checked by
  `databaseUrl(env)` in `support/database.ts` when the Playwright config
  loads, so a refused URL stops the run before any server starts (as
  `keycloakUrl` does):
  - set, else: "Set E2E_DATABASE_URL … (README, "The database")";
  - a `postgres:` or `postgresql:` URL;
  - host on this machine (`localhost`, `127.0.0.1`, `[::1]`), the rule
    `support/local-url.ts` already applies;
  - database name exactly `lde_e2e`: anything else, `lde_assets` included, is
    refused with a message saying a run must never write to a development
    library.
    No connection is made by the preflight: the harness has no `pg` and gains
    none. A database that is down or missing fails the backend's start-up
    (`migrateOrExit`, #422, names `DATABASE_URL`), and the webServer start
    fails with that output.
- **Harness:** `BACKEND_ENV.DATABASE_URL` is the checked URL (in place of
  `''`).
- **Leftovers:** the local `lde_e2e` persists between runs, so a failed run
  can leave a process behind. Each new process already gets a fresh process
  id (#171), so a leftover does not block the next save; it only clutters the
  list. The BPMN journey's first step deletes, through the API with an author
  token, every stored process whose name starts with `E2E ` and whose status
  is not `e2e`. Every name the journeys create starts with `E2E `. The forms
  and documents journey deletes what it creates in a `finally`. (Corrected
  15 December 2026, while planning: the first version assumed every new
  process had process id `Process_1`.)
- **The fixture deploy now records:** with a database,
  `POST /v1/dmns/process/deploy` also records the bundle's processes
  (`recordDeployedBundle`, status `e2e`). The cleanup above never touches
  status `e2e`; `deploy-fixtures.spec.ts` is unchanged.
- **Traces:** the new journeys use the credentials, so they carry part 2's
  `test.use({ trace: process.env.CI ? 'retain-on-failure' : 'off' })`;
  `support/traces.test.ts` already enforces it.
- **Records:** `SECURITY-PIPELINE.md` gets the image row and the throwaway
  password; the README a "The database" section.

## Approaches considered

- **A, chosen:** locally a throwaway `lde_e2e` on the owner's
  `ronl-postgres`, guarded by name. Cheap; one one-time setup.
- **B:** the harness starts its own Postgres container locally. One more
  Docker lifecycle on the owner's machine, slower, and the harness does not
  manage containers today.

## Left to the builder

- Exact Modeler selectors (from the existing local-save journey and
  `ProcessList.tsx`).
- How the signed-in journeys sign in in the browser (reuse the sign-in
  journey's steps as a helper in `support/`).
- The forms and documents request bodies (from `openapi.yaml`'s examples).
