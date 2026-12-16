# Running the Linked Data Explorer and the TTL editor in your organisation

This guide is for an organisation that wants to run the Linked Data Explorer
(LDE) and the TTL editor itself, from the container images we publish, instead
of using our hosted tiers. It is written for the person who installs and runs
them: someone at home with Docker, a reverse proxy and an identity provider.

What you get is the compose stack in [`deploy/compose/`](../deploy/compose/):
Caddy in front of the LDE backend, the LDE frontend and the TTL editor. For each
service the apps depend on (Keycloak, Operaton, PostgreSQL, TriplyDB) you choose
whether you run your own or use ours.

## Contents

- [What runs where](#what-runs-where)
- [The images](#the-images)
- [Try it on one machine](#try-it-on-one-machine)
- [Two origins](#two-origins)
- [Each service: your own or ours](#each-service-your-own-or-ours)
- [Keycloak](#keycloak)
- [The settings](#the-settings)
- [Logs](#logs)
- [Upgrading](#upgrading)
- [Before production](#before-production)

## What runs where

```
                      browser
                         |
                 Caddy (one port: 80, or 443 with HTTPS)
     ____________________|______________________________________
    |                         |                 |               |
 LDE_URL                  EDITOR_URL     LOCAL_KEYCLOAK_URL  LOCAL_OPERATON_URL
  /v1 /v2 /api -> lde-backend   ttl-editor      keycloak      operaton
  everything else -> lde-frontend              (profile own)  (profile own)

 lde-backend -> PostgreSQL (assets), Operaton (deploy, evaluate),
                Keycloak (token keys), TriplyDB (read, publish)
```

| Container      | Image                              | Listens on |
| -------------- | ---------------------------------- | ---------- |
| `lde-backend`  | `ghcr.io/open-regels/lde-backend`  | 8080       |
| `lde-frontend` | `ghcr.io/open-regels/lde-frontend` | 8080       |
| `ttl-editor`   | `ghcr.io/open-regels/ttl-editor`   | 8080       |

All three run as a non-root user, contain no secret and none of our hostnames, and
take every setting from the environment at start-up.

## The images

Every push to our `acc` branch publishes the three images; every release adds a
version. Tags:

- `<version>`, such as `2026.12.6`: a release. A version tag never moves.
- `sha-<full commit sha>`: one commit.
- `stable` and `acc`: the newest release and the newest acceptance build. These
  move; do not run them.

**Pin each image by tag and digest**, `<image>:<tag>@sha256:<digest>`. The
digest decides what runs; the tag tells a reader what it is. `.env.example` does
this for all three. Read the digest of a tag with:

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
```

A verified image was built by the `images.yml` workflow of
`open-regels/linked-data-explorer` (the first two) or `open-regels/ttl-editor`.
The images are public: pulling needs no account.

The third-party images in `compose.yaml` (Caddy, and for the `own` profile
Keycloak, Operaton and PostgreSQL) are pinned the same way.

## Try it on one machine

```
cd deploy/compose
cp .env.example .env
# Replace every change-me-... value, for example with: openssl rand -hex 24
docker compose --profile own up -d --wait
```

The profile `own` adds a Keycloak, an Operaton and a PostgreSQL. They are for
evaluation (see [Before production](#before-production)). The stack refuses to
start the profile while a secret is empty or still a `change-me-` placeholder.

Open <http://lde.localhost> and <http://editor.localhost>. Browsers send every
`*.localhost` name to this machine and treat it as a secure context, so plain
HTTP is enough here. The realm starts without users: create one as in
[Users and the role lde-author](#users-and-the-role-lde-author) to sign in.

Port 80 taken? Set `HTTP_PORT`, and add the port to every URL in `.env`:

```
HTTP_PORT=8090
LDE_URL=http://lde.localhost:8090
EDITOR_URL=http://editor.localhost:8090
LOCAL_KEYCLOAK_URL=http://${LOCAL_KEYCLOAK_HOST}:8090
LOCAL_OPERATON_URL=http://operaton.localhost:8090
```

Never write `:80` or `:443`: browsers leave the default port out of an origin,
and Keycloak, CORS and the redirect URIs compare origins exactly.

## Two origins

The explorer and the editor are each built for the root path `/`; neither runs
under a sub-path. So each gets an origin of its own:

- `LDE_URL`: the explorer, and the LDE backend on the same origin. Caddy sends
  `/v1/*`, `/v2/*` and `/api/*` (the deprecated aliases the explorer still calls)
  to the backend, everything else to the explorer.
- `EDITOR_URL`: the TTL editor. It calls the LDE backend at `LDE_URL`, cross-origin.

The `own` profile adds `LOCAL_KEYCLOAK_URL` and `LOCAL_OPERATON_URL`.

Every Caddy site address is one of these URLs. An `http://` URL is served on its
port; an `https://` URL makes Caddy obtain and renew a certificate for its host.

**Keycloak must share the apps' registrable domain.** Both apps finish a sign-in
with a silent check in a hidden frame on Keycloak, which only works when the
browser sends Keycloak's cookies into that frame. It does so without question
when Keycloak and the app are the same site: `keycloak.example.org` with
`lde.example.org` and `editor.example.org`, all over HTTPS. A Keycloak on another
domain (ours, used from yours, included) depends on third-party cookies, which
Safari, Firefox's Total Cookie Protection and Chrome's incognito mode block or
partition: the page may reload, or the sign-in may not stick. On `*.localhost`
each name counts as a site of its own, so there too the sign-in may reload the
page or behave differently per browser; that is a limit of the evaluation set-up.

### HTTPS on a server

1. Point DNS for every hostname at the server, and open ports 80 and 443.
2. Use `https://` URLs without a port in `.env`, all on one domain:

   ```
   LDE_URL=https://lde.example.org
   EDITOR_URL=https://editor.example.org
   # with the own profile, also:
   LOCAL_KEYCLOAK_HOST=keycloak.example.org
   LOCAL_KEYCLOAK_URL=https://${LOCAL_KEYCLOAK_HOST}
   LOCAL_OPERATON_URL=https://operaton.example.org
   ```

   With the own profile, `KEYCLOAK_URL` and `OPERATON_URL` follow the `LOCAL_`
   ones; the backend still reaches Keycloak through Caddy at that https URL.
   Without it, set `KEYCLOAK_URL` and `OPERATON_URL` to your services.

3. Start with [`compose.https.yaml`](../deploy/compose/compose.https.yaml) added:
   it publishes 80 and 443 (TCP, and UDP for HTTP/3) on every address instead of
   the single `HTTP_PORT` mapping. Caddy needs port 80 for redirects and
   certificate challenges, and keeps its certificates in the `caddy-data` volume.

   ```
   docker compose -f compose.yaml -f compose.https.yaml up -d
   ```

   Or put `COMPOSE_FILE=compose.yaml:compose.https.yaml` in `.env` and leave out
   the `-f` options. `HTTP_PORT` and `HTTP_BIND` then no longer apply.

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

| Service    | Your own                                                                                                                       | Ours: what we set up for you                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Keycloak   | Any Keycloak (or the `own` profile's); see [Keycloak](#keycloak)                                                               | Clients for your two origins; how your authors get their role, and which realm and `AUTH_CLIENTS` your backend trusts, is part of the setup and the security check |
| Operaton   | Any Operaton 2.x with its REST API; an account for the backend                                                                 | An Operaton account with its own tenant                                                                                                                            |
| PostgreSQL | Any PostgreSQL (we run 16); a database and a role that owns it. The backend creates its tables at start-up                     | A database and a role on our PostgreSQL, reached over TLS from your addresses only                                                                                 |
| TriplyDB   | An account on any TriplyDB: `TRIPLYDB_BASE_URL`, `TRIPLYDB_ALLOWED_HOSTS`, `TRIPLYDB_ACCOUNT`; `TRIPLYDB_API_TOKEN` to publish | Reading our public datasets needs nothing (the default in `.env.example`); publishing to ours needs an account                                                     |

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

## Keycloak

The backend accepts a Bearer token on its state-changing routes (deploying,
saving assets, publishing) when the token:

- is signed by realm `KEYCLOAK_REALM` (default `ronl`) at `KEYCLOAK_URL`, with
  that exact URL as its issuer;
- was issued to one of `AUTH_CLIENTS` (its `azp`); default
  `linked-data-explorer,ttl-editor`;
- carries the realm role `lde-author`.

**The browser and the backend must reach Keycloak at the same URL**, because the
backend compares the token's issuer with `KEYCLOAK_URL`. In the `own` profile
Caddy carries the Keycloak host as a network alias, so the backend's
`http://keycloak.localhost` reaches Keycloak through Caddy, as the browser does.

### Your own realm

Create in the realm (or import [`keycloak/ronl-realm.json`](../deploy/compose/keycloak/ronl-realm.json),
which holds exactly this; Keycloak fills in `${LDE_URL}` and `${EDITOR_URL}`
from its environment on import):

- a realm role `lde-author`;
- a client `linked-data-explorer`: public (client authentication off), standard
  flow on, direct access grants off, PKCE method `S256`, valid redirect URI
  `<LDE_URL>/*`, web origin `<LDE_URL>`, post-logout redirect URI `<LDE_URL>/*`;
- a client `ttl-editor`: the same, for `<EDITOR_URL>`.

Other client IDs? Set `LDE_KEYCLOAK_CLIENT_ID`, `EDITOR_KEYCLOAK_CLIENT_ID` and
`AUTH_CLIENTS` to match. Another realm name? Set `KEYCLOAK_REALM`.

The `own` profile imports the realm on Keycloak's first start only. Changed a URL
later? Change the client in the admin console, or start over with
`docker compose --profile own down -v` (which deletes all data).

### First start only

The `own` profile stores what `.env` gives it on its first start, in its
volumes, and does not read it again: the realm import, `KEYCLOAK_ADMIN_PASSWORD`,
`OPERATON_USERNAME` and `OPERATON_PASSWORD` (the Operaton admin account),
`OPERATON_PUBLIC_READER_PASSWORD` (Operaton's read-only account `publicReader`),
`POSTGRES_PASSWORD`, `LDE_DB_PASSWORD` and `OPERATON_DB_PASSWORD`. Changing one of
them in `.env` later does not change the stored one; the containers that use it
then fail to sign in. Change the password in the service first (Keycloak's admin
console, Operaton's admin app, `ALTER ROLE ... PASSWORD` in PostgreSQL), then in
`.env`, then `docker compose --profile own up -d`.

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

## The settings

The tables of every setting are in the main README: the LDE images under
[Container images](../README.md#container-images), the TTL editor's in its own
repository's README under "Container image". This is what `compose.yaml` sets
from `.env`.

**`lde-backend`**

| Variable                                                                                                     | From `.env`                               |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `DEPLOYMENT_ENV`                                                                                             | `DEPLOYMENT_ENV`, default `prod`          |
| `PUBLIC_URL`                                                                                                 | `LDE_URL`                                 |
| `CORS_ORIGIN`                                                                                                | `LDE_URL`,`EDITOR_URL`                    |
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
`CPSV_EDITOR_URL`=`EDITOR_URL`.

**`ttl-editor`**: `BACKEND_URL`=`LDE_URL`, `KEYCLOAK_URL`, `KEYCLOAK_REALM`,
`KEYCLOAK_CLIENT_ID`=`EDITOR_KEYCLOAK_CLIENT_ID` (default `ttl-editor`),
`OPERATON_URL`.

### CORS_ORIGIN

The backend answers browser calls only from the origins in `CORS_ORIGIN`. The
compose file sets both: the explorer's, and the editor's, since the editor
validates, deploys, evaluates and publishes through this backend. Run the editor
on another origin, or point another app at this backend? Add its origin.

### PUBLIC_URL behind a proxy

`PUBLIC_URL` is where the backend is reached from outside; the OpenAPI documents
(`<LDE_URL>/v1/openapi.json`, `/v2/openapi.json`) name it as their server. Caddy
passes the original `Host` and `X-Forwarded-Proto`, so the backend would get it
right without; the compose file sets it anyway, so a proxy in between that
rewrites `Host` (nginx's default `proxy_set_header Host $proxy_host`) cannot
change it. It must be an origin: `http` or `https`, no path.

### The CSP report endpoint

The explorer sends a report-only Content-Security-Policy whose `connect-src`
admits `BACKEND_URL` and `KEYCLOAK_URL`. Browsers report violations to the
backend at `<LDE_URL>/v1/csp-reports`; that path is part of `/v1`, so Caddy
already routes it. It is not a setting. The backend logs each report.

## Logs

Every container logs to its console: `docker compose logs -f lde-backend`. The
compose file rotates Docker's log files (10 MB, three files per container).

The backend also writes `logs/combined.log` and `logs/error.log`, which never
rotate. The compose file keeps them in a 64 MB in-memory filesystem; they are
lost on a restart, and the backend keeps serving when it is full. Use the
console output.

## Upgrading

1. Pick the new version; read the digest of each image
   (`docker buildx imagetools inspect ghcr.io/open-regels/<image>:<version>`) and
   verify it (`gh attestation verify ...`).
2. Change the three image lines in `.env`: `<image>:<version>@sha256:<digest>`.
   Take `compose.yaml`, `compose.https.yaml`, `Caddyfile` and `.env.example` from
   the same release too (the `v<version>` tag of this repository), and carry any
   new setting in `.env.example` over to your `.env`: a new image version can
   need a new route or setting.
3. `docker compose pull` and `docker compose up -d` (add `--profile own` if you use
   it).

The backend runs its database migrations at start-up; a failed migration stops
the container and says why in its log. Back up the database before an upgrade.
The explorer and the editor are released separately, so their versions differ.

## Before production

The `own` profile is for evaluation:

- Keycloak runs in development mode (`start-dev`), on its own file database;
- the backend uses Operaton's admin account (the only other account is the
  read-only `publicReader`);
- PostgreSQL runs with the stack, and nothing backs it up;
- Keycloak 23 is end of life and gets no security fixes.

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

On top of that, a client outside `ADMIN_ALLOW` gets 403 on Keycloak's admin
console and master realm, on Operaton's web apps, and on every Operaton request
that carries credentials. `ADMIN_ALLOW` takes space-separated CIDRs in `.env`,
such as `ADMIN_ALLOW=192.0.2.0/24 2001:db8::/32` for your administrators'
networks. Unset, it is `private_ranges` (this machine and private networks); set
but empty, it admits no one. What stays open to everyone: the realm `ronl`,
which the apps and the backend use, and Operaton's public read and evaluate
paths. The backend reaches Operaton directly (`OPERATON_BASE_URL`), not through
Caddy, so it does not depend on the gate.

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
service account for the backend that has only what it needs; PostgreSQL with
backups and TLS. And it serves every origin over HTTPS.
