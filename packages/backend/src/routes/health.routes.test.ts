import axios from 'axios';
import express from 'express';
import request from 'supertest';

jest.mock('../utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));
jest.mock('axios');
jest.mock('../services/sparql.service', () => ({
  sparqlService: { healthCheck: jest.fn() },
}));
// Mocked also to keep the service's ESM-only RDF dependencies out of Jest's
// CommonJS runtime.
jest.mock('../services/shacl-validation.service', () => ({
  __esModule: true,
  shaclValidationService: { getLayerStatus: jest.fn() },
}));
jest.mock('../services/triplydb.service', () => ({
  readTarget: jest.fn(),
}));
jest.mock('../utils/buildInfo', () => ({
  getBuildInfo: jest.fn(),
}));
jest.mock('../services/e2eFixtures.sync', () => ({
  getFixtureSyncStatus: jest.fn(),
}));

import { sparqlService } from '../services/sparql.service';
import { shaclValidationService } from '../services/shacl-validation.service';
import { readTarget } from '../services/triplydb.service';
import { getBuildInfo } from '../utils/buildInfo';
import { getFixtureSyncStatus } from '../services/e2eFixtures.sync';
import { logger } from '../utils/logger';
import healthRoutes from './health.routes';
import { config } from '../utils/config';
import { expectToMatchOperation } from '../openapi/testing/conformance';
import packageJson from '../../package.json';

const mockHealthCheck = sparqlService.healthCheck as jest.Mock;
const mockAxiosGet = axios.get as jest.Mock;
const mockWarn = logger.warn as jest.Mock;
const mockGetLayerStatus = shaclValidationService.getLayerStatus as jest.Mock;
const mockReadTarget = readTarget as jest.Mock;
const mockGetBuildInfo = getBuildInfo as jest.Mock;
const mockGetFixtureSyncStatus = getFixtureSyncStatus as jest.Mock;

const OFF_SYNC = { state: 'off', checkedAt: null, deployed: [], problems: [] };

const TRACKED_BUILD = {
  sha: '56c9605c68e9a1b2c3d4e5f60718293a4b5c6d7e',
  shortSha: '56c9605',
  run: '412',
  isTracked: true,
  label: 'build 56c9605 · #412',
};

const LOCAL_BUILD = { sha: '', shortSha: '', run: '', isTracked: false, label: 'local build' };

const COMPLETE_SHAPES = {
  complete: true,
  layers: {
    cprmv: { label: 'CPRMV 0.4.1', loaded: true },
    'cpsv-ap': { label: 'CPSV-AP 3.2.0', loaded: true },
    'ronl-custom': { label: 'RONL Custom', loaded: true },
  },
};

function makeApp() {
  const app = express();
  app.use('/v1/health', healthRoutes);
  return app;
}

beforeEach(() => {
  mockHealthCheck.mockReset();
  mockAxiosGet.mockReset();
  mockWarn.mockReset();
  mockGetLayerStatus.mockReset();
  mockGetLayerStatus.mockResolvedValue(COMPLETE_SHAPES);
  mockReadTarget.mockReset();
  mockReadTarget.mockReturnValue(null);
  mockGetBuildInfo.mockReset();
  mockGetBuildInfo.mockReturnValue(TRACKED_BUILD);
  mockGetFixtureSyncStatus.mockReset();
  mockGetFixtureSyncStatus.mockReturnValue(OFF_SYNC);
});

describe('GET /v1/health', () => {
  test('returns 200 healthy when both TriplyDB and Operaton are up', async () => {
    mockHealthCheck.mockResolvedValue({ status: 'up', latency: 42 });
    mockAxiosGet.mockResolvedValue({ status: 200 });

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('healthy');
    expect(res.body.services.triplydb.status).toBe('up');
    expect(res.body.services.operaton.status).toBe('up');
    expect(res.headers['api-version']).toBeDefined();
    expectToMatchOperation(res, 'get', '/health');
  });

  test('probes Operaton with the configured credentials (#415 in ronl-business-api)', async () => {
    mockHealthCheck.mockResolvedValue({ status: 'up', latency: 1 });
    mockAxiosGet.mockResolvedValue({ status: 200 });
    config.operaton.username = 'svc';
    config.operaton.password = 'pw';
    try {
      await request(makeApp()).get('/v1/health');
    } finally {
      delete config.operaton.username;
      delete config.operaton.password;
    }

    expect(mockAxiosGet).toHaveBeenCalledWith(
      expect.stringMatching(/\/version$/),
      expect.objectContaining({ auth: { username: 'svc', password: 'pw' } })
    );
  });

  test('returns 200 degraded when TriplyDB reports down', async () => {
    mockHealthCheck.mockResolvedValue({ status: 'down', error: 'connection refused' });
    mockAxiosGet.mockResolvedValue({ status: 200 });

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('degraded');
    expect(res.body.services.triplydb.status).toBe('down');
    expect(res.body.services.triplydb.endpoints.default.status).toBe('down');
    expect(res.body.services.operaton.status).toBe('up');
    expectToMatchOperation(res, 'get', '/health');
  });

  test('returns 200 degraded when the TriplyDB check itself throws', async () => {
    mockHealthCheck.mockRejectedValue(new Error('network error'));
    mockAxiosGet.mockResolvedValue({ status: 200 });

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('degraded');
    expect(res.body.services.triplydb.status).toBe('down');
  });

  test('returns 503 degraded when Operaton is unreachable', async () => {
    mockHealthCheck.mockResolvedValue({ status: 'up', latency: 10 });
    mockAxiosGet.mockRejectedValue(new Error('ECONNREFUSED'));

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.services.operaton.status).toBe('down');
    expect(res.body.services.triplydb.status).toBe('up');
    expectToMatchOperation(res, 'get', '/health');
  });

  test('degrades when both dependencies are down', async () => {
    mockHealthCheck.mockResolvedValue({ status: 'down' });
    mockAxiosGet.mockRejectedValue(new Error('ECONNREFUSED'));

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.services.triplydb.status).toBe('down');
    expect(res.body.services.operaton.status).toBe('down');
    expectToMatchOperation(res, 'get', '/health');
  });
});

