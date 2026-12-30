# Compose stack

The Linked Data Explorer and the TTL editor from the published images, behind
Caddy, and with the opt-in profile `rba` the RONL Business API (RBA) as well.
For organisations that run them themselves. The full explanation (the images,
the origins, each service, RBA's tenants, upgrading) is in
[docs/organisation-guide.md](../../docs/organisation-guide.md).

| File                             | What it is                                                                                                            |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `compose.yaml`                   | The stack: Caddy, the backend, the explorer, the editor; profiles `own`, `rba` and `crm`                              |
| `compose.https.yaml`             | Added with `-f` on a server: Caddy on ports 80 and 443 for automatic HTTPS                                            |
| `.env.example`                   | Every setting, with the images pinned by tag and digest                                                               |
| `Caddyfile`                      | One site per URL in `.env`                                                                                            |
| `keycloak/ronl-realm.json`       | Realm `ronl` for the `own` profile: three public clients, roles `lde-author`, `citizen`, `caseworker`, `admin`        |
| `keycloak/rba-realm.sh`          | Adds RBA's client, mappers and roles to an existing realm `ronl` (one-shot `rba-realm`)                               |
| `postgres/init-databases.sh`     | Creates the databases `lde` and `operaton` on the first start                                                         |
| `postgres/rba-database.sh`       | Creates the role and database `rba` when missing (one-shot `rba-database`)                                            |
| `crm/`                           | The CRM: its preflight and CSV templates; the rest is in the image `iou-crm`                                          |
| `keycloak/crm-realm.sh`          | Adds the CRM's client, mappers and roles to the realm (one-shot `crm-realm`); copied unchanged from ronl-business-api |
| `postgres/crm-database.sh`       | Creates the role and database `crm` when missing (one-shot `crm-database`); copied unchanged from ronl-business-api   |
| `operaton-engine-rest.caddy`     | Public read and evaluate paths of Operaton; copied unchanged from ronl-business-api                                   |
| `operaton/provision-accounts.sh` | Creates Operaton's read-only `publicReader`; copied unchanged from ronl-business-api                                  |

## Try it on one machine

Needs Docker with Compose v2.20 or later, and port 80 free (or another port, see
`HTTP_PORT` in `.env.example`).

```
cd deploy/compose
cp .env.example .env
# Replace every change-me-... value in .env, for example with: openssl rand -hex 24
docker compose --profile own up -d
docker compose --profile own ps -a
```

(no `--wait`: on a stack that has run before, it can count the one-shot
`operaton-accounts`, which has exited, as a failure). The profile `own` adds a
local Keycloak, Operaton and PostgreSQL, for evaluation. Then open:

- <http://lde.localhost>: the Linked Data Explorer (its API under `/v1` and `/v2`);
- <http://editor.localhost>: the TTL editor;
- <http://keycloak.localhost/admin>: Keycloak's admin console (`KEYCLOAK_ADMIN`);
- <http://operaton.localhost>: Operaton (`OPERATON_USERNAME`).

The realm has no users. To sign in, create one and give it the realm role
`lde-author`: see "Users and the role lde-author" in the guide.

Stop with `docker compose --profile own down` (add `--profile rba` if you started
it, or RBA's containers keep running); add `-v` to delete the data as well.

### With the RONL Business API

RBA is opt-in: without `--profile rba` nothing of it starts. To try it without
an Anthropic key, set in `.env` `RBA_LLM_STUB_ENABLED=true`,
`RBA_DEPLOYMENT_ENV=trial` and `ANTHROPIC_API_KEY=` (empty; do not generate a
value for it), replace `RBA_DB_PASSWORD`'s `change-me-` value, and start:

```
docker compose --profile own --profile rba up -d
docker compose --profile own --profile rba ps -a
```

(no `--wait`: on a stack that has run before, it can count a one-shot that has
exited as a failure). Then open <http://rba.localhost> too. An RBA user needs the role `caseworker` or `citizen`
and a `municipality` that is one of RBA's tenants, such as `flevoland`: see "RBA
users: caseworkers and citizens" and "RBA: tenants and a first process" in the
guide. Stop with `docker compose --profile own --profile rba down`.

### With the CRM

The CRM is opt-in as well: replace the `change-me-` values of `CRM_DB_PASSWORD`,
`CRM_ADMIN_PASSWORD` and `CRM_OIDC_CLIENT_SECRET`, add `--profile crm` and open
<http://crm.localhost>. A user needs the realm role `crm-user` or `crm-admin`. See
"The CRM" in the guide.

## Other set-ups

On a server with HTTPS, see "HTTPS on a server" in the guide (`compose.https.yaml`,
Compose 2.24.4 or later), and "Before production" before you publish the profile.
RBA on a server needs a real `ANTHROPIC_API_KEY`.

Without the profile `own`, `docker compose up -d` starts Caddy and the three apps
only, against the Keycloak, Operaton and PostgreSQL you name in `.env`: your own,
or ours after we set them up for you (see the guide). `docker compose --profile
rba up -d` adds RBA against those services; create its database and realm client
first, as "RBA with your own services" in the guide says.
