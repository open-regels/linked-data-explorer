# Compose stack

The Linked Data Explorer and the TTL editor from the published images, behind
Caddy. For organisations that run them themselves. The full explanation (the
images, the origins, each service, upgrading) is in
[docs/organisation-guide.md](../../docs/organisation-guide.md).

| File                             | What it is                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------------ |
| `compose.yaml`                   | The stack: Caddy, the backend, the explorer, the editor; profile `own`               |
| `compose.https.yaml`             | Added with `-f` on a server: Caddy on ports 80 and 443 for automatic HTTPS           |
| `.env.example`                   | Every setting, with the images pinned by tag and digest                              |
| `Caddyfile`                      | One site per URL in `.env`                                                           |
| `keycloak/ronl-realm.json`       | Realm `ronl` for the `own` profile: two public clients, role `lde-author`            |
| `postgres/init-databases.sh`     | Creates the databases `lde` and `operaton` on the first start                        |
| `operaton-engine-rest.caddy`     | Public read and evaluate paths of Operaton; copied unchanged from ronl-business-api  |
| `operaton/provision-accounts.sh` | Creates Operaton's read-only `publicReader`; copied unchanged from ronl-business-api |

## Try it on one machine

Needs Docker with Compose v2.20 or later, and port 80 free (or another port, see
`HTTP_PORT` in `.env.example`).

```
cd deploy/compose
cp .env.example .env
# Replace every change-me-... value in .env, for example with: openssl rand -hex 24
docker compose --profile own up -d --wait
```

The profile `own` adds a local Keycloak, Operaton and PostgreSQL, for evaluation.
Then open:

- <http://lde.localhost>: the Linked Data Explorer (its API under `/v1` and `/v2`);
- <http://editor.localhost>: the TTL editor;
- <http://keycloak.localhost/admin>: Keycloak's admin console (`KEYCLOAK_ADMIN`);
- <http://operaton.localhost>: Operaton (`OPERATON_USERNAME`).

The realm has no users. To sign in, create one and give it the realm role
`lde-author`: see "Users and the role lde-author" in the guide.

Stop with `docker compose --profile own down`; add `-v` to delete the data as well.

On a server with HTTPS, see "HTTPS on a server" in the guide (`compose.https.yaml`,
Compose 2.24.4 or later), and "Before production" before you publish the profile.

Without the profile, `docker compose up -d` starts Caddy and the three apps only,
against the Keycloak, Operaton and PostgreSQL you name in `.env`: your own, or
ours after we set them up for you (see the guide).
