/* eslint-disable @typescript-eslint/no-require-imports */
import fs from 'fs';
import path from 'path';
// config.ts reads process.env at import time and validates on load, so every
// case re-imports it in an isolated registry with a patched environment.
//
// Note: variables are blanked with '' rather than deleted. dotenv.config() only
// fills in keys that are absent from process.env, so deleting a key would let
// packages/backend/.env repopulate it and the case would test the developer's
// local .env instead of the intended default.

type Config = typeof import('./config').config;

// validateConfig() throws on load when these are absent and NODE_ENV is not
// 'test'. Supplying them by default keeps every case hermetic — the suite must
// not depend on whether a developer's packages/backend/.env happens to be
// loaded, which varies with the working directory dotenv resolves against.
const REQUIRED_ENV = {
  TRIPLYDB_ENDPOINT: 'https://triplydb.example/sparql',
  OPERATON_BASE_URL: 'http://localhost:8080/engine-rest',
};

function loadConfig(overrides: Record<string, string>): Config {
  const env = { ...REQUIRED_ENV, ...overrides };
  const saved: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }

  try {
    let mod!: { config: Config };
    jest.isolateModules(() => {
      mod = require('./config');
    });
    return mod.config;
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

// A deployed tier needs Operaton credentials to load at all (#415 in
// ronl-business-api); these tests are about the label, so they bring them.
const CREDENTIALS = {
  OPERATON_USERNAME: 'u',
  OPERATON_PASSWORD: 'p',
  KEYCLOAK_URL: 'https://kc.example',
};

describe('deployment tier label', () => {
  test.each([
    ['prod', 'PROD'],
    ['production', 'PROD'],
    ['acc', 'ACC'],
    ['acceptance', 'ACC'],
    ['staging', 'ACC'],
    ['dev', 'development'],
    ['development', 'development'],
    ['local', 'development'],
    ['test', 'test'],
  ])('DEPLOYMENT_ENV=%s displays as %s', (raw, expected) => {
    expect(loadConfig({ DEPLOYMENT_ENV: raw }).displayEnv).toBe(expected);
  });

  test('an unrecognised tier is passed through verbatim rather than guessed at', () => {
    const config = loadConfig({ DEPLOYMENT_ENV: 'sandbox' });

    expect(config.deploymentEnv).toBe('sandbox');
    expect(config.displayEnv).toBe('sandbox');
  });

  test('the raw value is lowercased and trimmed before matching', () => {
    const config = loadConfig({ DEPLOYMENT_ENV: '  ACC  ' });

    expect(config.deploymentEnv).toBe('acc');
    expect(config.displayEnv).toBe('ACC');
  });

  test('falls back to NODE_ENV when DEPLOYMENT_ENV is unset, so local dev is zero-config', () => {
    const config = loadConfig({ DEPLOYMENT_ENV: '', NODE_ENV: 'production', ...CREDENTIALS });

    expect(config.deploymentEnv).toBe('production');
    expect(config.displayEnv).toBe('PROD');
  });

  test('falls back to development when neither variable is set', () => {
    const config = loadConfig({ DEPLOYMENT_ENV: '', NODE_ENV: '' });

    expect(config.deploymentEnv).toBe('development');
    expect(config.displayEnv).toBe('development');
  });

  test('ACC and PROD are distinguishable even though both run NODE_ENV=production', () => {
    const acc = loadConfig({ NODE_ENV: 'production', DEPLOYMENT_ENV: 'acc', ...CREDENTIALS });
    const prod = loadConfig({ NODE_ENV: 'production', DEPLOYMENT_ENV: 'prod', ...CREDENTIALS });

    expect(acc.displayEnv).toBe('ACC');
    expect(prod.displayEnv).toBe('PROD');
  });
});

describe('environment predicates', () => {
  const savedNodeEnv = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = savedNodeEnv;
  });

  test('isProduction / isDevelopment / isTest reflect NODE_ENV', () => {
    const config = loadConfig({});

    process.env.NODE_ENV = 'production';
    expect([config.isProduction(), config.isDevelopment(), config.isTest()]).toEqual([
      true,
      false,
      false,
    ]);

    process.env.NODE_ENV = 'development';
    expect([config.isProduction(), config.isDevelopment(), config.isTest()]).toEqual([
      false,
      true,
      false,
    ]);

    process.env.NODE_ENV = 'test';
    expect([config.isProduction(), config.isDevelopment(), config.isTest()]).toEqual([
      false,
      false,
      true,
    ]);
  });
});

