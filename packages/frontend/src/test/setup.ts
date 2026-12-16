import '@testing-library/jest-dom/vitest';

import { setReadTargetForTests } from '../readTarget';
import { TEST_CONFIG, TEST_READ_TARGET } from './runtimeConfig';

/**
 * Under Vitest no config.js is loaded, so the global the app reads its settings
 * from is set here: the development values (.env.development) plus the realm
 * and client defaults. The read target the backend would report is set the same
 * way, for every file; a test that wants none calls setReadTargetForTests(null).
 *
 * Many files run in the default `node` environment, where there is no window.
 * One whose code reads a setting calls provideConfigWithoutDom() from
 * ./runtimeConfig.
 */
if (typeof window !== 'undefined') {
  window.__LDE_CONFIG__ = TEST_CONFIG;
}
setReadTargetForTests(TEST_READ_TARGET);
