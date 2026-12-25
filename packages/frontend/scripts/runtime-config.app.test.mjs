// App-level checks for the shared runtime-config generator. Self-contained, like
// ttl-editor's scripts/*.test.mjs: no test runner, prints a PASS count, exits 1
// on any failure. The generator's own tests live in ttl-editor, which owns it;
// this file checks that this app's descriptor, wiring and copy are right.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { headers as serveHeaders } from '../serve-headers.mjs';
import { buildCspConfig } from '../vite/cspPolicy.mjs';
import * as R from './runtime-config.mjs';

let passed = 0;
const failures = [];
function check(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) passed += 1;
  else failures.push(`${label}\n    expected ${e}\n    actual   ${a}`);
}

const tmp = mkdtempSync(join(tmpdir(), 'runtime-config-app-'));
const MODULE_FILE = fileURLToPath(new URL('./runtime-config.mjs', import.meta.url));
const FINGERPRINT_FILE = fileURLToPath(
  new URL('./runtime-config.fingerprint.json', import.meta.url)
);
const APP_FILE = fileURLToPath(new URL('../runtime-config.json', import.meta.url));
const APP = R.loadDescriptor(APP_FILE);

// ── the descriptor ──────────────────────────────────────────────────────────
check(
  'the descriptor: global, keys in order, variables, types and defaults',
  [APP.global, APP.settings.map((s) => [s.key, s.variable, s.type, s.default ?? null])],
  [
    '__LDE_CONFIG__',
    [
      ['backendUrl', 'BACKEND_URL', 'url', null],
      ['keycloakUrl', 'KEYCLOAK_URL', 'url', null],
      ['keycloakRealm', 'KEYCLOAK_REALM', 'name', 'ronl'],
      ['keycloakClientId', 'KEYCLOAK_CLIENT_ID', 'name', 'linked-data-explorer'],
      ['cpsvEditorUrl', 'CPSV_EDITOR_URL', 'url', null],
      ['operatonUrl', 'OPERATON_URL', 'url', null],
    ],
  ]
);

// ── the production environment ──────────────────────────────────────────────
const prodEnv = {
  VITE_BACKEND_URL: 'https://backend.linkeddata.open-regels.nl',
  VITE_KEYCLOAK_URL: 'https://keycloak.open-regels.nl',
  VITE_CPSV_EDITOR_URL: 'https://cpsv-editor.open-regels.nl',
  VITE_OPERATON_URL: 'https://operaton.open-regels.nl',
};
const prodExpected = {
  backendUrl: 'https://backend.linkeddata.open-regels.nl',
  keycloakUrl: 'https://keycloak.open-regels.nl',
  keycloakRealm: 'ronl',
  keycloakClientId: 'linked-data-explorer',
  cpsvEditorUrl: 'https://cpsv-editor.open-regels.nl',
  operatonUrl: 'https://operaton.open-regels.nl',
};
const prodConfig = R.configFromEnv(prodEnv, APP, { prefix: 'VITE_' });
check('the production env gives the expected config', prodConfig, prodExpected);
const prodFile = join(tmp, 'config.js');
writeFileSync(prodFile, R.renderConfig(prodConfig, APP));
const readBack = R.readConfigFile(prodFile, APP);
check(
  'config.js reads back with realm ronl and client linked-data-explorer',
  [readBack?.keycloakRealm, readBack?.keycloakClientId],
  ['ronl', 'linked-data-explorer']
);

// ── the old name is not an alias ────────────────────────────────────────────
function problemsFor(env) {
  try {
    R.configFromEnv(env, APP, { prefix: 'VITE_' });
    return [];
  } catch (e) {
    if (!(e instanceof R.RuntimeConfigError)) throw e;
    return e.problems;
  }
}
const oldName = problemsFor({
  ...prodEnv,
  VITE_BACKEND_URL: undefined,
  VITE_API_BASE_URL: 'https://b.example',
});
check(
  'only VITE_API_BASE_URL set: refused, naming VITE_BACKEND_URL',
  [oldName.length, oldName[0]],
  [1, 'VITE_BACKEND_URL is required but not set']
);

// ── the dev handler ─────────────────────────────────────────────────────────
function devResponse(env, logged) {
  const plugin = R.runtimeConfigPlugin({ descriptor: APP });
  plugin.configResolved({ env });
  const routes = {};
  plugin.configureServer({
    middlewares: { use: (path, fn) => (routes[path] = fn) },
    config: { logger: { error: (m) => logged.push(m) } },
  });
  const res = {
    setHeader() {},
    end(body) {
      this.body = body;
    },
  };
  routes['/config.js']({}, res);
  return res;
}
const logged = [];
const okRes = devResponse(prodEnv, logged);
check('dev, full env: 200 and nothing logged', [okRes.statusCode, logged.length], [200, 0]);
// Generator-level only: with the real config, vite.config.ts refuses an old
// VITE_API_BASE_URL before this handler ever runs (vite/renamedSettings.ts).
const oldRes = devResponse({ VITE_API_BASE_URL: 'https://b.example' }, logged);
check(
  'dev, only VITE_API_BASE_URL: 200 and a logged line naming VITE_BACKEND_URL',
  [oldRes.statusCode, logged.some((l) => l.startsWith('[runtime-config] VITE_BACKEND_URL'))],
  [200, true]
);

// ── the image's headers ─────────────────────────────────────────────────────
// serve.mjs sends what serve-headers.mjs returns; it must be the policy the
// Azure build writes to staticwebapp.config.json, for the configured origins.
check(
  'serve-headers.mjs sends the same headers as the build, from the runtime config',
  serveHeaders({ backendUrl: 'https://b.invalid', keycloakUrl: 'https://k.invalid' }),
  buildCspConfig('https://b.invalid', 'https://k.invalid').globalHeaders
);

// ── the copy is byte-identical to ttl-editor's ──────────────────────────────
// ttl-editor owns runtime-config.mjs; this repo only holds a copy. The sha256
// is of the LF-normalised bytes, so a CRLF checkout on Windows still matches.
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const normalise = (text) => text.replace(/\r\n/g, '\n');
const fingerprint = JSON.parse(readFileSync(FINGERPRINT_FILE, 'utf8'));
function fingerprintProblem(text) {
  return sha256(normalise(text)) === fingerprint.sha256
    ? null
    : `${fingerprint.file} differs from the copy of ttl-editor's recorded in runtime-config.fingerprint.json`;
}
const copy = readFileSync(MODULE_FILE, 'utf8');
check('the copy matches its fingerprint', fingerprintProblem(copy), null);
check(
  'a CRLF checkout of the copy still matches',
  fingerprintProblem(normalise(copy).replace(/\n/g, '\r\n')),
  null
);
check(
  'a tampered copy is refused, naming the file',
  fingerprintProblem(`${copy}\n// x`)?.startsWith('runtime-config.mjs differs'),
  true
);

rmSync(tmp, { recursive: true, force: true });

// ── summary ─────────────────────────────────────────────────────────────────
if (failures.length) {
  console.error(`FAIL: ${failures.length} of ${passed + failures.length} checks\n`);
  for (const f of failures) console.error(`  ✗ ${f}\n`);
  process.exit(1);
}
console.log(`PASS: ${passed} checks`);
