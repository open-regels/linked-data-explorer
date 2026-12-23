# RBA in the compose stack and the organisation guide

## Intent

Since v2026.12.4 the RONL Business API (RBA) publishes `ghcr.io/open-regels/rba-backend` and
`ghcr.io/open-regels/rba-frontend`. An organisation that runs the Linked Data Explorer (LDE) and the
TTL editor from `deploy/compose/` should be able to run RBA beside them the same way: one compose
stack, one guide, one sign-in. RBA already depends on the LDE backend (`LDE_API_URL`), so running it
alone, assembled by hand, is the worse path.

## Goals

- `deploy/compose/` can start RBA's backend and frontend next to LDE and the editor, switched on
  with a profile `rba`, behind the same Caddy, with the same defaults: local on `*.localhost`, HTTPS with `compose.https.yaml`, the `own`
  profile for Keycloak, Operaton and PostgreSQL.
- `docs/organisation-guide.md` covers all three applications: what runs where, the images, trying
  it on one machine, the origins, each service yours or ours, Keycloak, the settings, logs,
  upgrading and before production.
- The images are pinned by tag and digest in `.env.example`, like the other three; after an RBA
  promotion its pins move too.

## Non-goals

- Our own tenants and branding in RBA's frontend image: shipped as they are (see the design).

- RBA's integrations (ValidSign, eDOCS, Doccle, MCP sources, OpenAI, GitLab use cases, media
  monitoring): stubbed or off. The guide names them and points at RBA's
  `docs/container-images.md`; it does not set them up.
- DigiD and eIDAS login, the MCP and eDOCS confidential clients, test users.
- Our pilots' roles (RIP, besluitvorming, HR, public affairs and the rest of RBA's ~60 realm roles)
  and their processes.
- Redis: left out; RBA works without it and its health reports the cache as down.
- The IOU Architectuur documentation site: its own repository's skill.

## Anti-goals

- A stack that weakens what the LDE and editor part already guarantees: the `ADMIN_ALLOW` gate,
  the `;` refusal on Keycloak, Operaton's engine-rest allowlist, the preflight refusal of
  placeholder secrets, only Caddy publishing a port.
