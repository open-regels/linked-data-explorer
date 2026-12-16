import express from 'express';
import request from 'supertest';

jest.mock('../utils/logger', () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

import logger from '../utils/logger';
import { versionMiddleware } from '../middleware/version.middleware';
import { OpenApiDocument, readOpenApiDocument, readOpenApiV2Document } from '../openapi/document';
import { expectToMatchOperation } from '../openapi/testing/conformance';
import { createOpenApiRouter } from './openapi.routes';

const mockLoggerError = logger.error as jest.Mock;

function makeApp(load?: () => OpenApiDocument, publicUrl?: string) {
  const app = express();
  // Mounted app-wide in index.ts; added here so the header rule is checked too.
  app.use(versionMiddleware);
  app.use('/v1/openapi.json', createOpenApiRouter(load ?? readOpenApiDocument, 'v1', publicUrl));
  return app;
}

beforeEach(() => {
  mockLoggerError.mockReset();
});

describe('GET /v1/openapi.json', () => {
  test('serves the built document, as the document describes', async () => {
    const res = await request(makeApp()).get('/v1/openapi.json');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ...readOpenApiDocument(),
      servers: [expect.objectContaining({ url: expect.stringMatching(/\/v1$/) })],
    });
    expectToMatchOperation(res, 'get', '/openapi.json');
  });

  test('sets servers to the host it was reached at', async () => {
    const res = await request(makeApp()).get('/v1/openapi.json').set('Host', 'lde.example.org');

    expect(res.body.servers).toEqual([{ url: 'http://lde.example.org/v1' }]);
  });

  test('sets servers to PUBLIC_URL when configured', async () => {
    const res = await request(makeApp(undefined, 'https://regels.example.org'))
      .get('/v1/openapi.json')
      .set('Host', 'lde.example.org');

    expect(res.body.servers).toEqual([{ url: 'https://regels.example.org/v1' }]);
  });

  test('keeps the placeholder for a forged Host', async () => {
    const res = await request(makeApp()).get('/v1/openapi.json').set('Host', 'evil.example/x');

    expect(res.body.servers).toEqual(readOpenApiDocument().servers);
  });

  test('lets any origin read it, as /core/publish-openapi requires', async () => {
    const res = await request(makeApp())
      .get('/v1/openapi.json')
      .set('Origin', 'https://viewer.example');

    expect(res.headers['access-control-allow-origin']).toBe('*');
  });

  test('reads the document once', async () => {
    const load = jest.fn(() => readOpenApiDocument());
    const app = makeApp(load);

    await request(app).get('/v1/openapi.json');
    await request(app).get('/v1/openapi.json');

    expect(load).toHaveBeenCalledTimes(1);
  });

  test('answers 500, as documented, when the document cannot be read', async () => {
    const res = await request(
      makeApp(() => {
        throw new Error('ENOENT: no such file');
      })
    ).get('/v1/openapi.json');

    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({
      status: 500,
      title: 'OpenAPI description unavailable',
      detail: 'The OpenAPI description is not available',
      code: 'OPENAPI_UNAVAILABLE',
    });
    expectToMatchOperation(res, 'get', '/openapi.json');
    expect(mockLoggerError).toHaveBeenCalledWith('[openapi] document unavailable', {
      error: 'ENOENT: no such file',
    });
  });

  test('does not cache a failed read', async () => {
    const load = jest
      .fn<OpenApiDocument, []>()
      .mockImplementationOnce(() => {
        throw new Error('not yet built');
      })
      .mockImplementation(() => readOpenApiDocument());
    const app = makeApp(load);

    expect((await request(app).get('/v1/openapi.json')).status).toBe(500);
    expect((await request(app).get('/v1/openapi.json')).status).toBe(200);
  });
});

describe('GET /v2/openapi.json', () => {
  test('serves the v2 document, as documented there', async () => {
    const app = express();
    app.use(versionMiddleware);
    app.use('/v2/openapi.json', createOpenApiRouter(readOpenApiV2Document, 'v2', undefined));

    const res = await request(app).get('/v2/openapi.json').set('Host', 'lde.example.org');

    expect(res.body.servers).toEqual([{ url: 'http://lde.example.org/v2' }]);

    expect(res.status).toBe(200);
    expect(res.body.servers[0].url).toMatch(/\/v2$/);
    expectToMatchOperation(res, 'get', '/openapi.json', readOpenApiV2Document());
  });
});
