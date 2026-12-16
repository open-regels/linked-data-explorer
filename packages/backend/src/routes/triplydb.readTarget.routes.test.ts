// GET /v1/triplydb/read-target with the service mocked (LDE #335, #444). The
// sibling triplydb.read-target.test.ts runs the real service.

import express from 'express';
import request from 'supertest';

jest.mock('../utils/logger', () => ({
  __esModule: true,
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
jest.mock('../services/triplydb.service', () => ({
  __esModule: true,
  readTarget: jest.fn(),
}));

import * as triplydbService from '../services/triplydb.service';
import triplydbReadTargetRoutes from './triplydb.readTarget.routes';
import packageJson from '../../package.json';
import { errorHandler } from '../middleware/error.middleware';
import { versionMiddleware } from '../middleware/version.middleware';
import { expectToMatchOperation } from '../openapi/testing/conformance';

const svc = triplydbService as unknown as Record<string, jest.Mock>;

const READ_TARGET = {
  baseUrl: 'https://api.open-regels.triply.cc',
  account: 'stevengort',
  endpoints: {
    dmnDiscovery:
      'https://api.open-regels.triply.cc/datasets/stevengort/DMN-discovery/services/DMN-discovery/sparql',
    ronl: 'https://api.open-regels.triply.cc/datasets/stevengort/RONL/services/RONL/sparql',
    facts: 'https://api.open-regels.triply.cc/datasets/stevengort/facts/services/facts/sparql',
  },
};

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(versionMiddleware); // app-wide in index.ts
  app.use('/v1/triplydb/read-target', triplydbReadTargetRoutes);
  app.use(errorHandler);
  return app;
}

beforeEach(() => {
  svc.readTarget.mockReset();
  svc.readTarget.mockReturnValue(READ_TARGET);
});

describe('GET /v1/triplydb/read-target (LDE #335)', () => {
  test('answers the base URL, account and the three endpoints, with API-Version', async () => {
    const res = await request(makeApp()).get('/v1/triplydb/read-target');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(READ_TARGET);
    expect(res.headers['api-version']).toBe(packageJson.version);
  });

  test('answers 503 when the TriplyDB is not configured', async () => {
    svc.readTarget.mockReturnValue(null);

    const res = await request(makeApp()).get('/v1/triplydb/read-target');

    expect(res.status).toBe(503);
    expect(res.body.title).toBe('TriplyDB not configured');
    expect(res.body.detail).toBe('No TriplyDB is configured on this backend');
  });

  test('is served as documented in the OpenAPI description', async () => {
    const ok = await request(makeApp()).get('/v1/triplydb/read-target');
    expect(ok.status).toBe(200);
    expectToMatchOperation(ok, 'get', '/triplydb/read-target');

    svc.readTarget.mockReturnValue(null);
    const off = await request(makeApp()).get('/v1/triplydb/read-target');
    expect(off.status).toBe(503);
    expectToMatchOperation(off, 'get', '/triplydb/read-target');
  });
});