const BASE = 'https://triplydb.example.org';
const TARGET = {
  baseUrl: BASE,
  account: 'acme',
  endpoints: {
    dmnDiscovery: `${BASE}/datasets/acme/DMN-discovery/services/DMN-discovery/sparql`,
    ronl: `${BASE}/datasets/acme/RONL/services/RONL/sparql`,
    facts: `${BASE}/datasets/acme/facts/services/facts/sparql`,
  },
};

describe('TriplyDB endpoints', () => {
  beforeEach(() => {
    mockAxiosGet.mockResolvedValue({ status: 200 });
  });

  test('without a read target only the default endpoint is probed', async () => {
    mockHealthCheck.mockResolvedValue({ status: 'up', latency: 7 });

    const res = await request(makeApp()).get('/v1/health');

    expect(mockHealthCheck).toHaveBeenCalledTimes(1);
    expect(mockHealthCheck).toHaveBeenCalledWith(undefined, expect.any(Number));
    expect(Object.keys(res.body.services.triplydb.endpoints)).toEqual(['default']);
    expect(res.body.services.triplydb.endpoints.default).toEqual({
      status: 'up',
      latency: 7,
      url: config.triplydb.endpoint,
    });
    expect(res.body.services.triplydb.latency).toBe(7);
    expectToMatchOperation(res, 'get', '/health');
  });

  test('with a read target the three datasets are probed, the default one once', async () => {
    const original = config.triplydb.endpoint;
    config.triplydb.endpoint = TARGET.endpoints.dmnDiscovery;
    mockReadTarget.mockReturnValue(TARGET);
    mockHealthCheck.mockResolvedValue({ status: 'up', latency: 3 });
    try {
      const res = await request(makeApp()).get('/v1/health');

      expect(mockHealthCheck).toHaveBeenCalledTimes(3);
      expect(mockHealthCheck).toHaveBeenCalledWith(TARGET.endpoints.ronl, expect.any(Number));
      expect(mockHealthCheck).toHaveBeenCalledWith(TARGET.endpoints.facts, expect.any(Number));
      expect(res.status).toBe(200);
      expect(res.body.services.triplydb.status).toBe('up');
      expect(res.body.services.triplydb.endpoints).toEqual({
        dmnDiscovery: {
          status: 'up',
          latency: 3,
          url: TARGET.endpoints.dmnDiscovery,
          dataset: 'DMN-discovery',
        },
        ronl: { status: 'up', latency: 3, url: TARGET.endpoints.ronl, dataset: 'RONL' },
        facts: { status: 'up', latency: 3, url: TARGET.endpoints.facts, dataset: 'facts' },
      });
      expectToMatchOperation(res, 'get', '/health');
    } finally {
      config.triplydb.endpoint = original;
    }
  });

  test('the same endpoint written differently is probed once', async () => {
    const original = config.triplydb.endpoint;
    config.triplydb.endpoint = `${TARGET.endpoints.dmnDiscovery.replace('triplydb.example.org', 'TriplyDB.Example.org')}/`;
    mockReadTarget.mockReturnValue(TARGET);
    mockHealthCheck.mockResolvedValue({ status: 'up', latency: 1 });
    try {
      const res = await request(makeApp()).get('/v1/health');

      expect(mockHealthCheck).toHaveBeenCalledTimes(3);
      expect(Object.keys(res.body.services.triplydb.endpoints)).not.toContain('default');
    } finally {
      config.triplydb.endpoint = original;
    }
  });

  test('TriplyDB and Operaton are checked at the same time', async () => {
    mockHealthCheck.mockResolvedValue({ status: 'up', latency: 1 });
    let triplyStartedBeforeOperatonSettled = false;
    let operatonSettled = false;
    mockHealthCheck.mockImplementation(async () => {
      triplyStartedBeforeOperatonSettled = !operatonSettled;
      return { status: 'up', latency: 1 };
    });
    mockAxiosGet.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      operatonSettled = true;
      return { status: 200 };
    });

    await request(makeApp()).get('/v1/health');

    expect(triplyStartedBeforeOperatonSettled).toBe(true);
  });

  test('a default endpoint that differs from the target is probed as well', async () => {
    mockReadTarget.mockReturnValue(TARGET);
    mockHealthCheck.mockResolvedValue({ status: 'up', latency: 1 });

    const res = await request(makeApp()).get('/v1/health');

    expect(mockHealthCheck).toHaveBeenCalledTimes(4);
    expect(Object.keys(res.body.services.triplydb.endpoints).sort()).toEqual([
      'default',
      'dmnDiscovery',
      'facts',
      'ronl',
    ]);
  });

  test('one endpoint down marks TriplyDB and the service degraded, and names it', async () => {
    mockReadTarget.mockReturnValue(TARGET);
    mockHealthCheck.mockImplementation(async (endpoint?: string) =>
      endpoint === TARGET.endpoints.facts
        ? { status: 'down', error: 'HTTP 404' }
        : { status: 'up', latency: 2 }
    );

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('degraded');
    expect(res.body.services.triplydb.status).toBe('down');
    const { endpoints } = res.body.services.triplydb;
    expect(endpoints.facts).toMatchObject({ status: 'down', latency: 0, dataset: 'facts' });
    expect(endpoints.ronl.status).toBe('up');
    expect(endpoints.default.status).toBe('up');
    expectToMatchOperation(res, 'get', '/health');
  });

  test('every endpoint down is still 200 degraded, with the detail', async () => {
    mockReadTarget.mockReturnValue(TARGET);
    mockHealthCheck.mockResolvedValue({ status: 'down', error: 'refused' });

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('degraded');
    const endpoints = Object.values(res.body.services.triplydb.endpoints) as Array<{
      status: string;
    }>;
    expect(endpoints).toHaveLength(4);
    expect(endpoints.every((e) => e.status === 'down')).toBe(true);
    expectToMatchOperation(res, 'get', '/health');
  });

  test('a probe that throws is reported down without hiding the others', async () => {
    mockReadTarget.mockReturnValue(TARGET);
    mockHealthCheck.mockImplementation(async (endpoint?: string) => {
      if (endpoint === TARGET.endpoints.ronl) throw new Error('boom');
      return { status: 'up', latency: 2 };
    });

    const res = await request(makeApp()).get('/v1/health');

    expect(res.body.services.triplydb.endpoints.ronl.status).toBe('down');
    expect(res.body.services.triplydb.endpoints.facts.status).toBe('up');
    expect(res.body.services.triplydb.status).toBe('down');
  });

  test('a probe that never answers is cut off and reported down', async () => {
    const original = config.triplydb.timeout;
    config.triplydb.timeout = 50;
    mockHealthCheck.mockReturnValue(new Promise(() => undefined));
    try {
      const res = await request(makeApp()).get('/v1/health');

      expect(res.body.services.triplydb.endpoints.default.status).toBe('down');
      expect(res.body.status).toBe('degraded');
    } finally {
      config.triplydb.timeout = original;
    }
  });

  test('credentials in an endpoint URL are not echoed', async () => {
    const original = config.triplydb.endpoint;
    config.triplydb.endpoint = 'https://user:secret@triplydb.example.org/sparql';
    mockHealthCheck.mockResolvedValue({ status: 'up', latency: 1 });
    try {
      const res = await request(makeApp()).get('/v1/health');
      expect(JSON.stringify(res.body)).not.toContain('secret');
    } finally {
      config.triplydb.endpoint = original;
    }
  });
});

