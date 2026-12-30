# Running the Linked Data Explorer, the TTL editor and the RONL Business API in your organisation

This guide is for an organisation that wants to run the Linked Data Explorer
(LDE), the TTL editor and, if it wants, the RONL Business API (RBA) itself, from
the container images we publish, instead of using our hosted tiers. It is
written for the person who installs and runs them: someone at home with Docker,
a reverse proxy and an identity provider.

What you get is the compose stack in [`deploy/compose/`](../deploy/compose/):
Caddy in front of the LDE backend, the LDE frontend and the TTL editor. For each
service the apps depend on (Keycloak, Operaton, PostgreSQL, TriplyDB) you choose
whether you run your own or use ours.

**RBA is opt-in.** It starts only with the compose profile `rba`
(`--profile rba`). Without that profile the stack is the LDE and the editor
alone, exactly as before RBA was added: no Anthropic key, no RBA containers, and
nothing to change in an existing installation. Every RBA part of this guide is
marked as such; skip those parts if you run only the LDE and the editor. The
one RBA setting that is read without the profile, `RBA_URL`, has a default that
works; see [RBA_URL before the first start](#rba_url-before-the-first-start)
if you run on a server.

**A CRM is opt-in too**, with the profile `crm`: see [The CRM](#the-crm).

## Contents

- [What runs where](#what-runs-where)
- [The images](#the-images)
- [Try it on one machine](#try-it-on-one-machine)
- [The origins](#the-origins)
- [Each service: your own or ours](#each-service-your-own-or-ours)
- [Keycloak](#keycloak)
- [RBA: tenants and a first process](#rba-tenants-and-a-first-process)
- [The CRM](#the-crm)
- [The settings](#the-settings)
- [Logs](#logs)
- [Upgrading](#upgrading)
- [Before production](#before-production)

## What runs where

```
                      browser
                         |
                 Caddy (one port: 80, or 443 with HTTPS)
     ____________________|_________________________________________________________
    |                       |             |                     |                  |
 LDE_URL                EDITOR_URL     RBA_URL               LOCAL_KEYCLOAK_URL  LOCAL_OPERATON_URL
  /v1 /v2 /api:          ttl-editor     /v1: rba-backend      keycloak            operaton
    lde-backend                         else: rba-frontend    (profile own)       (profile own)
  else: lde-frontend                    (profile rba)

 lde-backend -> PostgreSQL (assets), Operaton (deploy, evaluate),
                Keycloak (token keys), TriplyDB (read, publish)
 rba-backend -> PostgreSQL (its own database), Operaton (processes, tasks),
                Keycloak (token keys), lde-backend (the LDE bundle list)
```

| Container      | Image                              | Listens on | Runs               |
| -------------- | ---------------------------------- | ---------- | ------------------ |
| `lde-backend`  | `ghcr.io/open-regels/lde-backend`  | 8080       | always             |
| `lde-frontend` | `ghcr.io/open-regels/lde-frontend` | 8080       | always             |
| `ttl-editor`   | `ghcr.io/open-regels/ttl-editor`   | 8080       | always             |
| `rba-backend`  | `ghcr.io/open-regels/rba-backend`  | 8080       | with profile `rba` |
| `rba-frontend` | `ghcr.io/open-regels/rba-frontend` | 8080       | with profile `rba` |

All five run as a non-root user, contain no secret and none of our hostnames, and
take every setting from the environment at start-up.

The profile `rba` also runs three one-shot containers that do their work and
exit: `rba-preflight` checks RBA's settings, and with the profile `own`
`rba-database` and `rba-realm` create RBA's database (with its table
`audit_logs`) and add RBA's client and roles to the realm (see
[Keycloak](#keycloak)).

## The images

Every push to our `acc` branch publishes the images; every release adds a
version. Tags:

- `<version>`, such as `2026.12.6`: a release. A version tag never moves.
- `sha-<full commit sha>`: one commit.
- `stable` and `acc`: the newest release and the newest acceptance build. These
  move; do not run them.

**Pin each image by tag and digest**, `<image>:<tag>@sha256:<digest>`. The
digest decides what runs; the tag tells a reader what it is. `.env.example` does
this for all five. Read the digest of a tag with:

```
docker buildx imagetools inspect ghcr.io/open-regels/lde-backend:<tag>
```

The `org.opencontainers.image.revision` label names the commit an image was built
from, `org.opencontainers.image.version` the version (`<version>` for a release,
`<version>-acc.<short sha>` for an acceptance build).

**Verify an image before you use it.** Each image carries an SBOM and a signed
build-provenance attestation. With the GitHub CLI:

```
gh attestation verify oci://ghcr.io/open-regels/lde-backend@sha256:<digest> --owner open-regels
gh attestation verify oci://ghcr.io/open-regels/lde-frontend@sha256:<digest> --owner open-regels
gh attestation verify oci://ghcr.io/open-regels/ttl-editor@sha256:<digest> --owner open-regels
# with the profile rba:
gh attestation verify oci://ghcr.io/open-regels/rba-backend@sha256:<digest> -R open-regels/ronl-business-api
gh attestation verify oci://ghcr.io/open-regels/rba-frontend@sha256:<digest> -R open-regels/ronl-business-api
```

A verified image was built by the `images.yml` workflow of
`open-regels/linked-data-explorer` (the two LDE images), `open-regels/ttl-editor`
or `open-regels/ronl-business-api` (the two RBA images). The images are public:
pulling needs no account. RBA documents its own images, tags and settings in
[`docs/container-images.md`](https://github.com/open-regels/ronl-business-api/blob/acc/docs/container-images.md)
in its repository.

The third-party images in `compose.yaml` (Caddy, and for the `own` profile
Keycloak, Operaton and PostgreSQL) are pinned the same way.

## Try it on one machine

The LDE and the editor:

```
cd deploy/compose
cp .env.example .env
# Replace every change-me-... value, for example with: openssl rand -hex 24
docker compose --profile own up -d
docker compose --profile own ps -a
```

No `--wait`: on a stack that has run before, it can report the one-shot
`operaton-accounts`, which has exited, as a failure; `ps -a` shows it as
`Exited (0)`.

The profile `own` adds a Keycloak, an Operaton and a PostgreSQL. They are for
evaluation (see [Before production](#before-production)). The stack refuses to
start the profile while a secret is empty or still a `change-me-` placeholder.

Open <http://lde.localhost> and <http://editor.localhost>. Browsers send every
`*.localhost` name to this machine and treat it as a secure context, so plain
HTTP is enough here. The realm starts without users: create one as in
[Users and the role lde-author](#users-and-the-role-lde-author) to sign in.

### With RBA

Before you start, decide about `ANTHROPIC_API_KEY`, RBA's assistant model. **Do
not fill it with a generated value**, as you do the `change-me-` secrets: a
random value passes the checks and then fails at the first question. Either set
your real Anthropic key, or try RBA without one by setting these three in
`.env`:

```
RBA_LLM_STUB_ENABLED=true
RBA_DEPLOYMENT_ENV=trial
ANTHROPIC_API_KEY=
```

With these, RBA's assistant answers only with its stub model, "Stub model
(E2E)". The Anthropic model is still listed in the assistant, but fails when you
use it. A server refuses this trial set-up (see
[Before production](#before-production)).

Then replace `RBA_DB_PASSWORD`'s `change-me-` value like the others, and start
with both profiles:

```
docker compose --profile own --profile rba up -d
docker compose --profile own --profile rba ps -a
```

Leave out `--wait` here: on a stack that has run before, it can report a
one-shot that has exited (`operaton-accounts`, and with `rba` the `rba-` ones) as
a failure. `ps -a` shows them as `Exited (0)` once they are done, and the other
containers as running (`rba-backend` turns healthy about a minute after the
start). If `rba-preflight` exited 1, `docker compose logs rba-preflight` names
each setting it refused and why.

Open <http://rba.localhost> as well. To sign in to RBA you need a user with the
role `caseworker` or `citizen` and a `municipality`: see
[RBA users](#rba-users-caseworkers-and-citizens). What you will see is described
in [RBA: tenants and a first process](#rba-tenants-and-a-first-process).

Tired of typing the profiles? Put `COMPOSE_PROFILES=own,rba` in `.env` and leave
out the `--profile` options. Stop with
`docker compose --profile own --profile rba down`; add `-v` to delete the data
as well. Leave out `--profile rba` and `down` stops the rest but leaves RBA's
containers running, and the network with them.

### Another port

Port 80 taken? Set `HTTP_PORT`, and add the port to every URL in `.env`:

```
HTTP_PORT=8090
LDE_URL=http://lde.localhost:8090
EDITOR_URL=http://editor.localhost:8090
RBA_URL=http://rba.localhost:8090
LOCAL_KEYCLOAK_URL=http://${LOCAL_KEYCLOAK_HOST}:8090
LOCAL_OPERATON_URL=http://operaton.localhost:8090
```

Never write `:80` or `:443`: browsers leave the default port out of an origin,
and Keycloak, CORS and the redirect URIs compare origins exactly. Set `RBA_URL`
with the port even if you do not run RBA: see the next section.

## The origins

The explorer, the editor and RBA's frontend are each built for the root path
`/`; none runs under a sub-path. So each gets an origin of its own:

- `LDE_URL`: the explorer, and the LDE backend on the same origin. Caddy sends
  `/v1/*`, `/v2/*` and `/api/*` (the deprecated aliases the explorer still calls)
  to the backend, everything else to the explorer.
- `EDITOR_URL`: the TTL editor. It calls the LDE backend at `LDE_URL`, cross-origin.
- `RBA_URL` (profile `rba`): RBA's frontend, and RBA's backend on the same
  origin. Caddy sends `/v1/*` to the backend, everything else to the frontend.
  RBA's frontend also calls the LDE backend at `LDE_URL`, cross-origin.

The `own` profile adds `LOCAL_KEYCLOAK_URL` and `LOCAL_OPERATON_URL`.

Every Caddy site address is one of these URLs. An `http://` URL is served on its
port; an `https://` URL makes Caddy obtain and renew a certificate for its host.
A site whose containers do not run (RBA's without `rba`, Keycloak's and
Operaton's without `own`) answers 502.

**Keycloak must share the apps' registrable domain.** The explorer and the
editor finish a sign-in with a silent check in a hidden frame on Keycloak, which
only works when the browser sends Keycloak's cookies into that frame. It does so
without question when Keycloak and the app are the same site:
`keycloak.example.org` with `lde.example.org`, `editor.example.org` and
`rba.example.org`, all over HTTPS. A Keycloak on another domain (ours, used from
yours, included) depends on third-party cookies, which Safari, Firefox's Total
Cookie Protection and Chrome's incognito mode block or partition: the page may
reload, or the sign-in may not stick. On `*.localhost` each name counts as a site
of its own, so there too the sign-in may reload the page or behave differently
per browser; that is a limit of the evaluation set-up. RBA's frontend checks the
session with a full-page redirect to Keycloak instead of a hidden frame, so it
is less affected.

All three apps sign in to the same realm, so one sign-in serves them all: signed
in to RBA, the explorer and the editor find the session (subject to the cookie
limits above), and the other way round.

### RBA_URL before the first start

`RBA_URL` is read even without the profile `rba`: by Caddy (the site that
answers 502), by the LDE backend (it accepts browser calls from that origin, see
[CORS_ORIGIN](#cors_origin)), and by Keycloak on its **first** start in the
`own` profile, which writes it into the realm as the URLs of RBA's client
`ronl-business-api`. Unset, it is `http://rba.localhost`.

- **On a server, set `RBA_URL` before Keycloak's first start**, to the origin
  RBA will have, even if you switch RBA on later: the realm and the LDE
  backend's CORS then name your origin, not `http://rba.localhost`. If you will
  never run RBA, leaving the default is harmless.
- **With `compose.https.yaml`, an `https://` `RBA_URL` is a site Caddy requests
  a certificate for**, whether RBA runs or not. Point its DNS name at the server
  as for the other sites, or leave `RBA_URL` at its default; otherwise Caddy
  keeps retrying the certificate request.
- **Changed later**, the one-shot `rba-realm` (profiles `own` and `rba`) adds the
  new origin to the client's redirect URIs, web origins and post-logout redirect
  URIs on the next start. It never removes one, so the old origin stays allowed
  until you remove it: in the admin console, realm `ronl`, **Clients**,
  `ronl-business-api`, tab **Settings**, under **Access settings**, delete the old
  entry from **Valid redirect URIs**, **Valid post logout redirect URIs** and
  **Web origins**, and **Save**.

### HTTPS on a server

1. Point DNS for every hostname at the server, and open ports 80 and 443.
2. Use `https://` URLs without a port in `.env`, all on one domain:

   ```
   LDE_URL=https://lde.example.org
   EDITOR_URL=https://editor.example.org
   RBA_URL=https://rba.example.org
   # with the own profile, also:
   LOCAL_KEYCLOAK_HOST=keycloak.example.org
   LOCAL_KEYCLOAK_URL=https://${LOCAL_KEYCLOAK_HOST}
   LOCAL_OPERATON_URL=https://operaton.example.org
   ```

   With the own profile, `KEYCLOAK_URL` and `OPERATON_URL` follow the `LOCAL_`
   ones; the backends still reach Keycloak through Caddy at that https URL.
   Without it, set `KEYCLOAK_URL` and `OPERATON_URL` to your services.

3. Start with [`compose.https.yaml`](../deploy/compose/compose.https.yaml) added:
   it publishes 80 and 443 (TCP, and UDP for HTTP/3) on every address instead of
   the single `HTTP_PORT` mapping. Caddy needs port 80 for redirects and
   certificate challenges, and keeps its certificates in the `caddy-data` volume.

   ```
   docker compose -f compose.yaml -f compose.https.yaml up -d
   # with RBA, and a real ANTHROPIC_API_KEY:
   docker compose -f compose.yaml -f compose.https.yaml --profile rba up -d
   ```

   Or put `COMPOSE_FILE=compose.yaml:compose.https.yaml` in `.env` and leave out
   the `-f` options. `HTTP_PORT` and `HTTP_BIND` then no longer apply. With
   `compose.https.yaml` RBA counts as on a server: its trial set-up is refused,
   and its backend's cookies are `Secure`.

Read [Before production](#before-production) before you do this with the `own`
profile.

Use your own proxy instead of Caddy? Give it the same routes, pass the original
`Host` and `X-Forwarded-Proto`, and see `PUBLIC_URL` below.

## Each service: your own or ours

For each of the four services you either run your own or use ours. **Ours
first needs a setup by us for your organisation, and a security check**: TLS on
every connection, an allowlist of your addresses, and isolation of your data
from other organisations': Operaton tenants, a database of your own, and roles
and realm separation in Keycloak. None of that is in place for an outside
organisation yet. Ask us before you plan on it.

In particular, we do not hand out our realm role `lde-author`: in our realm it
also lets its holder change shared state through our own hosted Linked Data
Explorer. Which realm or role your authors get, and which clients your backend
trusts (`AUTH_CLIENTS`), is decided in that setup, like the Operaton tenant.

| Service    | Your own                                                                                                                                                                                               | Ours: what we set up for you                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keycloak   | Any Keycloak (or the `own` profile's); see [Keycloak](#keycloak). With `rba`, also RBA's client, roles and mappers                                                                                     | Clients for your origins; how your authors get their role, and which realm and `AUTH_CLIENTS` your backend trusts, is part of the setup and the security check |
| Operaton   | Any Operaton 2.x with its REST API; an account for the backend. RBA uses the same engine and account                                                                                                   | An Operaton account with its own tenant                                                                                                                        |
| PostgreSQL | Any PostgreSQL (we run 16); a database and a role that owns it for the LDE backend, and with `rba` another for RBA. Each backend creates its tables at start-up, except RBA's `audit_logs` (see below) | A database and a role on our PostgreSQL, reached over TLS from your addresses only                                                                             |
| TriplyDB   | An account on any TriplyDB: `TRIPLYDB_BASE_URL`, `TRIPLYDB_ALLOWED_HOSTS`, `TRIPLYDB_ACCOUNT`; `TRIPLYDB_API_TOKEN` to publish                                                                         | Reading our public datasets needs nothing (the default in `.env.example`); publishing to ours needs an account                                                 |

Without the `own` profile, set these in `.env`:

```
KEYCLOAK_URL=https://keycloak.example.org
OPERATON_URL=https://operaton.example.org          # public base, without /engine-rest
OPERATON_BASE_URL=https://operaton.example.org/engine-rest
OPERATON_USERNAME=...
OPERATON_PASSWORD=...
DATABASE_URL=postgresql://lde:<password>@db.example.org:5432/lde?sslmode=require
```

and start without the profile: `docker compose up -d`. The `LOCAL_*` settings
then only name two sites on Caddy that answer 502; leave them as they are.

There is no TriplyDB in the stack. The backend needs `TRIPLYDB_ACCOUNT` (or
`TRIPLYDB_ENDPOINT`) to start; `.env.example` reads our public read account
(`stevengort` on our TriplyDB), which needs no token. With an account of your own on another TriplyDB,
set `TRIPLYDB_BASE_URL` to its API, add that host to `TRIPLYDB_ALLOWED_HOSTS` (a
TriplyDB call that carries a token goes only to those hosts), and set
`TRIPLYDB_API_TOKEN` to publish from the TTL editor. The token stays in the
backend; no browser sees it.

`OPERATON_URL` is what the TTL editor records as a decision's evaluation
endpoint (`<OPERATON_URL>/engine-rest/...`) in the Turtle it publishes, so it
should be a URL others can reach; in the `own` profile that evaluate path is
public (see [Before production](#before-production)). The backend itself uses
`OPERATON_BASE_URL`.

### RBA with your own services

`--profile rba` without `own` runs RBA against the Keycloak, Operaton and
PostgreSQL you name in `.env`: `KEYCLOAK_URL` and `OPERATON_BASE_URL` as above,
and

```
RBA_DATABASE_URL=postgresql://rba:<password>@db.example.org:5432/rba?sslmode=require
RBA_DB_PASSWORD=<the same password>
```

then `docker compose --profile rba up -d`. `rba-preflight` refuses to start RBA
while one of these hosts does not resolve, and names it. The one-shots
`rba-database` and `rba-realm` touch only the stack's own services, so here they
log `skipped` and exit 0. Before the first start, create yourself what they
would have created:

- **The database and its table `audit_logs`**, as a superuser on your
  PostgreSQL. RBA creates its other tables at start-up, but not `audit_logs`
  (ronl-business-api#602): without it every audit write fails with
  `relation "audit_logs" does not exist`. Create the table as `rba`, connected
  to the database `rba` (in `psql`: `\c rba`), as RBA defines it in
  [`config/postgres/init-databases.sql`](https://github.com/open-regels/ronl-business-api/blob/acc/config/postgres/init-databases.sql)
  (the table and its five indexes only):

  ```
  CREATE ROLE rba LOGIN PASSWORD '<password>';
  CREATE DATABASE rba OWNER rba;
  \c rba
  SET ROLE rba;
  CREATE TABLE IF NOT EXISTS audit_logs (
      id SERIAL PRIMARY KEY,
      timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      tenant_id VARCHAR(255) NOT NULL,
      user_id VARCHAR(255) NOT NULL,
      action VARCHAR(100) NOT NULL,
      resource_type VARCHAR(100),
      resource_id VARCHAR(255),
      details JSONB,
      ip_address INET,
      user_agent TEXT,
      result VARCHAR(50) NOT NULL,
      error_message TEXT,
      request_id VARCHAR(255),
      created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_id ON audit_logs(tenant_id);
  CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id ON audit_logs(user_id);
  CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs(timestamp);
  CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
  CREATE INDEX IF NOT EXISTS idx_audit_logs_request_id ON audit_logs(request_id);
  ```

  Once RBA's backend creates the table itself, this step goes.

- **RBA's client, roles and mappers** in the realm `ronl` of your Keycloak: run
  the script the one-shot runs, `keycloak/rba-realm.sh`, by hand from
  `deploy/compose`, in the Keycloak image `compose.yaml` pins (it needs that
  image's `kcadm.sh`). It signs in to the `master` realm with an admin account,
  creates only what is missing and can run again:

  ```
  read -rs KEYCLOAK_ADMIN_PASSWORD && export KEYCLOAK_ADMIN_PASSWORD
  docker run --rm --entrypoint sh \
    -v "$PWD/keycloak/rba-realm.sh:/rba-realm.sh:ro" \
    -e KEYCLOAK_BASE_URL=https://keycloak.example.org \
    -e KEYCLOAK_ADMIN=admin -e KEYCLOAK_ADMIN_PASSWORD \
    -e RBA_URL=https://rba.example.org \
    quay.io/keycloak/keycloak:23.0@sha256:<the digest in compose.yaml> /rba-realm.sh
  ```

  It talks to that Keycloak's `master` realm and admin API (`/realms/master`
  and `/admin`), so run it where those are reachable: from an address your
  Keycloak's own admin allowlist lets in (a proxy rule in front of it, or
  `ADMIN_ALLOW` for a Keycloak behind this stack's Caddy). Refused there, it
  cannot sign in and stops.

  `read -rs` keeps the password out of your shell history. Inside the container
  the script hands it to `kcadm.sh` on its command line while it signs in:
  Keycloak 23's `kcadm.sh` has no environment variable or file for it (its
  interactive prompt hung when fed the password on stdin).

  The script works on the realm `ronl` only. Another realm, or no admin account
  in `master` to lend it: create the same items by hand, as listed in
  [RBA's client and roles](#rbas-client-and-roles).

## Keycloak

The LDE backend accepts a Bearer token on its state-changing routes (deploying,
saving assets, publishing) when the token:

- is signed by realm `KEYCLOAK_REALM` (default `ronl`) at `KEYCLOAK_URL`, with
  that exact URL as its issuer;
- was issued to one of `AUTH_CLIENTS` (its `azp`); default
  `linked-data-explorer,ttl-editor`;
- carries the realm role `lde-author`.

**The browser and the backends must reach Keycloak at the same URL**, because
each backend compares the token's issuer with `KEYCLOAK_URL`. In the `own`
profile Caddy carries the Keycloak host as a network alias, so the backends'
`http://keycloak.localhost` reaches Keycloak through Caddy, as the browser does.

### Your own realm

Create in the realm (or import [`keycloak/ronl-realm.json`](../deploy/compose/keycloak/ronl-realm.json),
which holds exactly this and RBA's part below; Keycloak fills in `${LDE_URL}`,
`${EDITOR_URL}` and `${RBA_URL}` from its environment on import):

- a realm role `lde-author`;
- a client `linked-data-explorer`: public (client authentication off), standard
  flow on, direct access grants off, PKCE method `S256`, valid redirect URI
  `<LDE_URL>/*`, web origin `<LDE_URL>`, post-logout redirect URI `<LDE_URL>/*`;
- a client `ttl-editor`: the same, for `<EDITOR_URL>`.

Other client IDs? Set `LDE_KEYCLOAK_CLIENT_ID`, `EDITOR_KEYCLOAK_CLIENT_ID` and
`AUTH_CLIENTS` to match. Another realm name? Set `KEYCLOAK_REALM`.

The `own` profile imports the realm on Keycloak's first start only. Changed a URL
later? Change the client in the admin console, or start over with
`docker compose --profile own down -v` (which deletes all data; add
`--profile rba` if you started it). For `RBA_URL`,
see [RBA_URL before the first start](#rba_url-before-the-first-start).

### RBA's client and roles

RBA's backend accepts a token signed by the same realm, with the issuer
`<KEYCLOAK_URL>/realms/<KEYCLOAK_REALM>` and the audience `ronl-business-api`.
It needs in the realm:

- the realm roles `citizen`, `caseworker` and `admin`;
- a client `ronl-business-api`: public, standard flow on, direct access grants
  off, implicit flow off, PKCE method `S256`, valid redirect URI `<RBA_URL>/*`,
  web origin `<RBA_URL>`, post-logout redirect URI `<RBA_URL>/*`;
- on that client, the token mappers RBA reads: the user attributes
  `municipality`, `organisation_type`, `assurance_level` (claim `loa`), `bsn`,
  `employee_id` (claim `employeeId`) and `mandate` (JSON); the realm roles
  (`realm_access.roles`); an audience mapper for `ronl-business-api`; and the
  username, email, first and last name.

The `own` profile has all of it: a fresh realm from the import, an existing one
from the one-shot `rba-realm`, which runs on every start with `--profile rba` and
adds only what is missing. The realm gets no users, no identity providers (no
DigiD, no eIDAS, no organisation account) and none of the roles of our pilots.

### First start only

The `own` profile stores what `.env` gives it on its first start, in its
volumes, and does not read it again: the realm import, `KEYCLOAK_ADMIN_PASSWORD`,
`OPERATON_USERNAME` and `OPERATON_PASSWORD` (the Operaton admin account),
`OPERATON_PUBLIC_READER_PASSWORD` (Operaton's read-only account `publicReader`),
`POSTGRES_PASSWORD`, `LDE_DB_PASSWORD` and `OPERATON_DB_PASSWORD`, and with
`rba` `RBA_DB_PASSWORD` (stored when the role `rba` is created). Changing one of
them in `.env` later does not change the stored one; the containers that use it
then fail to sign in. Change the password in the service first (Keycloak's admin
console, Operaton's admin app, `ALTER ROLE ... PASSWORD` in PostgreSQL), then in
`.env`, then `docker compose --profile own up -d` (with `--profile rba` if you
use it).

### Users and the role lde-author

In the admin console (`<KEYCLOAK_URL>/admin`, realm `ronl`; in the `own` profile
it answers only addresses in `ADMIN_ALLOW`): **Users**, **Add
user**; on the user, **Credentials**, **Set password**; **Role mapping**,
**Assign role**, filter by realm roles, `lde-author`.

Or with `kcadm` in the `own` profile's container:

```
docker compose exec keycloak bash
K=/opt/keycloak/bin/kcadm.sh
$K config credentials --server http://localhost:8080 --realm master --user "$KEYCLOAK_ADMIN" --password "$KEYCLOAK_ADMIN_PASSWORD"
$K create users -r ronl -s username=jdoe -s enabled=true -s email=jdoe@example.org -s emailVerified=true -s firstName=J -s lastName=Doe
$K set-password -r ronl --username jdoe --new-password '<a password>' --temporary
$K add-roles -r ronl --uusername jdoe --rolename lde-author
```

A user without `lde-author` can sign in and read, but not change anything.

### RBA users: caseworkers and citizens

An RBA user needs a role and attributes. In the admin console: on the user,
tab **Attributes**, add each attribute and **Save**; **Role mapping** as above.

| Attribute           | Who        | Value                                                                                                       |
| ------------------- | ---------- | ----------------------------------------------------------------------------------------------------------- |
| `municipality`      | everyone   | The organisation's tenant id in RBA, such as `flevoland`; see [Tenants](#tenants)                           |
| `organisation_type` | everyone   | The kind of organisation, such as `province` or `municipality`                                              |
| `assurance_level`   | everyone   | The level of assurance of the sign-in, such as `hoog`                                                       |
| `employee_id`       | caseworker | The employee's number in your organisation                                                                  |
| `bsn`               | citizen    | A citizen service number. Use a test number: RBA's citizen timeline sends it to an outside BRP mock service |

Roles: `caseworker` for an employee, `citizen` for a resident, and `admin` on top
of `caseworker` for someone who may read RBA's audit log. Give an employee
`lde-author` as well if they deploy processes from the LDE.

With `kcadm`, after signing in as above:

```
$K create users -r ronl -s username=cw-flevoland -s enabled=true -s email=cw@example.org -s emailVerified=true \
  -s firstName=Case -s lastName=Worker \
  -s 'attributes.municipality=["flevoland"]' -s 'attributes.organisation_type=["province"]' \
  -s 'attributes.assurance_level=["hoog"]' -s 'attributes.employee_id=["E0001"]'
$K set-password -r ronl --username cw-flevoland --new-password '<a password>' --temporary
$K add-roles -r ronl --uusername cw-flevoland --rolename caseworker
```

A citizen: the same with `-s 'attributes.bsn=["<test BSN>"]'` instead of
`employee_id`, and the role `citizen`.

**A pilot's roles.** RBA has more boards and menus than the stack's three roles
open (the public-affairs, infrastructure and Woo boards, HR, decision-making and
others), each behind a realm role of its own. The stack adds none of them. To
open one, create the realm role with exactly the name RBA checks (RBA's realm
file, `config/keycloak/ronl-realm.json` in its repository, lists them, such as
`public-affairs`, `infra-projectteam` and `woo-coordinatie`) and assign it; the
realm-role mapper puts it in the token. The stack ships none of a pilot's
processes or data, so such a board may open empty.

## RBA: tenants and a first process

This section is about the profile `rba` only. It describes what the RBA images
of `.env.example` show in a fresh stack, including what does not work yet.

### Tenants

RBA's frontend image is used as published, with RBA's own list of tenants:
`<RBA_URL>/tenants.json`. A tenant gives an organisation its name, its theme and
the menus it gets. The default tenant is `flevoland`, the first organisation
that runs this stack; the file also holds the other organisations RBA serves.

**A user's `municipality` must be a tenant id from that file** to get a theme, a
name and the tenant's menus. Use only your own organisation's id
(`flevoland` for the province of Flevoland). Another value still signs in: the
user then gets the default colours, no organisation name in the top bar, and
every menu item their roles allow, unfiltered by tenant. What they can see and
start is still only their own `municipality`'s: tenant isolation uses that
value as it is.

**Another organisation asks us (the RBA maintainers) for its tenant.** Until
RBA ships a neutral default, an organisation without an entry in `tenants.json`
gets no theme, name or menus of its own.

### What a fresh stack shows

**Signed out**, `<RBA_URL>/` is always Flevoland's page: "Eén werkomgeving ·
Provincie Flevoland", with four boards (Caseworker, PA-Cockpit, Infra-board,
Woo-dashboard) and the buttons "Inloggen", "Inwoner? Log in met DigiD" and
"Inloggen met uw Flevoland-account". The stack has no DigiD and no Flevoland
account provider: every button ends on Keycloak's own login form, as does the
"Inloggen als medewerker" button on the caseworker page.

**Clear the username field on that form.** RBA sends a login hint with each
button, and Keycloak's stock form shows it as a pre-filled username (such as
`test-caseworker-flevoland`, `test-citizen-flevoland` or `__medewerker__`):
these are names of RBA's own test users, which do not exist here. Type your own
username.

**Only the Caseworker board opens with the stack's roles.** PA-Cockpit,
Infra-board and Woo-dashboard need the pilot roles `public-affairs`,
`infra-projectteam` and `woo-coordinatie`; a caseworker who picks one of those
cards signs in and gets a dialog saying they have no access (see
[A pilot's roles](#rba-users-caseworkers-and-citizens)).

**A caseworker of `flevoland`** lands on the Caseworker board in Flevoland's
theme, with "Provincie Flevoland" in the top bar. The rail has the tasks
("Taken") and its quick filters, the search sections, a simulation and the
administration section; items behind roles the user lacks (such as the audit log
without `admin`) stay hidden. Their task list and their list of processes they
can start are empty until a process is deployed for `flevoland`.

**The public part** (searching without signing in) is filled from outside
sources: news, messages, products and services, and a rule catalogue. Its process
library ("Procesbibliotheek") lists the processes deployed through the LDE for
the Caseworker board, and is empty in a fresh stack. The use cases section
answers that it is not configured.

**A citizen** of `flevoland` is offered only RBA's citizen services, a fixed set
of process keys, and only once such a process is deployed. Three of them
(`AwbShellProcess`, `ThuisbatterijSubsidieAanvraagProcess` and
`HeusdenpasAanvraagProcess`) are offered once deployed under the citizen's own
tenant. `AwbZorgtoeslagProcess` is cross-tenant: it is offered to citizens of
every tenant once it is deployed under exactly one tenant (under several, it is
not offered). A fresh stack has none of them deployed, so it offers none.

### A first process: the Tree Felling permit

This walkthrough takes one application from start to decision: a citizen of
Flevoland applies for a tree felling permit ("Kapvergunning") and a Flevoland
caseworker decides on it. It uses the example the LDE ships, and has been
clicked through in the browser on this stack, with the images of
`.env.example`. A curriculum around the Tree Felling example is planned; this
walkthrough will be brought in line with it.

The work is split as it is in daily use: the process (BPMN, its forms and the
decision letter) is deployed from the LDE, the decisions it calls (DMN) from
the TTL editor.

You need a stack started with `--profile own --profile rba`, and a user with the
role `lde-author` (see [Users and the role lde-author](#users-and-the-role-lde-author))
to deploy.

**1. Create a caseworker and a citizen of Flevoland.** With `kcadm`, signed in
as in [Users and the role lde-author](#users-and-the-role-lde-author): the
caseworker exactly as in [RBA users](#rba-users-caseworkers-and-citizens)
(`cw-flevoland`), and the citizen:

```
$K create users -r ronl -s username=citizen-flevoland -s enabled=true -s email=citizen@example.org -s emailVerified=true \
  -s firstName=Citizen -s lastName=Flevoland \
  -s 'attributes.municipality=["flevoland"]' -s 'attributes.organisation_type=["province"]' \
  -s 'attributes.assurance_level=["hoog"]' -s 'attributes.bsn=["999992235"]'
$K set-password -r ronl --username citizen-flevoland --new-password '<a password>' --temporary
$K add-roles -r ronl --uusername citizen-flevoland --rolename citizen
```

Spell the attribute `bsn` exactly: that is the name RBA's token mapper reads. A
misspelled attribute is stored without a word and never reaches RBA. Use a test
number of nine digits, such as `999992235`, the one RBA's own test citizens
carry. (The decision letter's "BSN/ID" line shows the citizen's user id in
Keycloak, whatever `bsn` holds: RBA fills it from the sign-in, not from `bsn`.)

**2. Deploy the process from the LDE.** Open <http://lde.localhost> and
**Sign in** as the user with `lde-author`. Then, in the explorer's left rail:

1. Open **Form Editor** once, and then **Document Composer** once. On their first
   opening they load the example forms and the example decision letter
   ("Kapvergunning Beschikking (Example)"). The process needs them: without
   them the deploy dialog says "Referenced resources are missing from local
   storage" and does not deploy.
2. Open **BPMN Modeler**. Under `flevoland` the list shows
   **AWB Generic Process (Example)**, marked `SHELL`, with
   **Tree Felling Permit (Example)** under it. Select the shell: it calls the
   Tree Felling permit as its subprocess, and deploying it deploys both.
3. The sidebar's **Organization** field shows `flevoland`, but the example's
   BPMN does not carry it yet. Clear the field, type `flevoland`, and click
   **Save**. Without this, the deploy dialog shows the organization as
   "not set" and does not deploy.
4. Click **Deploy**. In the dialog "Deploy to Operaton": under
   **Board ownership** keep **Auto (caseworker)** (or pick **Caseworker**);
   **Organization** shows `flevoland`; **Resources to deploy** lists
   `AwbShellProcess.bpmn`, `TreeFellingPermitSubProcess.bpmn`, their forms and
   the decision letter. Click **Deploy**; the dialog then shows the deployment
   id.

Operaton now holds the process definitions `AwbShellProcess` and
`TreeFellingPermitSubProcess` under the tenant `flevoland`.

**3. Deploy the four decisions from the TTL editor.** The processes call four
decisions, all without a tenant (`camunda:decisionRefTenantId="${null}"` in the
BPMN). Take the DMN files from the TTL editor's repository, folder
[`examples/organizations/flevoland/`](https://github.com/open-regels/ttl-editor/tree/acc/examples/organizations/flevoland):

| File                                | Decision                  | Called by                              |
| ----------------------------------- | ------------------------- | -------------------------------------- |
| `tree-felling-decision.dmn`         | `TreeFellingDecision`     | `TreeFellingPermitSubProcess`          |
| `replacement-tree-decision.dmn`     | `ReplacementTreeDecision` | `TreeFellingPermitSubProcess`          |
| `AwbCompletenessCheck_Camunda7.dmn` | `AwbCompletenessCheck`    | `AwbShellProcess`, on submission       |
| `archives-act-retention.dmn`        | `ArchivesActRetention`    | `AwbShellProcess`, after the last task |

All four are needed. A missing one fails only when the process reaches it: a
missing `ArchivesActRetention`, for instance, makes the caseworker's last task
fail with "Opslaan mislukt." (see below).

Open <http://editor.localhost>, **Sign in** as the user with `lde-author`, and
open the tab **DMN**. For each file:

1. Under **DMN File**, **Choose a file** (or drag and drop it there) and pick
   the file.
2. Click **Deploy to Operaton**. The button then reads "Deployed — ID: …".
3. Click **Clear** to take the next file.

Signed in as an author, the editor deploys without a tenant, which is what the
processes look for. If the button reads **Test deploy to Operaton** instead,
you are not signed in as an author: a test deploy goes to a test tenant, where
the processes do not find the decision.

**4. Apply as the citizen.** Open <http://rba.localhost> and sign in as
`citizen-flevoland` (any sign-in button; clear the pre-filled username on
Keycloak's form, see [What a fresh stack shows](#what-a-fresh-stack-shows)). On
the tab **Diensten**, pick the card **Vergunningen**: it opens
"Kapvergunning aanvragen". Fill in **Stamdiameter (cm)**, tick **De boom staat
in een beschermd gebied** or leave it, and click **Aanvraag indienen**. RBA
answers "Aanvraag ingediend" with a **Dossiernummer**.

**5. Decide as the caseworker.** Sign out, and sign in as `cw-flevoland`. On the
Caseworker board, open **Werk**, **Taken**. Two tasks follow one another:

1. **Beoordeling behandelaar: besluit kapvergunning.** Select it, click
   **Taak claimen**, choose under "Wat wilt u doen?" whether to confirm, reject
   or change the decisions the DMNs proposed, and click
   **Beoordeling indienen**.
2. **Fase 6: Aanvrager informeren over besluit (Awb 3:6).** Claim it the same
   way, choose the **Wijze van bekendmaking**, tick
   **Ik bevestig dat de aanvrager wordt geïnformeerd**, and click
   **Bekendmaking bevestigen**.

Each completed task reports "Taak voltooid.". After the second, the process
records the retention period (`ArchivesActRetention`) and ends.

**6. Read the decision as the citizen.** Sign in as `citizen-flevoland` again.
On the tab **Mijn aanvragen** (**↺ Vernieuwen** reloads it) the application
"Kapvergunning aanvragen" shows `COMPLETED`; **Bekijk beslissing** shows the
decision letter.

**A task that says "Opslaan mislukt."** The engine refused to complete the task,
and the failed save changed nothing: the task stays open. Look for the engine's
reason in RBA's backend log:

```
docker compose logs rba-backend
```

A decision the process calls but that is not deployed, for instance, shows up
there as an Operaton error naming the decision's key. Fix the cause (here:
deploy that DMN as in step 3), and complete the task again.

### A process of your own

The path for a process of your own, as far as we have proven it, through the
LDE's deploy API (`POST <LDE_URL>/v1/dmns/process/deploy` with `organization`
set to the tenant and `boardOwner` set to `caseworker`). The Modeler's deploy
dialog sets the same fields, as in the walkthrough above:

1. **Deploy from the LDE.** Sign in to the explorer as a user with `lde-author`,
   and open the BPMN Modeler. Give the process:
   - a candidate starter group `caseworker` on the process
     (`camunda:candidateStarterGroups`), and candidate group `caseworker` on its
     user tasks (`camunda:candidateGroups`): the groups are realm roles, and
     `caseworker` is the one the stack has;
   - in the sidebar's **Organization** field, the tenant id: `flevoland`.

   Deploy, and choose the board **Caseworker** in the deploy dialog. Operaton
   stores the process under the tenant `flevoland`.

2. **RBA lists it at once** as a process a Flevoland caseworker can start, and
   within about five minutes in the public Procesbibliotheek.
3. **Start an instance.** In the RBA image of this stack, Flevoland's tenant has
   no "Proces starten" menu, so a Flevoland caseworker cannot start a process in
   the browser yet. Start one as Operaton's admin from an address in
   `ADMIN_ALLOW`, with the variable `municipality` set to the tenant (without it
   RBA's task list never shows the instance's tasks):

   ```
   curl -u "$OPERATON_USERNAME:$OPERATON_PASSWORD" -H 'Content-Type: application/json' \
     -d '{"variables":{"municipality":{"value":"flevoland","type":"String"}}}' \
     "$LOCAL_OPERATON_URL/engine-rest/process-definition/key/<process key>/tenant-id/flevoland/start"
   ```

   RBA's API starts one too, for a caseworker of that tenant:
   `POST <RBA_URL>/v1/process/<process key>/start` with that caseworker's token.

4. **The tasks appear** under "Taken" for every Flevoland caseworker. A
   caseworker of another tenant does not see them, and cannot start the process.

### Current limits

These are limits of the published RBA images as this stack runs them, not
things the stack works around:

- **No "Proces starten" for Flevoland.** A caseworker cannot start a process
  in the browser; see step 3 of [A process of your own](#a-process-of-your-own).
  A citizen service such as the Tree Felling permit is started by the citizen.
- **The login form shows RBA's login hints** as a pre-filled username.
- **Three of the four boards** on the signed-out page need roles the stack does
  not add.
- **RBA makes outbound calls on its own.** Its `/v1/health` probes an outside
  BRP mock service on every call (the result does not change the health status),
  and the citizen timeline calls that service with the citizen's BSN; the public
  part reads news, messages, products and the rule catalogue from outside
  sources, and the public-affairs monitoring reads EU and Tweede Kamer sources;
  the browser loads fonts from Google Fonts. With restricted egress, health
  reports `brp` as down, and the public part's outside-sourced lists (news,
  messages, products and services, the rule catalogue) stay empty; its
  Procesbibliotheek is fed by the LDE inside the stack. With a real key, the
  assistant sends what users ask it to Anthropic.
- **The public process library is not per tenant.** It lists every Caseworker
  board process deployed through this stack's LDE, whatever organisation it was
  deployed for.
- **Operaton's public read paths hide tenant processes.** Reading definitions
  without credentials (see [Before production](#before-production)) runs as
  `publicReader`, which belongs to no tenant, so it does not list processes
  deployed for a tenant, such as those RBA uses.

## The CRM

**The CRM is opt-in.** With the compose profile `crm` the stack also runs
[EspoCRM](https://www.espocrm.com/) (AGPL-3.0), set up for organisations and the
people in them: contacts, meetings, calls and tasks. It has its own site,
`CRM_URL`, its own database, and signs in through the same Keycloak realm as the
other apps. Without the profile nothing of it starts. It does not send or read
mail.

### Switch it on

Copy the CRM block of `.env.example` into your `.env`, replace its three
`change-me-` values (`openssl rand -hex 24`), and start:

```
docker compose --profile own --profile crm up -d
```

Add `--profile rba` if you run RBA. The first start takes about a minute. Then
open <http://crm.localhost>. `crm-preflight` refuses to start the CRM while a
setting is missing or a placeholder; `docker compose logs crm-preflight` says
which.

| Container                   | What it does                                                             |
| --------------------------- | ------------------------------------------------------------------------ |
| `crm-web`                   | EspoCRM; each start applies the address and the sign-in from `.env`      |
| `crm-jobs`                  | Its scheduled jobs: reminders, clean-up, large imports                   |
| `crm-preflight`             | One-shot: checks the settings                                            |
| `crm-database`, `crm-realm` | One-shots, with `own`: add the database, and Keycloak's client and roles |

What IOU adds to EspoCRM (fields, layouts, look, Dutch and English labels, roles) is
a module in the image `iou-crm` (`CRM_IMAGE`), which
[ronl-business-api](https://github.com/open-regels/ronl-business-api) publishes from
its folder `crm/`. `crm-web` puts a fresh copy in place at each start, so change
nothing in the copy inside the container.

To show a CRM card on RBA's landing page, set `RBA_CRM_URL=${CRM_URL}` in `.env`,
below `CRM_URL`: compose reads the file from top to bottom. That needs the
RBA frontend image 2026.12.6 or later; an older one ignores it. The card is on
Flevoland's landing page only.

The CRM looks like RBA's boards, and users cannot choose another theme. These
settings are optional:

| Setting               | What it does                                                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `CRM_ORGANISATION`    | Your organisation's name, at the right of the tabs                                                                                 |
| `CRM_OG_TITLE_PREFIX` | Text before the title of the link preview, such as `"[TEST] "`                                                                     |
| `CRM_OG_IMAGE`        | The image of the link preview, a file in the image `iou-crm`. Leave it empty for the neutral one: the others show Flevoland's name |

### Who gets in

Give a user one of these realm roles, in Keycloak or through a role mapper on
your identity provider:

| Role        | May                                                                     |
| ----------- | ----------------------------------------------------------------------- |
| `crm-user`  | See, add and change every organisation, contact, meeting, call and task |
| `crm-admin` | The same, and delete, import, export and change many records at once    |

A user with neither role is refused, also one who comes in through an identity
provider, and is signed out of Keycloak and the other apps at once. The CRM has no
sign-in page of its own: it goes straight to Keycloak's, and a user who is signed
in there already goes straight in. A CRM account is made at the first sign-in; name, email address and rights follow Keycloak at every
sign-in. A role taken away counts from the next sign-in, so within 12 hours. End
the user's sessions in Keycloak to make it count at once.

`CRM_IDP_HINT` takes everyone straight to one identity provider, past
Keycloak's own sign-in page.

Signing out of the CRM also signs the user out of Keycloak and the other apps,
and then goes to `CRM_HOME_URL`, or to the CRM when that is empty. With RBA, use
`CRM_HOME_URL=${RBA_URL}` for its landing page.

There is one local account, `crmadmin` with `CRM_ADMIN_PASSWORD`, for EspoCRM's
own settings: open `<CRM_URL>/?local` and then the arrow on that page. It signs in
from anywhere the site can be reached, so give it a long password.

### Example data and your own data

Load invented organisations, contacts, activities and tasks to try the CRM, and
remove them again:

```
docker compose --profile crm exec -u www-data crm-web bin/command iou-mock-data load
docker compose --profile crm exec -u www-data crm-web bin/command iou-mock-data remove
```

`remove` deletes the example records, with any changes and notes made on them.
Records your users added stay.

To bring in your own list, fill in the two CSV files in `deploy/compose/crm/csv/`:
first `organisations.csv`, then `contacts.csv`, which finds the organisation by
its exact name. Delete the example lines. A `crm-admin` imports them at
`<CRM_URL>/#Import`: choose the kind of record and the file, set the field
delimiter to `;` and the date format to that of your file (`YYYY-MM-DD` in the
example), and check the columns on the next page. An import can be undone from its
result page.

| Column             | Values                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------- |
| `relationTypes`    | one or more, with commas: `partner`, `supplier`, `stakeholder`, `institution`, `other` |
| `relationStatus`   | `prospect`, `active`, `dormant`, `former`                                              |
| `importance`       | `high`, `normal`, `low`                                                                |
| `decisionRole`     | empty, `decision-maker`, `influencer`, `advisor`, `executor`, `informed`               |
| `preferredChannel` | empty, `email`, `phone`, `teams`, `in-person`                                          |

### Switch it off

```
docker compose --profile crm stop crm-web crm-jobs
```

Then leave `crm` out of your profiles, and empty `RBA_CRM_URL`. The site answers
502; the data stays, and is there when you switch the CRM on again.

### Back-up

Back up the database and the three volumes together, with the CRM stopped:

```
docker compose --profile own exec -T postgres pg_dump -U postgres -Fc crm > crm.dump
docker compose --profile crm run --rm --no-deps -T --entrypoint tar crm-jobs \
  -czf - data custom client/custom > crm-files.tgz
```

To restore, with the CRM stopped:

```
docker compose --profile own exec -T postgres pg_restore -U postgres --clean --if-exists -d crm < crm.dump
docker compose --profile crm run --rm --no-deps -T --entrypoint tar crm-jobs -xzf - < crm-files.tgz
```

### The CRM with your own services

Without `own`, `crm-database` and `crm-realm` skip, and you prepare both:

- **PostgreSQL 15 or later**: a role and an empty database it owns. Set
  `CRM_DB_HOST`, and `CRM_DB_PORT`, `CRM_DB_NAME` and `CRM_DB_USER` if they are not
  `5432`, `crm` and `crm`.
- **Keycloak**: the realm roles `crm-user` and `crm-admin`, and a confidential
  client `crm` with the secret in `CRM_OIDC_CLIENT_SECRET`, standard flow only,
  redirect URI `<CRM_URL>/oauth-callback.php`, post-logout redirect URIs
  `<CRM_URL>` and your `CRM_HOME_URL`, and backchannel logout URL
  `<CRM_URL>/api/v1/Oidc/backchannelLogout`. It needs four mappers into the ID
  token: `email`, `given_name`, `family_name`, and the realm roles as a
  multivalued claim `crm_roles`. `keycloak/crm-realm.sh` holds the exact values.

## The settings

The tables of every setting are in the main README: the LDE images under
[Container images](../README.md#container-images), the TTL editor's in its own
repository's README under "Container image", RBA's in
[`docs/container-images.md`](https://github.com/open-regels/ronl-business-api/blob/acc/docs/container-images.md)
in its repository. This is what `compose.yaml` sets from `.env`.

**`lde-backend`**

| Variable                                                                                                     | From `.env`                               |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `DEPLOYMENT_ENV`                                                                                             | `DEPLOYMENT_ENV`, default `prod`          |
| `PUBLIC_URL`                                                                                                 | `LDE_URL`                                 |
| `CORS_ORIGIN`                                                                                                | `LDE_URL`,`EDITOR_URL`,`RBA_URL`          |
| `DATABASE_URL`                                                                                               | `DATABASE_URL` (empty: asset storage off) |
| `OPERATON_BASE_URL`, `OPERATON_USERNAME`, `OPERATON_PASSWORD`                                                | the same names; required                  |
| `KEYCLOAK_URL`, `KEYCLOAK_REALM`, `AUTH_CLIENTS`                                                             | the same names                            |
| `TRIPLYDB_BASE_URL`, `TRIPLYDB_ACCOUNT`, `TRIPLYDB_ENDPOINT`, `TRIPLYDB_ALLOWED_HOSTS`, `TRIPLYDB_API_TOKEN` | the same names                            |
| `DSO_API_KEY`, `DSO_API_KEY_PROD`, `LOG_LEVEL`                                                               | the same names                            |

With `DEPLOYMENT_ENV=prod` the backend refuses to start without the Operaton
credentials and `KEYCLOAK_URL`, and does not trust our test client. Test deploys
without sign-in (`TEST_DEPLOY_ENABLED`) stay off.

**`lde-frontend`**: `BACKEND_URL`=`LDE_URL`, `KEYCLOAK_URL`, `KEYCLOAK_REALM`,
`KEYCLOAK_CLIENT_ID`=`LDE_KEYCLOAK_CLIENT_ID` (default `linked-data-explorer`),
`CPSV_EDITOR_URL`=`EDITOR_URL`, `OPERATON_URL`.

**`ttl-editor`**: `BACKEND_URL`=`LDE_URL`, `KEYCLOAK_URL`, `KEYCLOAK_REALM`,
`KEYCLOAK_CLIENT_ID`=`EDITOR_KEYCLOAK_CLIENT_ID` (default `ttl-editor`),
`OPERATON_URL`.

**`rba-backend`** (profile `rba`)

| Variable                                                      | From `.env`                                                                     |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `DEPLOYMENT_ENV`                                              | `RBA_DEPLOYMENT_ENV`, default `production`                                      |
| `PUBLIC_URL`, `CORS_ORIGIN`                                   | `RBA_URL`                                                                       |
| `TRUST_PROXY`                                                 | `true` (behind Caddy)                                                           |
| `SECURE_COOKIES`                                              | `false`; `true` with `compose.https.yaml`                                       |
| `DATABASE_URL`                                                | `RBA_DATABASE_URL`                                                              |
| `OPERATON_BASE_URL`, `OPERATON_USERNAME`, `OPERATON_PASSWORD` | the LDE backend's: the same engine and account                                  |
| `ANTHROPIC_API_KEY`                                           | `ANTHROPIC_API_KEY`; empty only in the trial set-up (a stand-in is passed then) |
| `LLM_STUB_ENABLED`                                            | `RBA_LLM_STUB_ENABLED`, default `false`                                         |
| `LDE_API_URL`                                                 | the LDE backend inside the network (`http://lde-backend:8080/v1`)               |
| `KEYCLOAK_URL`, `KEYCLOAK_REALM`                              | the same names                                                                  |
| `KEYCLOAK_CLIENT_ID`, `JWT_AUDIENCE`                          | `ronl-business-api`                                                             |
| `JWT_ISSUER`                                                  | `KEYCLOAK_URL`/realms/`KEYCLOAK_REALM`                                          |
| `VALIDSIGN_STUB_MODE`, `EDOCS_STUB_MODE`, `DOCCLE_STUB_MODE`  | `true`                                                                          |
| `MCP_ENABLED`                                                 | `false`                                                                         |
| `LOG_LEVEL`                                                   | `LOG_LEVEL`                                                                     |

**`rba-frontend`** (profile `rba`): `API_URL`=`RBA_URL`/v1, `KEYCLOAK_URL`,
`KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID`=`ronl-business-api`,
`LDE_API_URL`=`LDE_URL`/v1, `OPERATON_URL`.

**RBA's integrations are stubbed or off**: signing (ValidSign), the eDOCS archive
and Doccle run as stubs, the assistant's MCP sources are off, and there is no
Redis (`/v1/health` reports the cache as down; RBA works without it). OpenAI as
a second model, use cases from GitLab and the media monitoring source are not
set, so they stay off. The stack does not set any of them up; RBA's
`docs/container-images.md` names the settings that switch each one on.

**`rba-preflight`** refuses to start RBA, and names the setting, while
`RBA_DB_PASSWORD` is empty or a placeholder, `RBA_URL` is not an origin, a host in
`RBA_DATABASE_URL`, `KEYCLOAK_URL` or `OPERATON_BASE_URL` does not resolve, or
`ANTHROPIC_API_KEY` breaks this rule:

- **On a server** (an `https://` `RBA_URL`, `compose.https.yaml`, an
  `HTTP_BIND` other than `127.0.0.1`, `::1` or `localhost`, or
  `RBA_DEPLOYMENT_ENV` `production` or `prod`): a real key is required, and
  `RBA_LLM_STUB_ENABLED=true` is refused.
- **On a local trial**: either a real key, or the trial set-up of
  [With RBA](#with-rba) (stub on, key empty).

### CORS_ORIGIN

The LDE backend answers browser calls only from the origins in `CORS_ORIGIN`.
The compose file sets three: the explorer's; the editor's, since the editor
validates, deploys, evaluates and publishes through this backend; and RBA's,
since RBA's frontend reads the LDE bundle list from it. Run an app on another
origin, or point another app at this backend? Add its origin. RBA's own backend
answers browser calls from `RBA_URL` only.

### PUBLIC_URL behind a proxy

`PUBLIC_URL` is where the backend is reached from outside; the OpenAPI documents
(`<LDE_URL>/v1/openapi.json`, `/v2/openapi.json`) name it as their server. Caddy
passes the original `Host` and `X-Forwarded-Proto`, so the backend would get it
right without; the compose file sets it anyway, so a proxy in between that
rewrites `Host` (nginx's default `proxy_set_header Host $proxy_host`) cannot
change it. It must be an origin: `http` or `https`, no path. RBA's backend gets
`RBA_URL` the same way.

### The CSP report endpoint

The explorer sends a report-only Content-Security-Policy whose `connect-src`
admits `BACKEND_URL` and `KEYCLOAK_URL`. Browsers report violations to the
backend at `<LDE_URL>/v1/csp-reports`; that path is part of `/v1`, so Caddy
already routes it. It is not a setting. The backend logs each report.

## Logs

Every container logs to its console: `docker compose logs -f lde-backend`, or
`rba-backend` with the profile `rba`. The compose file rotates Docker's log files
(10 MB, three files per container).

The LDE backend also writes `logs/combined.log` and `logs/error.log`, which never
rotate. The compose file keeps them in a 64 MB in-memory filesystem; they are
lost on a restart, and the backend keeps serving when it is full. Use the
console output.

RBA's backend writes no log files here: the compose file sets its
`LOG_FILE_ENABLED` to `false`, so its console output is its only log.

The one-shots log what they did and exit:
`docker compose --profile own --profile rba logs rba-preflight rba-database rba-realm`
shows which settings the preflight refused, and what the other two added (or
`nothing to add`, or `skipped` without the profile `own`).

## Upgrading

1. Pick the new version; read the digest of each image
   (`docker buildx imagetools inspect ghcr.io/open-regels/<image>:<version>`) and
   verify it (`gh attestation verify ...`).
2. Change the image lines in `.env`: `<image>:<version>@sha256:<digest>` (three,
   and with RBA `RBA_BACKEND_IMAGE` and `RBA_FRONTEND_IMAGE`).
   Take `compose.yaml`, `compose.https.yaml`, `Caddyfile` and `.env.example` from
   the same release too (the `v<version>` tag of this repository), and carry any
   new setting in `.env.example` over to your `.env`: a new image version can
   need a new route or setting.
3. `docker compose pull` and `docker compose up -d` (add `--profile own`, and
   `--profile rba`, if you use them).

The backends run their database migrations at start-up; a failed migration stops
the container and says why in its log. Back up the databases before an upgrade.
The explorer, the editor and RBA are released separately, so their versions
differ.

**Switching RBA on later**, in an installation that ran without it: copy the RBA
block of `.env.example` (from `RBA_BACKEND_IMAGE` to `RBA_DEPLOYMENT_ENV`) into
your `.env`, fill it in as in [With RBA](#with-rba), and start with
`--profile own --profile rba`. The realm and the databases already exist, so the
one-shots make up for the first start: `rba-database` creates the role and
database `rba`, and `rba-realm` adds RBA's client, mappers and roles to the realm
where they are missing (a realm imported before RBA was added to the stack), and
an `RBA_URL` the client does not list yet. They run on every start with `rba`,
and change nothing when everything is there. Without `own`,
see [RBA with your own services](#rba-with-your-own-services).

## Before production

The `own` profile is for evaluation:

- Keycloak runs in development mode (`start-dev`), on its own file database;
- the backend uses Operaton's admin account (the only other account is the
  read-only `publicReader`), and with `rba` RBA signs in to Operaton with that
  same account for now;
- PostgreSQL runs with the stack, and nothing backs it up (for the CRM's data,
  see [Back-up](#back-up));
- Keycloak 23 is end of life and gets no security fixes.

**RBA on a server** needs a real `ANTHROPIC_API_KEY` and
`RBA_DEPLOYMENT_ENV=production` (the default), which switches on RBA's
production-only refusals; the trial set-up is refused (see
[The settings](#the-settings)). Set `RBA_URL` before Keycloak's first start (see
[RBA_URL before the first start](#rba_url-before-the-first-start)), and read
RBA's [current limits](#current-limits), its outbound calls in particular.

**The profile's admin interfaces are closed to the internet by default.** With
`HTTP_BIND=0.0.0.0` or `compose.https.yaml`, Caddy serves every site to anyone
who reaches the port (an `http://*.localhost` site included: a client only has to
send that `Host` header). Two parts of the profile do not belong there:

- Keycloak's admin console (`/admin`, and the `master` realm under
  `/realms/master`), protected by `KEYCLOAK_ADMIN_PASSWORD` alone;
- Operaton's web apps (Cockpit, Tasklist, Admin) and its credentialed REST API,
  where the admin account the backend also uses can deploy processes, and a
  process can run code on the engine.

Operaton's site follows the rules our own production engine runs with
(`operaton-engine-rest.caddy`, copied unchanged from ronl-business-api, where a
test harness proves them): reading the rules (definitions, their XML,
deployments) and evaluating a decision are public, forwarded as the read-only
account `publicReader`, with CORS on those paths only; every other
`/engine-rest` path needs the caller's own credentials (without them: 401).
The `operaton-accounts` one-shot creates `publicReader` and its permissions.
`publicReader` belongs to no tenant, so the public paths do not show
definitions deployed for a tenant (as processes for RBA are).

On top of that, a client outside `ADMIN_ALLOW` gets 403 on Keycloak's admin
console and master realm, on Operaton's web apps, and on every Operaton request
that carries credentials. `ADMIN_ALLOW` takes space-separated CIDRs in `.env`,
such as `ADMIN_ALLOW=192.0.2.0/24 2001:db8::/32` for your administrators'
networks. Unset, it is `private_ranges` (this machine and private networks); set
but empty, it admits no one. What stays open to everyone: the realm `ronl`,
which the apps and the backends use, and Operaton's public read and evaluate
paths. The backends reach Operaton directly (`OPERATON_BASE_URL`), not through
Caddy, so they do not depend on the gate. RBA's site serves only RBA's frontend
and its `/v1` API; it opens no path to Keycloak's admin console or master realm.

The TTL editor is not affected either: its browser never calls Operaton (deploy
and evaluate go through the backend). It only records
`<OPERATON_URL>/engine-rest/decision-definition/key/<key>/evaluate` in the
Turtle it publishes, and that is one of the public paths, so the published
link works for anyone, without credentials.

The gate can only be as good as the address Caddy sees. Where Docker does not
keep the client's address (Docker Desktop, or a connection that goes through
Docker's userland proxy), every client looks like a private address and the
gate is open to all of them. Check from outside the allowlist before you rely
on it; a VPN in front of the server does not have this limit:

```
K=https://keycloak.example.org O=https://operaton.example.org
curl -s -o /dev/null -w "%{http_code}\n" $O/operaton/app/cockpit/   # 403
curl -s -o /dev/null -w "%{http_code}\n" $K/admin/                  # 403
curl -s -o /dev/null -w "%{http_code}\n" $K/realms/master/.well-known/openid-configuration  # 403
curl -s -o /dev/null -w "%{http_code}\n" "$K/realms/master;x/.well-known/openid-configuration"  # 400
curl -s -o /dev/null -w "%{http_code}\n" "$K/admin%3bx/realms"      # 400
curl -s -o /dev/null -w "%{http_code}\n" $K/realms/ronl/.well-known/openid-configuration    # 200
```

Keycloak ignores `;` parameters in a path (`/realms/master;x/...` is the master
realm), so the Keycloak site refuses every path that contains a `;`, encoded or
not, with 400.

Caddy also sends ronl-business-api's Keycloak headers on the Keycloak site
(`X-Frame-Options: SAMEORIGIN`, except on the third-party-cookie check pages
that keycloak-js frames) and its strict headers on Operaton's web apps.
`Strict-Transport-Security` in them only takes effect over HTTPS.

An organisation that runs its own services in production runs them properly:
Keycloak in production mode on a real database, with HTTPS; Operaton with a
service account for each backend that has only what it needs; PostgreSQL with
backups and TLS. And it serves every origin over HTTPS.
