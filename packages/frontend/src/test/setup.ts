import '@testing-library/jest-dom/vitest';

/**
 * Under Vitest no config.js is loaded, so the global the app reads its settings
 * from is set here: the development values (.env.development) plus the realm
 * and client defaults.
 *
 * Many files run in the default `node` environment, where there is no window
 * and nothing reads the config.
 */
if (typeof window !== 'undefined') {
  window.__LDE_CONFIG__ = Object.freeze({
    backendUrl: 'http://localhost:3001',
    keycloakUrl: 'http://localhost:8080',
    keycloakRealm: 'ronl',
    keycloakClientId: 'linked-data-explorer',
    cpsvEditorUrl: 'http://localhost:3002',
  });
}