describe('value parsing', () => {
  test('numeric settings are parsed as base-10 integers', () => {
    const config = loadConfig({
      PORT: '8080',
      TRIPLYDB_TIMEOUT: '45000',
      OPERATON_TIMEOUT: '9000',
      DSO_TIMEOUT: '20000',
      CHAIN_EXECUTION_TIMEOUT: '7500',
      MAX_CHAIN_DEPTH: '25',
    });

    expect(config.port).toBe(8080);
    expect(config.triplydb.timeout).toBe(45000);
    expect(config.operaton.timeout).toBe(9000);
    expect(config.dso.timeout).toBe(20000);
    expect(config.performance.chainExecutionTimeout).toBe(7500);
    expect(config.performance.maxChainDepth).toBe(25);
  });

  test('numeric settings fall back to their defaults when unset', () => {
    const config = loadConfig({
      PORT: '',
      TRIPLYDB_TIMEOUT: '',
      OPERATON_TIMEOUT: '',
      DSO_TIMEOUT: '',
      CHAIN_EXECUTION_TIMEOUT: '',
      MAX_CHAIN_DEPTH: '',
    });

    expect(config.port).toBe(3001);
    expect(config.triplydb.timeout).toBe(30000);
    expect(config.operaton.timeout).toBe(10000);
    expect(config.dso.timeout).toBe(15000);
    expect(config.performance.chainExecutionTimeout).toBe(5000);
    expect(config.performance.maxChainDepth).toBe(10);
  });

  test('CORS_ORIGIN is split into a list of origins', () => {
    const config = loadConfig({ CORS_ORIGIN: 'https://a.example,https://b.example' });

    expect(config.corsOrigin).toEqual(['https://a.example', 'https://b.example']);
  });

  test('the TriplyDB target comes from its settings; only the token is publish-only (LDE #335)', () => {
    const config = loadConfig({
      TRIPLYDB_BASE_URL: 'https://api.other.triply.cc',
      TRIPLYDB_ACCOUNT: 'stevengort',
      TRIPLYDB_API_TOKEN: 'secret',
    });

    expect(config.triplydb.baseUrl).toBe('https://api.other.triply.cc');
    expect(config.triplydb.account).toBe('stevengort');
    expect(config.triplydb.publish).toEqual({ apiToken: 'secret' });
  });

  test('a trailing slash on TRIPLYDB_BASE_URL is stripped (#336)', () => {
    // Kept, every TriplyDB URL and the editors' picker URL got `//datasets/`.
    expect(
      loadConfig({ TRIPLYDB_BASE_URL: 'https://api.other.triply.cc//' }).triplydb.baseUrl
    ).toBe('https://api.other.triply.cc');
  });

  test('the TriplyDB target defaults to open-regels, with no account or token', () => {
    const config = loadConfig({
      TRIPLYDB_BASE_URL: '',
      TRIPLYDB_ACCOUNT: '',
      TRIPLYDB_API_TOKEN: '',
    });

    expect(config.triplydb.baseUrl).toBe('https://api.open-regels.triply.cc');
    expect(config.triplydb.account).toBe('');
    expect(config.triplydb.publish).toEqual({ apiToken: '' });
  });

  describe('TRIPLYDB_ENDPOINT defaults to the DMN-discovery endpoint (LDE #335)', () => {
    test('when unset and an account is set', () => {
      const config = loadConfig({
        TRIPLYDB_ENDPOINT: '',
        TRIPLYDB_BASE_URL: 'https://api.other.triply.cc',
        TRIPLYDB_ACCOUNT: 'org',
      });

      expect(config.triplydb.endpoint).toBe(
        'https://api.other.triply.cc/datasets/org/DMN-discovery/services/DMN-discovery/sparql'
      );
    });

    test('an explicit TRIPLYDB_ENDPOINT wins', () => {
      const config = loadConfig({
        TRIPLYDB_ENDPOINT: 'https://explicit.example/sparql',
        TRIPLYDB_ACCOUNT: 'org',
      });

      expect(config.triplydb.endpoint).toBe('https://explicit.example/sparql');
    });

    test('stays empty without an account', () => {
      expect(loadConfig({ TRIPLYDB_ENDPOINT: '', TRIPLYDB_ACCOUNT: '' }).triplydb.endpoint).toBe(
        ''
      );
    });
  });

  test('CORS_ORIGIN defaults to the local frontend', () => {
    expect(loadConfig({ CORS_ORIGIN: '' }).corsOrigin).toEqual(['http://localhost:3000']);
  });

  test('caching is opt-in — only the literal string "true" enables it', () => {
    expect(loadConfig({ ENABLE_CACHING: 'true' }).performance.enableCaching).toBe(true);
    expect(loadConfig({ ENABLE_CACHING: '1' }).performance.enableCaching).toBe(false);
    expect(loadConfig({ ENABLE_CACHING: '' }).performance.enableCaching).toBe(false);
  });

  test('eDOCS stub mode defaults to on, and only "false" turns it off', () => {
    expect(loadConfig({ EDOCS_STUB_MODE: '' }).edocs.stubMode).toBe(true);
    expect(loadConfig({ EDOCS_STUB_MODE: 'true' }).edocs.stubMode).toBe(true);
    expect(loadConfig({ EDOCS_STUB_MODE: 'false' }).edocs.stubMode).toBe(false);
  });

  test('DSO pre-production and production endpoints are configured independently', () => {
    const config = loadConfig({
      DSO_CATALOGUE_BASE_URL: 'https://pre.example/catalogus',
      DSO_CATALOGUE_BASE_URL_PROD: 'https://prod.example/catalogus',
      DSO_API_KEY: 'pre-key',
      DSO_API_KEY_PROD: 'prod-key',
    });

    expect(config.dso.catalogueBaseUrl).toBe('https://pre.example/catalogus');
    expect(config.dsoProd.catalogueBaseUrl).toBe('https://prod.example/catalogus');
    expect(config.dso.apiKey).toBe('pre-key');
    expect(config.dsoProd.apiKey).toBe('prod-key');
  });

  test('DSO defaults point at the pre-production service for the acc tier', () => {
    const config = loadConfig({ DSO_CATALOGUE_BASE_URL: '', DSO_RTR_BASE_URL: '' });

    expect(config.dso.catalogueBaseUrl).toContain('service.pre.omgevingswet.overheid.nl');
    expect(config.dso.rtrBaseUrl).toContain('service.pre.omgevingswet.overheid.nl');
  });
});

