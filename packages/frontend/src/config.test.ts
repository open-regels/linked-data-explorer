// @vitest-environment jsdom
import { afterEach, describe, expect, test } from 'vitest';

import { ConfigMissingError, getConfig, notConfiguredMessage } from './config';

const SETTINGS = [
  'backendUrl',
  'keycloakUrl',
  'keycloakRealm',
  'keycloakClientId',
  'cpsvEditorUrl',
  'operatonUrl',
];

const complete = {
  backendUrl: 'https://backend.example.test',
  keycloakUrl: 'https://auth.example.test',
  keycloakRealm: 'realm',
  keycloakClientId: 'client',
  cpsvEditorUrl: 'https://cpsv.example.test',
  operatonUrl: 'https://operaton.example.test',
};

// The global is not declared for tests that replace it with partial or wrongly
// typed values, so they go through this loose view of window.
const w = window as unknown as Record<string, unknown>;
const original = w.__LDE_CONFIG__;

function thrownBy(fn: () => unknown): ConfigMissingError | undefined {
  try {
    fn();
  } catch (error) {
    return error as ConfigMissingError;
  }
  return undefined;
}

afterEach(() => {
  w.__LDE_CONFIG__ = original;
});

describe('getConfig', () => {
  test('throws with every setting missing when the global is absent', () => {
    // A deployment whose /config.js is missing or was answered with index.html.
    delete w.__LDE_CONFIG__;

    const error = thrownBy(getConfig);

    expect(error).toBeInstanceOf(ConfigMissingError);
    expect(error?.missing).toEqual(SETTINGS);
    expect(error?.absent).toBe(true);
  });

  test('names only the settings that are empty', () => {
    w.__LDE_CONFIG__ = { ...complete, cpsvEditorUrl: '' };

    const error = thrownBy(getConfig);

    expect(error).toBeInstanceOf(ConfigMissingError);
    expect(error?.missing).toEqual(['cpsvEditorUrl']);
    expect(error?.absent).toBe(false);
  });

  test('treats a value that is not a string as missing', () => {
    w.__LDE_CONFIG__ = { ...complete, cpsvEditorUrl: undefined, backendUrl: 42 };

    const error = thrownBy(getConfig);

    expect(error).toBeInstanceOf(ConfigMissingError);
    expect(error?.missing).toEqual(['backendUrl', 'cpsvEditorUrl']);
  });

  test('returns a complete configuration as given', () => {
    w.__LDE_CONFIG__ = { ...complete };

    expect(getConfig()).toEqual(complete);
  });

  test('reads the global on every call', () => {
    w.__LDE_CONFIG__ = { ...complete };
    expect(getConfig().keycloakRealm).toBe('realm');

    w.__LDE_CONFIG__ = { ...complete, keycloakRealm: 'other' };
    expect(getConfig().keycloakRealm).toBe('other');
  });
});

describe('notConfiguredMessage', () => {
  test('names the missing settings', () => {
    expect(notConfiguredMessage(new ConfigMissingError(['backendUrl']))).toBe(
      'The explorer is not configured: backendUrl missing. Set them where the explorer is deployed.'
    );
  });

  test('says config.js was not loaded when the global is absent', () => {
    expect(notConfiguredMessage(new ConfigMissingError(SETTINGS, true))).toBe(
      'The explorer is not configured: config.js was not loaded. Check that it is served next to index.html.'
    );
  });

  test('joins several settings with a comma', () => {
    expect(notConfiguredMessage(new ConfigMissingError(['backendUrl', 'cpsvEditorUrl']))).toBe(
      'The explorer is not configured: backendUrl, cpsvEditorUrl missing. Set them where the explorer is deployed.'
    );
  });
});
