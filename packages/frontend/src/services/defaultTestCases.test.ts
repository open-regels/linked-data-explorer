// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { setReadTargetForTests } from '../readTarget';
import { TEST_READ_TARGET } from '../test/runtimeConfig';
import { getTemplateTestCases, initializeDefaultTestCases } from './defaultTestCases';
import { clearAllTestCases, getTestCasesForChain } from './testCaseStorage';

const ENDPOINT = 'https://api.open-regels.triply.cc/datasets/x/facts/sparql';

beforeEach(() => {
  clearAllTestCases();
});

afterEach(() => {
  setReadTargetForTests(TEST_READ_TARGET);
  vi.restoreAllMocks();
});

describe('initializeDefaultTestCases without an explicit endpoint', () => {
  test('seeds under the facts endpoint of the read target', () => {
    initializeDefaultTestCases();
    expect(
      getTestCasesForChain(TEST_READ_TARGET.endpoints.facts, ['SVB_LeeftijdsInformatie'])
    ).not.toEqual([]);
    expect(getTemplateTestCases('age-verification').length).toBeGreaterThan(0);
  });

  test('seeds nothing without a read target, and logs it once', () => {
    setReadTargetForTests(null);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    initializeDefaultTestCases();
    initializeDefaultTestCases();
    expect(
      getTestCasesForChain(TEST_READ_TARGET.endpoints.facts, ['SVB_LeeftijdsInformatie'])
    ).toEqual([]);
    expect(getTemplateTestCases('age-verification')).toEqual([]);
    expect(log.mock.calls.filter(([m]) => String(m).includes('no read target'))).toHaveLength(1);
  });

  test('an explicit endpoint still seeds without a read target', () => {
    setReadTargetForTests(null);
    initializeDefaultTestCases(ENDPOINT);
    expect(getTestCasesForChain(ENDPOINT, ['SVB_LeeftijdsInformatie'])).not.toEqual([]);
  });
});

describe('initializeDefaultTestCases', () => {
  test('seeds test cases for every template on a fresh endpoint', () => {
    initializeDefaultTestCases(ENDPOINT);
    expect(getTestCasesForChain(ENDPOINT, ['SVB_LeeftijdsInformatie'])).not.toEqual([]);
  });

  test('is idempotent — does not duplicate test cases on a second call', () => {
    initializeDefaultTestCases(ENDPOINT);
    const firstCount = getTestCasesForChain(ENDPOINT, ['SVB_LeeftijdsInformatie']).length;

    initializeDefaultTestCases(ENDPOINT);
    const secondCount = getTestCasesForChain(ENDPOINT, ['SVB_LeeftijdsInformatie']).length;

    expect(secondCount).toBe(firstCount);
  });
});

describe('getTemplateTestCases', () => {
  test('returns [] for an unknown template id', () => {
    expect(getTemplateTestCases('no-such-template', ENDPOINT)).toEqual([]);
  });

  test('returns [] for a known template before seeding', () => {
    expect(getTemplateTestCases('age-verification', ENDPOINT)).toEqual([]);
  });

  test('returns the seeded test cases for a known template after initialization', () => {
    initializeDefaultTestCases(ENDPOINT);
    expect(getTemplateTestCases('age-verification', ENDPOINT).length).toBeGreaterThan(0);
  });
});
