import { config } from './config';
import {
  assetsListUrl,
  assetUiUrl,
  classifyAssetUrl,
  isConfiguredAssetHost,
} from './triplydbAssets';

const saved = config.triplydb.baseUrl;
const savedHosts = config.outbound.triplydbAllowedHosts;
beforeAll(() => {
  config.outbound.triplydbAllowedHosts = [...savedHosts, 'triply.example.org'];
});
afterAll(() => {
  config.outbound.triplydbAllowedHosts = savedHosts;
});
afterEach(() => {
  Object.assign(config.triplydb, { baseUrl: saved });
});

describe('classifyAssetUrl', () => {
  test.each([
    ['https://api.open-regels.triply.cc/datasets/acc/ds/assets/logo.png/v1abc', 'complete'],
    ['https://triply.example.org/datasets/acc/ds/assets/id1/v2', 'complete'],
    ['https://open-regels.triply.cc/acc/ds/assets/logo.png', 'incomplete'],
    ['https://triply.example.org/acc/ds/assets/logo.png', 'incomplete'],
    ['https://cdn.example/logo.png', 'other'],
    ['https://example.com/', 'other'],
    ['logo.png', 'other'],
  ])('%s is %s', (url, expected) => {
    expect(classifyAssetUrl(url)).toBe(expected);
  });
});

describe('assetsListUrl', () => {
  test('is built on the configured base URL', () => {
    Object.assign(config.triplydb, { baseUrl: 'https://triply.example.org' });
    expect(assetsListUrl('org', 'facts')).toBe(
      'https://triply.example.org/datasets/org/facts/assets'
    );
  });

  test.each(['http://triply.example.org', 'https://not-allowed.example'])(
    'is null for the refused base %s',
    (base) => {
      Object.assign(config.triplydb, { baseUrl: base });
      expect(assetsListUrl('org', 'facts')).toBeNull();
    }
  );

  test('percent-encodes the account and dataset', () => {
    Object.assign(config.triplydb, { baseUrl: 'https://triply.example.org' });
    expect(assetsListUrl('a/b', 'c d')).toBe(
      'https://triply.example.org/datasets/a%2Fb/c%20d/assets'
    );
  });
});

describe('assetUiUrl', () => {
  test('drops a leading api. from the configured host', () => {
    Object.assign(config.triplydb, { baseUrl: 'https://api.triply.example.org' });
    expect(assetUiUrl('org', 'facts', 'a1')).toBe('https://triply.example.org/org/facts/assets/a1');
  });

  test('keeps a host without api.', () => {
    Object.assign(config.triplydb, { baseUrl: 'https://triply.example.org' });
    expect(assetUiUrl('org', 'facts', 'a1')).toBe('https://triply.example.org/org/facts/assets/a1');
  });
});

describe('isConfiguredAssetHost', () => {
  test('accepts the API host and its UI host, not another', () => {
    Object.assign(config.triplydb, { baseUrl: 'https://api.triply.example.org' });
    expect(isConfiguredAssetHost('https://api.triply.example.org/x')).toBe(true);
    expect(isConfiguredAssetHost('https://triply.example.org/x')).toBe(true);
    expect(isConfiguredAssetHost('https://cdn.vendor.nl/x')).toBe(false);
  });
});

describe('assetUiUrl case', () => {
  test('drops API. in any case', () => {
    Object.assign(config.triplydb, { baseUrl: 'https://API.triply.example.org' });
    expect(assetUiUrl('o', 'd', 'a')).toBe('https://triply.example.org/o/d/assets/a');
  });
});