describe('health payload', () => {
  beforeEach(() => {
    mockHealthCheck.mockResolvedValue({ status: 'up', latency: 42 });
    mockAxiosGet.mockResolvedValue({ status: 200 });
  });

  test('reports the application metadata and documentation pointer', async () => {
    const res = await request(makeApp()).get('/v1/health');

    expect(res.body).toMatchObject({
      name: 'Linked Data Explorer Backend',
      version: packageJson.version,
      documentation: '/v1/openapi.json',
    });
    expect(typeof res.body.uptime).toBe('number');
    expect(res.body.timestamp).toEqual(expect.any(String));
  });

  test('stamps the API-Version and an explicit JSON content type', async () => {
    const res = await request(makeApp()).get('/v1/health');

    expect(res.headers['api-version']).toBe(packageJson.version);
    expect(res.headers['content-type']).toMatch(/application\/json/);
  });

  test('records a fresh lastCheck timestamp per dependency', async () => {
    const res = await request(makeApp()).get('/v1/health');

    expect(Date.parse(res.body.services.triplydb.lastCheck)).not.toBeNaN();
    expect(Date.parse(res.body.services.operaton.lastCheck)).not.toBeNaN();
  });

  test('measures the Operaton round trip', async () => {
    const res = await request(makeApp()).get('/v1/health');

    expect(res.body.services.operaton.latency).toBeGreaterThanOrEqual(0);
  });

  test('falls back to zero latency when TriplyDB reports none', async () => {
    mockHealthCheck.mockResolvedValue({ status: 'up' });

    const res = await request(makeApp()).get('/v1/health');

    expect(res.body.services.triplydb.latency).toBe(0);
  });
});