describe('validateConfig', () => {
  test('throws outside test runs when required settings are missing', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        OPERATON_USERNAME: 'u',
        OPERATON_PASSWORD: 'p',
        TRIPLYDB_ENDPOINT: '',
        TRIPLYDB_ACCOUNT: '',
        OPERATON_BASE_URL: '',
      })
    ).toThrow('Missing required configuration: triplydb.endpoint, operaton.baseUrl');
  });

  test('the missing endpoint is explained: set TRIPLYDB_ENDPOINT or TRIPLYDB_ACCOUNT', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        OPERATON_USERNAME: 'u',
        OPERATON_PASSWORD: 'p',
        TRIPLYDB_ENDPOINT: '',
        TRIPLYDB_ACCOUNT: '',
        OPERATON_BASE_URL: 'http://localhost:8080/engine-rest',
      })
    ).toThrow(/TRIPLYDB_ENDPOINT or TRIPLYDB_ACCOUNT/);
  });

  test('an account alone satisfies the endpoint requirement', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        OPERATON_USERNAME: 'u',
        OPERATON_PASSWORD: 'p',
        KEYCLOAK_URL: 'https://kc.example',
        TRIPLYDB_ENDPOINT: '',
        TRIPLYDB_ACCOUNT: 'org',
        OPERATON_BASE_URL: 'http://localhost:8080/engine-rest',
      })
    ).not.toThrow();
  });

  test('names only the settings that are actually missing', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        OPERATON_USERNAME: 'u',
        OPERATON_PASSWORD: 'p',
        TRIPLYDB_ENDPOINT: '',
        TRIPLYDB_ACCOUNT: '',
        OPERATON_BASE_URL: 'http://localhost:8080/engine-rest',
      })
    ).toThrow('Missing required configuration: triplydb.endpoint');
  });

  test('tolerates missing settings under NODE_ENV=test so the suite can run unconfigured', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'test', TRIPLYDB_ENDPOINT: '', OPERATON_BASE_URL: '' })
    ).not.toThrow();
  });

  test('does not throw when both required settings are present', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        OPERATON_USERNAME: 'u',
        OPERATON_PASSWORD: 'p',
        KEYCLOAK_URL: 'https://kc.example',
        TRIPLYDB_ENDPOINT: 'https://triplydb.example/sparql',
        OPERATON_BASE_URL: 'http://localhost:8080/engine-rest',
      })
    ).not.toThrow();
  });
  // #415 in ronl-business-api: Operaton requires a login on ACC and PROD. LDE ACC
  // runs NODE_ENV=acceptance, so the tier (DEPLOYMENT_ENV) decides, not NODE_ENV.
  const DEPLOYED = {
    TRIPLYDB_ENDPOINT: 'https://triplydb.example/sparql',
    OPERATON_BASE_URL: 'https://op.example/engine-rest',
    OPERATON_USERNAME: '',
    OPERATON_PASSWORD: '',
    KEYCLOAK_URL: 'https://kc.example',
  };

  test.each([
    ['acc', 'acceptance'],
    ['prod', 'production'],
  ])('DEPLOYMENT_ENV=%s requires Operaton credentials', (tier, nodeEnv) => {
    expect(() => loadConfig({ ...DEPLOYED, NODE_ENV: nodeEnv, DEPLOYMENT_ENV: tier })).toThrow(
      'Missing required configuration: operaton.username, operaton.password'
    );
  });

  test('a deployed tier starts once both credentials are set', () => {
    expect(() =>
      loadConfig({
        ...DEPLOYED,
        NODE_ENV: 'acceptance',
        DEPLOYMENT_ENV: 'acc',
        OPERATON_USERNAME: 'ldeBackendAcc',
        OPERATON_PASSWORD: 'secret',
      })
    ).not.toThrow();
  });

  test('local development starts without Operaton credentials', () => {
    expect(() =>
      loadConfig({ ...DEPLOYED, NODE_ENV: 'development', DEPLOYMENT_ENV: 'development' })
    ).not.toThrow();
  });

  test('NODE_ENV=test tolerates a deployed tier without credentials', () => {
    expect(() =>
      loadConfig({ ...DEPLOYED, NODE_ENV: 'test', DEPLOYMENT_ENV: 'acc' })
    ).not.toThrow();
  });
});

