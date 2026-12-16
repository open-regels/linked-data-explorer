# TriplyDB reads follow the backend's settings (LDE #335)

Step 2 of "TTL and LDE as container images on GHCR". Since ttl-editor #234 the
editors publish to the TriplyDB the backend is configured for
(`TRIPLYDB_BASE_URL`, `TRIPLYDB_ACCOUNT`, `TRIPLYDB_API_TOKEN`). The reads
still hard-code `api.open-regels.triply.cc` and the `stevengort` account. This
step makes every read follow the same two settings, so pointing a stack at
another TriplyDB moves the reads with the writes. ACC and PROD keep their
values and behaviour.

## Today

ACC and PROD set `TRIPLYDB_ENDPOINT` (the DMN-discovery endpoint),
`TRIPLYDB_ACCOUNT=stevengort` and a token. Neither sets `TRIPLYDB_BASE_URL`,
so both use the code's default, `https://api.open-regels.triply.cc`.

| Where                                            | What it hard-codes                                                      |
| ------------------------------------------------ | ----------------------------------------------------------------------- |
| LDE `utils/constants.ts`                         | The preset endpoints (DMN Discovery, RONL) and the one selected on load |
| LDE `services/defaultTestCases.ts`               | The `facts` endpoint for the example test cases                         |
| LDE `RopaEditor/RopaRecordEditor.tsx`            | The RONL endpoint for the services list                                 |
| LDE `utils/logoResolver.ts`                      | TriplyDB asset URLs recognised by the `triply.cc` domain                |
| Backend `GET /v1/triplydb/assets`                | The host it lists assets on, and the fallback asset URL                 |
| Backend `sparql.service.ts`, `vendor.service.ts` | The host for logo resolution; asset URLs recognised by `triply.cc`      |
| TTL `hooks/useEditorState.js`                    | The RONL endpoint for the concepts picker                               |

Every endpoint has one shape:
`<base URL>/datasets/<account>/<dataset>/services/<dataset>/sparql`. Only the
dataset differs: `DMN-discovery`, `RONL` and `facts`. TriplyDB treats dataset
names case-insensitively, so TTL's `ronl` and LDE's `RONL` are the same
dataset; its canonical name is `RONL`.

## The design

The owner decided on 16 December 2026: the backend is the one source, and the
dataset names are fixed in code.

### The backend: one read target

- **The settings.** `TRIPLYDB_BASE_URL` and `TRIPLYDB_ACCOUNT` now say where
  the backend reads as well as where it publishes. Their defaults and checks
  are unchanged: the base URL defaults to `https://api.open-regels.triply.cc`
  and must be an `https:` host in `TRIPLYDB_ALLOWED_HOSTS`. In `config.ts`
  they move from `triplydb.publish` to `triplydb`. The token stays a
  publish-only setting.
- **The datasets** are constants in one backend module: `DMN-discovery`,
  `RONL` and `facts`. An organisation running its own TriplyDB creates
  datasets with these names; the step 4 guide says so.
- **`GET /v1/triplydb/read-target`**, public, needs no token:

  ```json
  {
    "baseUrl": "https://api.open-regels.triply.cc",
    "account": "stevengort",
    "endpoints": {
      "dmnDiscovery": "https://api.open-regels.triply.cc/datasets/stevengort/DMN-discovery/services/DMN-discovery/sparql",
      "ronl": "https://api.open-regels.triply.cc/datasets/stevengort/RONL/services/RONL/sparql",
      "facts": "https://api.open-regels.triply.cc/datasets/stevengort/facts/services/facts/sparql"
    }
  }
  ```

  It answers 503 (a Problem) when `TRIPLYDB_ACCOUNT` is unset or the base URL
  is refused, the same check publishing uses, and logs the reason at start-up.
  `publish-target` keeps its contract.

- **`TRIPLYDB_ENDPOINT` becomes optional.** Unset, it defaults to the read
  target's `dmnDiscovery` endpoint. The start-up check that requires it then
  requires the account instead. ACC and PROD set it explicitly, to that same
  value, so nothing changes there.
- **The backend's own reads** list assets on the configured base URL:
  `GET /v1/triplydb/assets` and logo resolution in `sparql.service.ts` and
  `vendor.service.ts`. The host no longer comes from a literal. The fallback
  asset URL comes from the same base URL.
- **TriplyDB asset URLs are recognised by their path,** not the `triply.cc`
  domain:
  - complete, with a version: `/datasets/<account>/<dataset>/assets/<id>/<version>`;
  - incomplete, needing a lookup: `/<account>/<dataset>/assets/<file>`.

  A URL of the incomplete shape is resolved against the configured instance.
  Any other URL is returned as is, as today.

### LDE's frontend

- **`src/readTarget.ts`** fetches the read target once. `startApp` awaits it
  after the configuration check and before the first render.
  `getReadTarget()` returns it, or `null` when the backend could not give
  one.
- **When the read target is missing,** the explorer still starts:
  - the TriplyDB presets are left out;
  - the endpoint picker says why: "The backend has no TriplyDB configured,
    so there are no preset endpoints. You can still add one.";
  - the ROPA services list and the example test cases say the same where
    they need it.

  A backend that is down shows the same notice. The sign-in and every other
  backend call already depend on that backend.

- **The presets** (`utils/constants.ts`) become a function of the read
  target: DMN Discovery and RONL, plus Local Jena in development builds, as
  today. The endpoint selected on load is `dmnDiscovery`.
- **`defaultTestCases.ts`** takes the `facts` endpoint from the read target,
  and `RopaRecordEditor.tsx` takes `ronl`.
- **`logoResolver.ts`** recognises asset URLs by path, as the backend does.

### TTL

`useEditorState.js` takes the RONL endpoint from the read target. This is a
separate ttl-editor pull request after LDE's lands on ACC. Until then TTL keeps
its literal, which still points at ACC's and PROD's instance. TTL already
fetches `publish-target` the same way.

### Content-Security-Policy

`cspPlugin.ts`'s `img-src` names the two open-regels TriplyDB hosts. That file
is written at build time and is Report-Only, and on Azure both tiers use those
hosts, so it stays. The container image's runtime policy (step 3) must take
the read target's host instead. This is recorded so it is not lost.

## Not in this step

- **The ROPA and DSO map sites:** a later proposal.
- **`TRIPLYDB_ALLOWED_HOSTS` and the base URL default** stay as they are. A
  stack that sets nothing reads and publishes where ours do.
- **Moving PROD to its own TriplyDB:** that is a settings change after this
  step.

## Done when

- **Moving the reads:** setting `TRIPLYDB_BASE_URL` and `TRIPLYDB_ACCOUNT` on a
  backend moves every read listed above, in LDE and TTL. A test with a
  different base URL and account shows it.
- **No literals left:** no non-test source in either repository names
  `open-regels.triply.cc` or `stevengort`. The exceptions are the base URL
  default, its allowlist default, `cspPlugin.ts`, documentation and
  `.env.example`.
- **Unchanged tiers:** ACC and PROD behave as before. The presets, the
  services list, the test cases, logos and the TTL concepts picker read the
  same datasets.
- **Tests pass:** backend, frontend and E2E tests pass.