describe('non-Error failures', () => {
  test('a non-Error rejection from TriplyDB is still reported as down', async () => {
    mockHealthCheck.mockRejectedValue('socket hang up');
    mockAxiosGet.mockResolvedValue({ status: 200 });

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.services.triplydb.status).toBe('down');
    expect(mockWarn).toHaveBeenCalledWith('TriplyDB health check failed', {
      endpoint: 'default',
      error: 'Unknown error',
    });
  });

  test('a non-Error rejection from Operaton is still reported as down', async () => {
    mockHealthCheck.mockResolvedValue({ status: 'up', latency: 1 });
    mockAxiosGet.mockRejectedValue('socket hang up');

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(503);
    expect(res.body.services.operaton.status).toBe('down');
    expect(mockWarn).toHaveBeenCalledWith('Operaton health check failed', {
      error: 'Unknown error',
    });
  });
});

describe('outer safety net', () => {
  // The per-dependency checks swallow their own failures, so the outer catch
  // only fires if the health handler itself breaks. Making the degraded-path
  // logging throw is the way to reach it, and proves the endpoint still answers
  // with a well-formed 503 envelope rather than an unhandled rejection.
  test('an unexpected failure yields a 503 unhealthy envelope', async () => {
    mockHealthCheck.mockResolvedValue({ status: 'down', error: 'connection refused' });
    mockAxiosGet.mockResolvedValue({ status: 200 });
    mockWarn.mockImplementation(() => {
      throw new Error('logging subsystem failed');
    });

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(503);
    expect(res.body.status).toBe('unhealthy');
    expect(res.body.error).toBe('logging subsystem failed');
    expect(res.body.name).toBe('Linked Data Explorer Backend');
    expect(res.headers['api-version']).toBe(packageJson.version);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expectToMatchOperation(res, 'get', '/health');
  });

  test('a non-Error failure falls back to a generic message', async () => {
    mockHealthCheck.mockResolvedValue({ status: 'down' });
    mockAxiosGet.mockResolvedValue({ status: 200 });
    mockWarn.mockImplementation(() => {
      throw 'not an Error';
    });

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(503);
    expect(res.body.error).toBe('Health check failed');
  });
});