describe('sign-in and test deploys (#163)', () => {
  test('auth defaults to the local Keycloak, realm ronl and the three LDE clients', () => {
    const config = loadConfig({ KEYCLOAK_URL: '', KEYCLOAK_REALM: '', AUTH_CLIENTS: '' });

    expect(config.auth).toEqual({
      keycloakUrl: 'http://localhost:8080',
      realm: 'ronl',
      clients: ['linked-data-explorer', 'ttl-editor', 'lde-e2e'],
      role: 'lde-author',
    });
  });

  test('a trailing slash on KEYCLOAK_URL is stripped', () => {
    expect(
      loadConfig({ KEYCLOAK_URL: 'https://acc.keycloak.open-regels.nl/' }).auth.keycloakUrl
    ).toBe('https://acc.keycloak.open-regels.nl');
  });

  test('on PROD the default clients leave out lde-e2e, which PROD does not have (#332 M-5)', () => {
    const config = loadConfig({
      DEPLOYMENT_ENV: 'prod',
      KEYCLOAK_URL: 'https://keycloak.open-regels.nl',
      AUTH_CLIENTS: '',
    });
    expect(config.auth.clients).toEqual(['linked-data-explorer', 'ttl-editor']);
  });

  test('on ACC the default clients include lde-e2e', () => {
    const config = loadConfig({
      DEPLOYMENT_ENV: 'acc',
      KEYCLOAK_URL: 'https://acc.keycloak.open-regels.nl',
      AUTH_CLIENTS: '',
    });
    expect(config.auth.clients).toEqual(['linked-data-explorer', 'ttl-editor', 'lde-e2e']);
  });

  test('an explicit AUTH_CLIENTS on PROD is used as given', () => {
    const config = loadConfig({
      DEPLOYMENT_ENV: 'prod',
      KEYCLOAK_URL: 'https://keycloak.open-regels.nl',
      AUTH_CLIENTS: 'linked-data-explorer',
    });
    expect(config.auth.clients).toEqual(['linked-data-explorer']);
  });

  test('AUTH_CLIENTS is a comma-separated list, trimmed', () => {
    expect(loadConfig({ AUTH_CLIENTS: 'a, b' }).auth.clients).toEqual(['a', 'b']);
  });

  test('test deploys are off unless TEST_DEPLOY_ENABLED is exactly "true"', () => {
    expect(loadConfig({ TEST_DEPLOY_ENABLED: '' }).testDeploy.enabled).toBe(false);
    expect(loadConfig({ TEST_DEPLOY_ENABLED: '1' }).testDeploy.enabled).toBe(false);
    expect(loadConfig({ TEST_DEPLOY_ENABLED: 'true' }).testDeploy).toEqual({
      enabled: true,
      tenantId: 'TestOnly',
      ttlHours: 48,
      maxPerHour: 10,
    });
  });

  test.each([
    ['acc', 'acceptance'],
    ['prod', 'production'],
  ])('DEPLOYMENT_ENV=%s requires KEYCLOAK_URL', (tier, nodeEnv) => {
    expect(() =>
      loadConfig({
        TRIPLYDB_ENDPOINT: 'https://triplydb.example/sparql',
        OPERATON_BASE_URL: 'https://op.example/engine-rest',
        OPERATON_USERNAME: 'u',
        OPERATON_PASSWORD: 'p',
        KEYCLOAK_URL: '',
        NODE_ENV: nodeEnv,
        DEPLOYMENT_ENV: tier,
      })
    ).toThrow('Missing required configuration: auth.keycloakUrl');
  });
});

