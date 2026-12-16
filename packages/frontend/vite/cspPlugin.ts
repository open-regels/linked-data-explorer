// packages/frontend/vite/cspPlugin.ts
//
// Generates dist/staticwebapp.config.json at build time (#161): a
// Content-Security-Policy-Report-Only header (plus a Reporting-Endpoints
// pointer, and two small hardening headers) whose connect-src/report-uri
// admit the backend the build was configured for. Report-only, not
// enforcing, until the collector at POST /v1/csp-reports (backend) has run
// long enough to show nothing legitimate gets blocked.
//
// buildCspConfig() (vite/cspPolicy.mjs) is the pure, unit-tested core, shared
// with the container image's serve-headers.mjs. cspPlugin() wires it into
// Vite: it reads the resolved outDir from configResolved and writes the file
// in closeBundle, which only runs for `vite build` (apply: 'build').
//
// The backend origin is derived from VITE_BACKEND_URL for the build's mode
// (vite.config.ts passes it in via loadEnv), not from `import.meta.env`:
// this file runs in the Vite/Node build process, not in the bundle.

import { writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Plugin } from 'vite';

import { buildCspConfig } from './cspPolicy.mjs';

// The policy itself lives in cspPolicy.mjs, shared with the container image's
// serve-headers.mjs; re-exported here for existing callers.
export type { CspConfig } from './cspPolicy.mjs';
export { buildCspConfig };

/**
 * Writes dist/staticwebapp.config.json from `apiBaseUrl` (the build mode's
 * resolved VITE_BACKEND_URL) once the bundle has been written.
 *
 * `apiBaseUrl` is read at build-config time (vite.config.ts) rather than
 * inside this plugin, so the same `loadEnv(mode, …)` call vite.config.ts
 * already needs for the rest of the config also drives this file — one
 * source of the resolved env, not two.
 */
export function cspPlugin(apiBaseUrl: string | undefined, keycloakUrl?: string): Plugin {
  let outDir = 'dist';
  let root = process.cwd();

  return {
    name: 'linked-data-explorer:csp',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
      root = config.root;
    },
    closeBundle() {
      const config = buildCspConfig(apiBaseUrl ?? '', keycloakUrl);
      const target = path.isAbsolute(outDir) ? outDir : path.resolve(root, outDir);
      writeFileSync(
        path.join(target, 'staticwebapp.config.json'),
        `${JSON.stringify(config, null, 2)}\n`
      );
    },
  };
}