- A guide that promises RBA features the stack does not start (a working assistant without a key,
  DigiD login, a pilot's processes).

## Constraints

- One realm `ronl` for all three applications, as in our own production (owner, 23 December 2026).
- The compose realm is ours (`deploy/compose/keycloak/ronl-realm.json`); RBA's realm file
  (`config/keycloak/ronl-realm.json` in ronl-business-api) is the reference for RBA's client, not a
  file to import.
- Images by tag and digest; third-party images pinned the same way; no tier hostname in any file
  the guide or the stack ships.
- `acc` changes only through a pull request; this work lands in linked-data-explorer, and needs no
  RBA change unless the builder finds a defect there (which then goes to RBA as an issue).

## Approaches

1. **Extend the stack's realm `ronl`** (chosen by the owner, 23 December 2026). Add RBA's public client, its token
   mappers, the user attributes RBA reads, and only the basic roles RBA's generic flows check.
   One realm and one sign-in for all three, as in our production. An organisation that wants a
   pilot adds its roles itself; the guide says how.
2. Import RBA's realm file as the stack's realm (minus users and secrets), adding LDE's and the
   editor's clients. Complete at once, but ships our pilot roles and the DigiD/eIDAS providers to
   every organisation, and two copies of a large file drift.
3. A separate realm for RBA. A clean split, but unlike how we run, and no shared sign-in.

## The design (decided)

- **Opt-in (owner, 23 December 2026).** RBA is switched on with the compose profile `rba`, alone or
  with `own`. Without it the stack is exactly what it is today: no Anthropic key, no third hostname,
  no change for existing installations. Everything RBA needs from `.env` is required only when the
  profile is on, and the preflight checks it only then.
- **Switching RBA on in an existing installation.** The realm import and the database init run only
  on a fresh volume. With `rba` and `own` together, small one-shot services make an existing
  installation ready and can safely run again: one creates the `rba` role and database when missing,
  one adds RBA's client, mappers, user attributes and roles to the realm when missing. A fresh
  installation goes through the same services.
- **Tenants (owner, 23 December 2026).** RBA's frontend image is used as published, with our
  `tenants.json`. The first organisation to run the stack is Flevoland, the image's default tenant.
  The guide says plainly what the signed-out landing page shows (our boards, entry points for
  identity providers the stack does not have), that a user's `municipality` must be one of the
  tenant ids in that file to get a theme, a name and the tenant menus, and that another
  organisation asks us for its own tenant until RBA ships a neutral default.

- **Realm.** Add to the stack's realm:
  - the public client `ronl-business-api`: standard flow with PKCE, no direct access grants,
    redirect and web origins from `RBA_URL`, and the token mappers RBA's backend reads from the
    token (`municipality`, `organisation_type`, `assurance_level`, `bsn`, `employee_id`, `mandate`,
    the realm roles, the audience, and the usual name and email claims), taken from RBA's realm;
  - the user attributes those mappers read;
  - the realm roles `citizen`, `caseworker` and `admin` (the ones RBA's routes and frontend check
    outside the pilots).
  - No users, no identity providers, no confidential clients.
- **Origins.** A third site `RBA_URL` on Caddy (`rba.localhost` locally): `/v1` (and whatever else
  RBA's frontend calls on its API origin) to `rba-backend`, everything else to `rba-frontend`.
- **Services.** `rba-backend` and `rba-frontend` in `compose.yaml`; in the `own` profile an `rba`
  database and role in the stack's PostgreSQL, and the same Operaton. `rba-backend` reaches the LDE
  backend inside the network; `rba-frontend` gets `LDE_API_URL` as the browser-facing LDE origin.
- **LDE backend CORS.** `CORS_ORIGIN` also accepts `RBA_URL`, because RBA's frontend calls the LDE
  backend from the browser.
- **Integrations.** Every integration stubbed or off; MCP off; no Redis.
- **Pins.** `RBA_BACKEND_IMAGE` and `RBA_FRONTEND_IMAGE` in `.env.example` at
  `2026.12.4@sha256:<digest>`. LDE's bump-release step 8 says the RBA pins come from RBA's own
  promotion, as the editor's do from TTL's.
- **Guide.** Retitled to cover the three applications; every section extended where RBA differs.
  Two additions: how to create an RBA user (a caseworker or citizen with a `municipality`), and what
  a fresh stack shows in RBA and how an organisation gets a first process into it.

## Left to the builder

- **`ANTHROPIC_API_KEY`.** RBA requires it whenever the `rba` profile is on; a stub answers with `LLM_STUB_ENABLED=true` outside
  production. Decide how the stack lets someone try RBA without a key (a documented stub for the
  local trial) while a server refuses the placeholder like every other secret, and make the
  preflight enforce exactly that.
- **`DEPLOYMENT_ENV` and the other "set these too" settings** of RBA's `docs/container-images.md`
  (`JWT_ISSUER`, `JWT_AUDIENCE`, `TRUST_PROXY`, `SECURE_COOKIES`, `PUBLIC_URL`, `CORS_ORIGIN`):
  values for the local and the HTTPS path.
- **Tenants and processes.** RBA reads the tenant from `municipality` and lists processes per
  tenant in Operaton. Find what a fresh stack shows, whether the LDE in the stack can deploy a
  process to a tenant RBA then lists, and write the shortest honest path in the guide.
- **Health and start order.** Which health endpoint the compose healthcheck uses for RBA, and that
  RBA starts after Operaton, PostgreSQL and the LDE backend.
- **Verification.** A run with `--profile own --profile rba` from the published images, on fresh
  volumes and on volumes from a run with `--profile own` only (switching RBA on later): sign in as a
  caseworker in RBA, LDE and the editor with one session; RBA lists what the guide says it lists;
  the existing gate matrix still holds, extended to RBA's site; and `--profile own` alone still
  starts exactly today's stack.