describe('DSO map batch', () => {
  test('defaults: two gemeenten at a time, role and client lde-batch', () => {
    const { dsoMap } = loadConfig({
      DSO_MAP_CONCURRENCY: '',
      DSO_MAP_ROLE: '',
      DSO_MAP_CLIENTS: '',
    });
    expect(dsoMap).toMatchObject({ concurrency: 2, role: 'lde-batch', clients: ['lde-batch'] });
  });

  test('all three can be set', () => {
    const { dsoMap } = loadConfig({
      DSO_MAP_CONCURRENCY: '4',
      DSO_MAP_ROLE: 'map-runner',
      DSO_MAP_CLIENTS: 'a, b',
    });
    expect(dsoMap).toMatchObject({ concurrency: 4, role: 'map-runner', clients: ['a', 'b'] });
  });

  test('makes at most 5 calls per second, unless set otherwise', () => {
    expect(loadConfig({ DSO_MAP_MAX_PER_SECOND: '' }).dsoMap.maxPerSecond).toBe(5);
    expect(loadConfig({ DSO_MAP_MAX_PER_SECOND: '2' }).dsoMap.maxPerSecond).toBe(2);
  });

  test('starts no nightly run by itself, unless given a time', () => {
    expect(loadConfig({ DSO_MAP_NIGHTLY_UTC: '' }).dsoMap.nightlyUtc).toBe('');
    expect(loadConfig({ DSO_MAP_NIGHTLY_UTC: '01:17' }).dsoMap.nightlyUtc).toBe('01:17');
  });

  test.each(['0', '-1', 'many'])('a concurrency of %s falls back to 2', (value) => {
    expect(loadConfig({ DSO_MAP_CONCURRENCY: value }).dsoMap.concurrency).toBe(2);
  });
});

