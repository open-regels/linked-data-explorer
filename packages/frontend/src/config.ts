/**
 * The explorer's settings, read from window.__LDE_CONFIG__.
 *
 * This is the only module that touches the global. `config.js`, served next to
 * index.html, sets it before the app's module script runs; under Vitest,
 * test/setup.ts sets it. The global is read on every call, never cached, so a
 * test that replaces it sees the replacement.
 *
 * The global's name and the settings, in order, come from runtime-config.json,
 * the descriptor the generator in scripts/runtime-config.mjs reads too, so the
 * app and the generator cannot disagree about which settings exist. Vite
 * inlines the JSON; it holds names and defaults only, never a hostname.
 */
import descriptor from '../runtime-config.json';

export interface LdeConfig {
  readonly backendUrl: string;
  readonly keycloakUrl: string;
  readonly keycloakRealm: string;
  readonly keycloakClientId: string;
  readonly cpsvEditorUrl: string;
  readonly operatonUrl: string;
}

const GLOBAL = descriptor.global;
const SETTINGS = descriptor.settings.map((setting) => setting.key);

export class ConfigMissingError extends Error {
  missing: string[];
  absent: boolean;

  /**
   * @param missing the settings that are absent or empty
   * @param absent the global itself is absent: config.js was not loaded
   */
  constructor(missing: string[], absent = false) {
    super(`Missing configuration: ${missing.join(', ')}`);
    this.name = 'ConfigMissingError';
    this.missing = missing;
    this.absent = absent;
  }
}

/**
 * @returns the settings: one non-empty string per setting listed in
 *   runtime-config.json, under its `key`
 * @throws {ConfigMissingError} when the global is absent or a setting is not a
 *   non-empty string
 */
export function getConfig(): LdeConfig {
  const config = (window as unknown as Record<string, Record<string, unknown> | undefined>)[GLOBAL];
  const missing = SETTINGS.filter(
    (key) => !config || typeof config[key] !== 'string' || config[key] === ''
  );
  if (missing.length > 0) {
    throw new ConfigMissingError(missing, !config);
  }
  return config as unknown as LdeConfig;
}

/** The text the page shows instead of the explorer when it is not configured. */
export function notConfiguredMessage(error: ConfigMissingError): string {
  if (error.absent) {
    return 'The explorer is not configured: config.js was not loaded. Check that it is served next to index.html.';
  }
  return `The explorer is not configured: ${error.missing.join(', ')} missing. Set them where the explorer is deployed.`;
}
