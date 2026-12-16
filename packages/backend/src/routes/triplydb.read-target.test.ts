// GET /v1/triplydb/read-target through the real service (LDE #335). The route
// suite mocks the service; this one proves the token never reaches the answer.

import express from 'express';
import request from 'supertest';

jest.mock('../utils/logger', () => ({
  __esModule: true,
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
jest.mock('../middleware/auth.middleware', () => ({
  requireAuthor: (_req: unknown, _res: unknown, next: () => void) => next(),
  optionalAuthor: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

import { config } from '../utils/config';
import triplydbReadTargetRoutes from './triplydb.readTarget.routes';
import packageJson from '../../package.json';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/v1/triplydb/read-target', triplydbReadTargetRoutes);
  return app;
}

const TOKEN = 'tok-SECRET';
const saved = { baseUrl: config.triplydb.baseUrl, account: config.triplydb.account };
const savedPublish = { ...config.triplydb.publish };

beforeEach(() => {
  Object.assign(config.triplydb, {
    baseUrl: 'https://api.open-regels.triply.cc',
    account: 'stevengort',
  });
  Object.assign(config.triplydb.publish, { apiToken: TOKEN });
});
afterAll(() => {
  Object.assign(config.triplydb, saved);
  Object.assign(config.triplydb.publish, savedPublish);
});

describe('GET /v1/triplydb/read-target, real service', () => {
  test('answers 200 with the endpoints and an API-Version header, never the token', async () => {
    const res = await request(makeApp()).get('/v1/triplydb/read-target');

    expect(res.status).toBe(200);
    expect(res.headers['api-version']).toBe(packageJson.version);
    expect(res.body.account).toBe('stevengort');
    expect(res.body.endpoints.facts).toBe(
      'https://api.open-regels.triply.cc/datasets/stevengort/facts/services/facts/sparql'
    );
    expect(res.text).not.toContain(TOKEN);
  });

  test('answers 503 as a Problem without an account, and not with the token either', async () => {
    Object.assign(config.triplydb, { account: '' });

    const res = await request(makeApp()).get('/v1/triplydb/read-target');

    expect(res.status).toBe(503);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.text).not.toContain(TOKEN);
  });

  test('answers 200 with no token configured: reads need none', async () => {
    Object.assign(config.triplydb.publish, { apiToken: '' });

    const res = await request(makeApp()).get('/v1/triplydb/read-target');

    expect(res.status).toBe(200);
  });
});