describe('e2e-fixtures sync on ACC', () => {
  test('E2E_FIXTURES_SYNC names the engine; unset, it is empty', () => {
    expect(loadConfig({ E2E_FIXTURES_SYNC: '' }).e2eFixtures.syncEngine).toBe('');
    expect(
      loadConfig({ E2E_FIXTURES_SYNC: 'https://operaton.open-regels.nl/engine-rest' }).e2eFixtures
        .syncEngine
    ).toBe('https://operaton.open-regels.nl/engine-rest');
  });

  test('E2E_FIXTURES_ROOT overrides where the fixtures are read', () => {
    expect(loadConfig({ E2E_FIXTURES_ROOT: '/srv/fixtures' }).e2eFixtures.root).toBe(
      '/srv/fixtures'
    );
  });

  test('without E2E_FIXTURES_ROOT a checkout reads the repository root e2e-fixtures', () => {
    // packages/backend/e2e-fixtures exists only in the deploy package; pinned
    // absent so the case does not depend on the checkout.
    const spy = jest.spyOn(fs, 'existsSync').mockReturnValue(false);
    try {
      expect(loadConfig({ E2E_FIXTURES_ROOT: '' }).e2eFixtures.root).toBe(
        path.resolve(__dirname, '../../../../e2e-fixtures')
      );
    } finally {
      spy.mockRestore();
    }
  });

  test('a deploy package reads <package root>/e2e-fixtures', () => {
    const packageFixtures = path.resolve(__dirname, '../../e2e-fixtures');
    const spy = jest.spyOn(fs, 'existsSync').mockImplementation((p) => p === packageFixtures);
    try {
      expect(loadConfig({ E2E_FIXTURES_ROOT: '' }).e2eFixtures.root).toBe(packageFixtures);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('config.publicUrl (PUBLIC_URL)', () => {
  test('is undefined when unset', () => {
    expect(loadConfig({ PUBLIC_URL: '' }).publicUrl).toBeUndefined();
  });

  test('is the origin of an absolute http(s) URL', () => {
    expect(loadConfig({ PUBLIC_URL: 'https://regels.example.org/' }).publicUrl).toBe(
      'https://regels.example.org'
    );
    expect(loadConfig({ PUBLIC_URL: 'http://localhost:3001' }).publicUrl).toBe(
      'http://localhost:3001'
    );
  });

  test.each([
    'regels.example.org',
    'ftp://regels.example.org',
    'https://regels.example.org/api',
    'https://regels.example.org/?x=1',
    'https://regels.example.org/#frag',
    'https://regels.example.org?',
  ])('fails start-up naming PUBLIC_URL for %j', (value) => {
    expect(() => loadConfig({ PUBLIC_URL: value })).toThrow(/PUBLIC_URL/);
  });

  test('does not echo the value in the error', () => {
    expect(() => loadConfig({ PUBLIC_URL: 'https://user:secret@regels.example.org' })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('secret') })
    );
  });
});
