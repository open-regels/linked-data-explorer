import { describe, expect, test } from 'vitest';

import { TEST_READ_TARGET } from '../test/runtimeConfig';
import { defaultSelectedEndpoint, presetEndpoints } from './constants';

describe('presetEndpoints', () => {
  test('includes the local Jena preset in development', () => {
    expect(presetEndpoints(true, TEST_READ_TARGET).map((p) => p.name)).toContain('Local Jena');
  });

  test('leaves it out of acceptance and production builds, where the backend refuses it', () => {
    const presets = presetEndpoints(false, TEST_READ_TARGET);
    expect(presets.map((p) => p.name)).not.toContain('Local Jena');
    expect(presets.every((p) => p.url.startsWith('https://'))).toBe(true);
  });

  test('takes DMN Discovery and RONL from the read target', () => {
    expect(presetEndpoints(false, TEST_READ_TARGET)).toEqual([
      { name: 'DMN Discovery', url: TEST_READ_TARGET.endpoints.dmnDiscovery },
      { name: 'RONL', url: TEST_READ_TARGET.endpoints.ronl },
    ]);
  });

  test('without a read target, only the local preset in development and none otherwise', () => {
    expect(presetEndpoints(true, null).map((p) => p.name)).toEqual(['Local Jena']);
    expect(presetEndpoints(false, null)).toEqual([]);
  });
});

describe('defaultSelectedEndpoint', () => {
  test('is the DMN Discovery endpoint of the read target', () => {
    expect(defaultSelectedEndpoint(TEST_READ_TARGET)).toBe(TEST_READ_TARGET.endpoints.dmnDiscovery);
  });

  test('is empty without a read target', () => {
    expect(defaultSelectedEndpoint(null)).toBe('');
  });
});
