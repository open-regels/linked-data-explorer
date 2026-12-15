import '@testing-library/jest-dom/vitest';

import { TEST_CONFIG } from './runtimeConfig';

/**
 * Under Vitest no config.js is loaded, so the global the app reads its settings
 * from is set here: the development values (.env.development) plus the realm
 * and client defaults.
 *
 * Many files run in the default `node` environment, where there is no window.
 * One whose code reads a setting calls provideConfigWithoutDom() from
 * ./runtimeConfig.
 */
if (typeof window !== 'undefined') {
  window.__LDE_CONFIG__ = TEST_CONFIG;
}
