#!/usr/bin/env node
/**
 * deploy-e2e-fixtures.mjs — put the E2E bundle on the local Operaton.
 *
 * Lives here, beside the fixtures it deploys. It began in ronl-business-api,
 * whose E2E gate is what needs the bundle present, and reached across to this
 * repository for every file it reads. That is backwards: the fixtures, the
 * manifest and the deploy route are all here, and a copy in each repository
 * would be one more place for documentRef handling to drift — which is the
 * defect that prompted the move. ronl-business-api keeps the familiar
 * `npm run e2e:deploy-fixtures`, now a shim that calls this.
 *
 * The E2E suite's global-setup refuses to run until every process in
 * e2e-fixtures/manifest.json is deployed under its tenant,
 * and every decision those processes call is deployed WITHOUT one (see
 * ronl-business-api's packages/frontend/e2e/helpers/required-processes.ts; this
 * repository has no e2e/ folder). A fresh Operaton volume
 * has none of it. This script deploys the lot, the way LDE's BPMN Modeler would:
 *
 *   1. SHARED DECISIONS — each file under the manifest's `sharedDecisions.files`,
 *      plus the external zorgtoeslag rules set, through `POST /v1/dmns/deploy`.
 *      That route sends no tenant-id, which is the point: every businessRuleTask
 *      resolves its decision with camunda:decisionRefTenantId="${null}".
 *
 *   2. PROCESSES — each top-level manifest entry through
 *      `POST /v1/dmns/process/deploy`, with its sub-processes, forms and
 *      documents in the same request, and `organization` set to the tenant
 *      directory it lives in. One request per entry, as one Modeler action is.
 *
 * Deploying goes THROUGH the LDE backend, never straight to Operaton, so the
 * bundle is also recorded in LDE's own store and the boardOwner tag is derived
 * by the same code a Modeler deploy uses.
 *
 * The target is whatever Operaton the LDE backend is configured for. The script
 * asks it first (`GET /v1/dmns/process/deploy-target`) and refuses anything that
 * is not on this machine. ACC's backend now keeps ACC's engine in step with
 * e2e-fixtures/ itself (design docs/superpowers/specs/2026-12-08-acc-e2e-fixtures-sync-design.md);
 * this script stays for a local engine.
 *
 * Every run deploys a new version of everything (LDE disables Operaton's
 * duplicate filtering). That is harmless — the E2E gate reads the latest
 * version — and it means a run always leaves the engine matching the fixtures
 * on disk, not whatever was deployed before.
 *
 * Usage:
 *   node scripts/deploy-e2e-fixtures.mjs
 *   npm run e2e:deploy-fixtures
 *
 * Environment:
 *   LDE_URL                this repo's backend   default http://localhost:3001
 *   TTL_EDITOR_REPO        ttl-editor (zorgtoeslag default ../ttl-editor
 *                          rules set)
 *   KEYCLOAK_URL           realm ronl's Keycloak  default http://localhost:8080
 *   LDE_E2E_USERNAME       e2e account            default lde-e2e
 *   LDE_E2E_PASSWORD       its password           required
 *   LDE_E2E_CLIENT_SECRET  client lde-e2e secret  required
 *   OPERATON_USERNAME      engine login, only to  optional (ldeBackend
 *   OPERATON_PASSWORD      show its version          locally)
 *
 * Deploying needs a sign-in (#163): the script gets a token for the lde-e2e
 * account (realm role lde-author) from the confidential client lde-e2e, created
 * by ronl-business-api's scripts/keycloak-add-lde-clients.sh --with-e2e. Without
 * one, POST /v1/dmns/deploy would make an anonymous TestOnly test deploy
 * instead of the untenanted one the E2E gate needs. The two secrets are never
 * printed.
 *
 * Exit code 0 when everything deployed, 1 on the first failure.
 */

