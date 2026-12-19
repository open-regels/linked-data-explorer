# The stack action starts the backend image (#425, follow-up)

Date: 16 December 2026. Status: short design, for approval. Two pull requests:
this repository first, then the TTL editor's pin.

## Intent

`backend: 'true'` builds the backend from the action's own commit today: `npm
ci` in the action's checkout, a build, then `node dist/index.js` under `nohup`.
Since the GHCR work the backend exists as a signed image,
`ghcr.io/open-regels/lde-backend`, tagged by release and pinned by version and
digest in `deploy/compose/.env.example`. The action starts that image instead.

For a consumer (the TTL editor, RBA later) the backend is a dependency, pinned
on purpose: a red pull request there points at the consumer's change, not at
LDE moving underneath it. The stable image is what production talks to.
LDE's own E2E keeps testing each pull request's own backend through its
harness, unchanged. The reverse check, the editor's journeys against an LDE
pull request's backend, is #460.

## Decisions (owner, 16 December 2026)

- **Stable by default.** A new input `backend-image`, default the stable pin,
  `ghcr.io/open-regels/lde-backend:<version>@sha256:<digest>`, the same value
  as `LDE_BACKEND_IMAGE` in `deploy/compose/.env.example`.
- **`acc` on request.** A consumer that needs unreleased work names an `acc`
  build, `ghcr.io/open-regels/lde-backend:sha-<commit>@sha256:<digest>`.
- **Image only.** The source build goes, with its Node 24 requirement.

## How

- **Input check:** `backend-image` must be
  `ghcr.io/open-regels/lde-backend:<tag>@sha256:<64 hex>`. A tag without a
  digest, or another image, is refused by name, before anything starts.
- **Start:** `docker run -d --name lde-backend --network host` with the same
  settings as now (`backend-env.json` plus the per-run values), `HOST=127.0.0.1`
  and `PORT=<backend-port>`. On the host network the container reaches
  Operaton, Keycloak and Postgres on `localhost` as the source build did, so
  the token issuer stays `http://localhost:8080`, and the backend stays off
  the network.
- **Wait:** `wait-for.sh` on `/v1/health/ready`, 120 s. `WAIT_CONTAINER`, next
  to `WAIT_PID`, fails the wait at once when the container has stopped. On
  failure, the container's log.
- **`backend-log` stays:** `docker logs -f lde-backend` writes to the same file
  in the background, so consumers' failure steps keep working.
- **One pin, two places, kept equal:** a support test fails when the action's
  default differs from `LDE_BACKEND_IMAGE` in `.env.example`.
  `/bump-release` step 8 moves both in its `chore(compose)` pull request.
- **Records:** the action's README (inputs, `acc` example, the container name
  `lde-backend` for cleanup), `SECURITY-PIPELINE.md` (the backend image is
  pinned by digest and signed; no build in consumers), the plan for #425.

## The TTL editor's pull request

Moves its pin to the merge commit. Its `Stop the LDE stack` step stops the
`lde-backend` container instead of the process; without that it would find
the container left and refuse to deploy.

## Approaches considered

- Keep the source build as an option beside the image: two paths, the Node 24
  requirement, for a case no consumer has. Not chosen.
- A moving tag (`stable`, `acc`) without a digest: not reproducible, and the
  check would not know what ran. Refused by the input check.

## Done when

`Stack action (backend)` passes on the stable image; the input check refuses
an undigested or foreign image; the test keeps the action's pin equal to the
compose pin; and the TTL editor's deploy jobs pass on the new pin.
