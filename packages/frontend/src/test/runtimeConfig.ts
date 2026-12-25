import { afterAll, beforeAll } from 'vitest';

import type { LdeConfig } from '../config';
import type { ReadTarget } from '../readTarget';

/**
 * The settings every test sees unless it sets its own: the development values
 * (.env.development) plus the realm and client defaults.
 */
export const TEST_CONFIG: Readonly<LdeConfig> = Object.freeze({
  backendUrl: 'http://localhost:3001',
  keycloakUrl: 'http://localhost:8080',
  keycloakRealm: 'ronl',
  keycloakClientId: 'linked-data-explorer',
  cpsvEditorUrl: 'http://localhost:3002',
  operatonUrl: 'http://localhost:8081',
});

/**
 * For a test file in the default `node` environment whose code reads a setting.
 * There is no window there, so setup.ts sets nothing; this gives the file a
 * window holding only the global config.js would set, for as long as the file
 * runs. Call it at the top level of the file.
 *
 * A plain property, not vi.stubGlobal, so a test that calls
 * vi.unstubAllGlobals() for its own stubs does not take the settings away.
 */
export function provideConfigWithoutDom(): void {
  const scope = globalThis as { window?: unknown };
  beforeAll(() => {
    scope.window = { __LDE_CONFIG__: TEST_CONFIG };
  });
  afterAll(() => {
    delete scope.window;
  });
}

/** The read target every test sees unless it sets its own (default base, account stevengort). */
export const TEST_READ_TARGET: ReadTarget = Object.freeze({
  baseUrl: 'https://api.open-regels.triply.cc',
  account: 'stevengort',
  endpoints: Object.freeze({
    dmnDiscovery:
      'https://api.open-regels.triply.cc/datasets/stevengort/DMN-discovery/services/DMN-discovery/sparql',
    ronl: 'https://api.open-regels.triply.cc/datasets/stevengort/RONL/services/RONL/sparql',
    facts: 'https://api.open-regels.triply.cc/datasets/stevengort/facts/services/facts/sparql',
  }),
});