import { readFileSync, existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const LDE_URL = (process.env.LDE_URL ?? "http://localhost:3001").replace(
  /\/$/,
  "",
);
const TTL_EDITOR_REPO = resolve(
  REPO_ROOT,
  process.env.TTL_EDITOR_REPO ?? "../ttl-editor",
);
const FIXTURES = join(REPO_ROOT, "e2e-fixtures");
const KEYCLOAK_URL = (
  process.env.KEYCLOAK_URL ?? "http://localhost:8080"
).replace(/\/+$/, "");

/**
 * Where the manifest's `sharedDecisions.external` decisions come from. The
 * manifest names them but deliberately does not ship them; this is the file
 * ACC runs (resource `resultaat_zorgtoeslag_operaton_compat.dmn`, untenanted,
 * checked 27 September 2026). The plain `resultaat_zorgtoeslag.dmn` beside it
 * is the pre-Camunda-Modeler export of the same model.
 */
const EXTERNAL_DECISION_FILES = {
  zorgtoeslag_resultaat: join(
    TTL_EDITOR_REPO,
    "examples/organizations/toeslagen/resultaat_zorgtoeslag_operaton_compat.dmn",
  ),
};

/** Top-level manifest keys that are not tenants. Mirrors LDE's own e2e-fixtures.test.ts. */
const NON_TENANT_KEYS = new Set(["sharedDecisions"]);

function fail(message) {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

function readText(path) {
  if (!existsSync(path)) fail(`Missing file: ${path}`);
  return readFileSync(path, "utf8");
}

function readJson(path) {
  try {
    return JSON.parse(readText(path));
  } catch (err) {
    fail(`Could not parse ${path}: ${err.message}`);
  }
}

/** The current lde-e2e token and when it expires: `{ token, expiresAt }`. */
let cachedToken = null;
/** Fetch a new token when the cached one has less than this left (#332 M-7). */
const TOKEN_MARGIN_MS = 30_000;

/**
 * A token for the lde-e2e account, reused until shortly before it expires. A
 * run can outlast an access token (5 minutes by default); fetching it once
 * failed such a run part-way with 401 (#332 M-7).
 */
async function e2eToken({ fresh = false } = {}) {
  if (
    !fresh &&
    cachedToken &&
    cachedToken.expiresAt - Date.now() > TOKEN_MARGIN_MS
  ) {
    return cachedToken.token;
  }
  cachedToken = await getE2eToken();
  return cachedToken.token;
}

/** Signs in as the lde-e2e account (realm role lde-author). */
async function getE2eToken() {
  const password = process.env.LDE_E2E_PASSWORD;
  const secret = process.env.LDE_E2E_CLIENT_SECRET;
  const missing = [
    !password && "LDE_E2E_PASSWORD",
    !secret && "LDE_E2E_CLIENT_SECRET",
  ].filter(Boolean);
  if (missing.length) {
    fail(
      `Deploying needs a sign-in (#163): set ${missing.join(" and ")} for the lde-e2e account.`,
    );
  }
  const form = new URLSearchParams({
    grant_type: "password",
    client_id: "lde-e2e",
    client_secret: secret,
    username: process.env.LDE_E2E_USERNAME ?? "lde-e2e",
    password,
    scope: "openid",
  });
  let res;
  try {
    res = await fetch(
      `${KEYCLOAK_URL}/realms/ronl/protocol/openid-connect/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form,
      },
    );
  } catch (err) {
    fail(
      `Keycloak not reachable at ${KEYCLOAK_URL} (${err.cause?.code ?? err.message}).`,
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    fail(
      `Sign-in as lde-e2e failed: ${data.error_description ?? data.error ?? `HTTP ${res.status}`}`,
    );
  }
  return {
    token: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 300) * 1000,
  };
}

async function ldeRequest(method, path, body) {
  const signed = method !== "GET";
  const send = async (fresh) => {
    const headers = {};
    if (body) headers["Content-Type"] = "application/json";
    if (signed) headers.Authorization = `Bearer ${await e2eToken({ fresh })}`;
    try {
      return await fetch(`${LDE_URL}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      fail(
        `LDE backend not reachable at ${LDE_URL} (${err.cause?.code ?? err.message}). ` +
          "Start it with `npm run dev:backend` in this repo.",
      );
    }
  };
  let res = await send(false);
  // A token can still lapse between the expiry check and the backend's own
  // (clock skew, a long request): one retry with a fresh token (#332 M-7).
  if (signed && res.status === 401) res = await send(true);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    // LDE answers errors as RFC 9457 problem details.
    const detail =
      data.detail ?? data.error?.message ?? data.title ?? `HTTP ${res.status}`;
    fail(`${method} ${path} failed: ${detail}`);
  }
  return data.data;
}

/** Refuses to continue unless LDE deploys to an Operaton on this machine. */
async function assertLocalTarget() {
  const { operatonUrl } = await ldeRequest(
    "GET",
    "/v1/dmns/process/deploy-target",
  );
  const host = new URL(operatonUrl).hostname;
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    fail(
      `LDE at ${LDE_URL} deploys to ${operatonUrl}, which is not local. ` +
        "The E2E fixtures belong on the local engine only; refusing.",
    );
  }
  return operatonUrl;
}

