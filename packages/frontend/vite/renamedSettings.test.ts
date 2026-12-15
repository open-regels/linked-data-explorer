// packages/frontend/vite/renamedSettings.test.ts
//
// assertNoRenamedSettings() makes a leftover VITE_API_BASE_URL fail loudly
// instead of being ignored beside the new VITE_BACKEND_URL.

import { describe, expect, test } from 'vitest';

import { assertNoRenamedSettings } from './renamedSettings';

describe('assertNoRenamedSettings', () => {
  test('throws, naming both settings and not the value, when the old name is set', () => {
    const env = {
      VITE_BACKEND_URL: 'http://localhost:3001',
      VITE_API_BASE_URL: 'https://secret.invalid',
    };

    expect(() => assertNoRenamedSettings(env)).toThrow(
      'VITE_API_BASE_URL was renamed to VITE_BACKEND_URL'
    );
    expect(() => assertNoRenamedSettings(env)).not.toThrow(/secret\.invalid/);
  });

  test('does not throw when the old name is unset', () => {
    expect(() =>
      assertNoRenamedSettings({ VITE_BACKEND_URL: 'http://localhost:3001' })
    ).not.toThrow();
  });

  test('does not throw when the old name is empty', () => {
    expect(() => assertNoRenamedSettings({ VITE_API_BASE_URL: '' })).not.toThrow();
  });
});