describe('build provenance', () => {
  beforeEach(() => {
    mockHealthCheck.mockResolvedValue({ status: 'up', latency: 42 });
    mockAxiosGet.mockResolvedValue({ status: 200 });
  });

  test('reports the running build alongside an unchanged release version', async () => {
    const res = await request(makeApp()).get('/v1/health');

    expect(res.body.build).toEqual(TRACKED_BUILD);
    expect(res.body.version).toBe(packageJson.version);
    expect(res.headers['api-version']).toBe(packageJson.version);
  });

  // Local development and tests have no build-info.json. That must be visible
  // in the payload, but it is not a health problem.
  test('an untracked build is reported without changing the health status', async () => {
    mockGetBuildInfo.mockReturnValue(LOCAL_BUILD);

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('healthy');
    expect(res.body.build).toEqual(LOCAL_BUILD);
    expectToMatchOperation(res, 'get', '/health');
  });

  test('the build is still reported when a dependency is down', async () => {
    mockAxiosGet.mockRejectedValue(new Error('ECONNREFUSED'));

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(503);
    expect(res.body.build).toEqual(TRACKED_BUILD);
  });
});

describe('SHACL shape layers', () => {
  beforeEach(() => {
    mockHealthCheck.mockResolvedValue({ status: 'up', latency: 42 });
    mockAxiosGet.mockResolvedValue({ status: 200 });
  });

  test('reports which shape layers are loaded', async () => {
    const res = await request(makeApp()).get('/v1/health');

    expect(res.body.shacl).toEqual(COMPLETE_SHAPES);
  });

  // A missing shape layer breaks one feature, not the API. It is reported for the
  // deploy workflows to fail on, but it must not turn the endpoint into a 503 that
  // a platform health probe would act on.
  test('an incomplete shape set is reported without changing the health status', async () => {
    mockGetLayerStatus.mockResolvedValue({
      complete: false,
      layers: { ...COMPLETE_SHAPES.layers, cprmv: { label: 'CPRMV 0.4.1', loaded: false } },
    });

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('healthy');
    expect(res.body.shacl.complete).toBe(false);
    expect(res.body.shacl.layers.cprmv.loaded).toBe(false);
  });

  test('a failure reading the shape status reports the set incomplete, not the API unhealthy', async () => {
    mockGetLayerStatus.mockRejectedValue(new Error('EACCES'));

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('healthy');
    expect(res.body.shacl).toEqual({ complete: false, error: 'EACCES' });
    expect(mockWarn).toHaveBeenCalledWith('SHACL shape status check failed', { error: 'EACCES' });
    expectToMatchOperation(res, 'get', '/health');
  });
});

describe('e2e-fixtures sync', () => {
  beforeEach(() => {
    mockHealthCheck.mockResolvedValue({ status: 'up', latency: 42 });
    mockAxiosGet.mockResolvedValue({ status: 200 });
  });

  test('reports the sync status without changing the health status', async () => {
    const failed = {
      state: 'failed',
      checkedAt: '2026-12-09T08:00:00.000Z',
      deployed: [],
      problems: ['x'],
    };
    mockGetFixtureSyncStatus.mockReturnValue(failed);

    const res = await request(makeApp()).get('/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('healthy');
    expect(res.body.e2eFixtures).toEqual(failed);
    expectToMatchOperation(res, 'get', '/health');
  });

  test('is present when the sync is off', async () => {
    const res = await request(makeApp()).get('/v1/health');

    expect(res.body.e2eFixtures).toEqual(OFF_SYNC);
    expectToMatchOperation(res, 'get', '/health');
  });
});

describe('GET /v1/health/ready (#422)', () => {
  it('answers 200 with status, version and build, and calls nothing', async () => {
    mockHealthCheck.mockRejectedValue(new Error('TriplyDB down'));
    mockAxiosGet.mockRejectedValue(new Error('Operaton down'));

    const res = await request(makeApp()).get('/v1/health/ready');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'ready',
      version: packageJson.version,
      build: TRACKED_BUILD,
    });
    expect(res.headers['api-version']).toBe(packageJson.version);
    expect(mockHealthCheck).not.toHaveBeenCalled();
    expect(mockAxiosGet).not.toHaveBeenCalled();
    expect(mockGetLayerStatus).not.toHaveBeenCalled();
    expectToMatchOperation(res, 'get', '/health/ready');
  });
});