/**
 * Confirms the engine LDE deploys to is answering, before the first deploy.
 *
 * Without this, a stopped or still-starting Operaton surfaces as LDE's generic
 * DMN_DEPLOY_FAILED on the first decision, which does not say the engine is
 * the problem. Asked directly, at the URL LDE itself reported: the one that
 * matters is the engine LDE talks to, not whichever one this machine maps to
 * :8081.
 */
async function assertOperatonUp(operatonUrl) {
  const hint =
    "Start it from the ronl-business-api repo with `npm run docker:up`, which is " +
    "where the local Operaton container is defined; a fresh container needs " +
    "about half a minute before it answers.";
  // /version needs the engine login since #415 in ronl-business-api. Send it
  // when given, the same account the backend uses; without it a 401 still
  // proves the engine answers, and deploying goes through the backend's own
  // login anyway (#328).
  const user = process.env.OPERATON_USERNAME;
  const pass = process.env.OPERATON_PASSWORD;
  const headers =
    user && pass
      ? {
          Authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`,
        }
      : {};
  let res;
  try {
    res = await fetch(`${operatonUrl.replace(/\/$/, "")}/version`, {
      headers,
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    fail(
      `Operaton not reachable at ${operatonUrl} (${err.cause?.code ?? err.name}). ${hint}`,
    );
  }
  if (res.status === 401 || res.status === 403) {
    return "version not shown: the engine wants a login (set OPERATON_USERNAME and OPERATON_PASSWORD)";
  }
  if (!res.ok)
    fail(`Operaton at ${operatonUrl} answered HTTP ${res.status}. ${hint}`);
  const { version } = await res.json().catch(() => ({}));
  return version ?? "unknown version";
}

async function deployDecisionFile(path, label) {
  const filename = basename(path);
  const { deploymentId } = await ldeRequest("POST", "/v1/dmns/deploy", {
    xml: readText(path),
    deploymentName: filename.replace(/\.dmn$/, ""),
    filename,
  });
  console.log(`  ✓ ${label.padEnd(58)} ${deploymentId}`);
}

const refsOf = (xml, pattern) => [...xml.matchAll(pattern)].map((m) => m[1]);

/**
 * Builds the body LDE's Modeler sends for one entry (BpmnCanvas.tsx
 * handleDeploy): forms and documents are the ones the main BPMN or any of its
 * sub-processes reference, looked up by the `id` inside each file.
 *
 * The Modeler silently drops a reference it cannot match. Here an unmatched
 * reference is an error, because the fixture set is meant to be complete: a
 * missing form surfaces later as a task with no form, not as a failed deploy.
 */
function buildProcessDeploy(tenant, entry) {
  const dir = join(FIXTURES, tenant);
  const bpmnXml = readText(join(dir, entry.bpmn));
  const subs = entry.subProcesses ?? [];
  const subProcesses = subs.map((sub) => ({
    filename: `${sub.processDefinitionKey}.bpmn`,
    xml: readText(join(dir, sub.bpmn)),
  }));

  const called = new Set(refsOf(bpmnXml, /calledElement="([^"]+)"/g));
  for (const sub of subs) {
    if (!called.has(sub.processDefinitionKey)) {
      fail(
        `${entry.bpmn} has no callActivity for sub-process ${sub.processDefinitionKey}`,
      );
    }
  }

  const allXml = [bpmnXml, ...subProcesses.map((s) => s.xml)];
  const formRefs = new Set(
    allXml.flatMap((x) => refsOf(x, /camunda:formRef="([^"]+)"/g)),
  );
  const documentRefs = new Set(
    allXml.flatMap((x) => [
      // documentRef holds a comma-separated LIST: a task can produce several
      // deliverables, so the captured group is split rather than used whole.
      // Used whole, a two-document task yields one id matching no template,
      // and the unmatched-reference check below stops the deploy.
      ...refsOf(x, /ronl:documentRef="([^"]+)"/g).flatMap((ref) =>
        ref
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean),
      ),
      // A signature task binds its template through signatureRef alone.
      ...refsOf(x, /ronl:signatureRef="([^"]+)"/g),
    ]),
  );

  const formFiles = [entry, ...subs].flatMap((e) => e.forms);
  const documentFiles = [entry, ...subs].flatMap((e) => e.documents);
  const formsById = new Map(
    formFiles
      .map((f) => readJson(join(dir, f)))
      .map((schema) => [schema.id, schema]),
  );
  const documentsById = new Map(
    documentFiles
      .map((f) => readJson(join(dir, f)))
      .map((template) => [template.id, template]),
  );

  const unmatched = [
    ...[...formRefs]
      .filter((ref) => !formsById.has(ref))
      .map((ref) => `form '${ref}'`),
    ...[...documentRefs]
      .filter((ref) => !documentsById.has(ref))
      .map((ref) => `document '${ref}'`),
  ];
  if (unmatched.length > 0) {
    fail(
      `${tenant}/${entry.bpmn} references ${unmatched.join(", ")}, which the manifest ` +
        "does not list for it.",
    );
  }

  return {
    bpmnXml,
    deploymentName: entry.processDefinitionKey,
    forms: [...formRefs].map((id) => ({ id, schema: formsById.get(id) })),
    documents: [...documentRefs].map((id) => ({
      id,
      template: documentsById.get(id),
    })),
    subProcesses,
    organization: tenant,
  };
}

async function main() {
  const manifest = readJson(join(FIXTURES, "manifest.json"));

  // Sign in first: missing credentials fail before anything is contacted.
  await e2eToken();

  const operatonUrl = await assertLocalTarget();
  const operatonVersion = await assertOperatonUp(operatonUrl);
  console.log(
    `Deploying ${FIXTURES}\n  via ${LDE_URL} → ${operatonUrl} (Operaton ${operatonVersion})\n`,
  );

  // Build every payload before deploying anything, so a broken fixture stops
  // the run before it leaves the engine half-populated.
  const tenants = Object.entries(manifest).filter(
    ([key]) => !NON_TENANT_KEYS.has(key),
  );
  const processDeploys = tenants.flatMap(([tenant, entries]) =>
    entries.map((entry) => ({
      tenant,
      entry,
      body: buildProcessDeploy(tenant, entry),
    })),
  );

  const shared = manifest.sharedDecisions ?? { files: {}, external: {} };
  const externalKeys = Object.keys(shared.external ?? {});
  for (const key of externalKeys) {
    if (!EXTERNAL_DECISION_FILES[key]) {
      fail(
        `manifest declares external decision '${key}' but this script has no source for it`,
      );
    }
    readText(EXTERNAL_DECISION_FILES[key]);
  }

  console.log("Shared decisions (no tenant):");
  for (const [file, keys] of Object.entries(shared.files ?? {})) {
    await deployDecisionFile(
      join(FIXTURES, file),
      `${file} [${keys.join(", ")}]`,
    );
  }
  for (const key of externalKeys) {
    await deployDecisionFile(EXTERNAL_DECISION_FILES[key], `${key} (external)`);
  }

  console.log("\nProcesses:");
  for (const { tenant, entry, body } of processDeploys) {
    const result = await ldeRequest("POST", "/v1/dmns/process/deploy", body);
    const subs = (entry.subProcesses ?? []).map((s) => s.processDefinitionKey);
    const label = `${tenant} / ${entry.processDefinitionKey}${subs.length ? ` + ${subs.join(", ")}` : ""}`;
    console.log(
      `  ✓ ${label.padEnd(58)} ${result.deploymentId} (${result.resourceCount} resources)`,
    );
    if (!result.bundleRecorded) {
      console.warn(
        `    ⚠ deployed, but LDE did not record it: ${result.bundleRecordingError}`,
      );
    }
  }

  console.log(
    "\nDone. The E2E global-setup verifies the result on its next run.",
  );
}

await main();
