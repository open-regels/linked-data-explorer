import express, { Express } from 'express';
import helmet from 'helmet';
import { config } from './utils/config';
import logger from './utils/logger';
import routes from './routes';
import { corsMiddleware } from './middleware/cors.middleware';
import { errorHandler, notFoundHandler, BODY_SIZE_LIMIT } from './middleware/error.middleware';
import { versionMiddleware } from './middleware/version.middleware';
import { startDsoMapTimer } from './services/dsoMap.timer';
import { startFixtureSync } from './services/e2eFixtures.sync';
import { startTestDeployCleanup } from './services/testDeploy.service';
import { publishConfigProblem, readConfigProblem } from './services/triplydb.service';
import { migrateOrExit } from './db/migrateOrExit';
import { rootHandler } from './utils/rootViews';

const app: Express = express();

// Security middleware
app.use(helmet());

// apply CORS to both normal requests and preflight
app.use(corsMiddleware);
app.options('*', corsMiddleware);

// Body parsing middleware — only applied to routes registered after this point.
// The 10 MB limit accommodates large BPMN/DMN XML payloads submitted for deployment.
// A route with its own, smaller body-size limit (e.g. the CSP report
// collector's 64 kb, cspReports.routes.ts) still lands on the same error
// handler; the handler reads each body-parser error's own `limit` for the
// 413 `detail`, so BODY_SIZE_LIMIT is this app-wide default's value and the
// handler's fallback when an error carries no `limit` of its own — see
// middleware/error.middleware.ts.
app.use(express.json({ limit: BODY_SIZE_LIMIT }));
app.use(express.urlencoded({ extended: true, limit: BODY_SIZE_LIMIT }));

// Request logging
app.use((req, res, next) => {
  logger.info('Incoming request', {
    method: req.method,
    path: req.path,
    query: req.query,
    ip: req.ip,
  });
  next();
});

// API version middleware (adds API-Version header to all responses)
app.use(versionMiddleware);

// Mount API routes (routes already include /api and /v1 prefixes)
app.use(routes);

// Root endpoint — content-negotiated. Browsers (Accept: text/html) get a
// rendered HTML landing page; programmatic clients get JSON. Both views are
// derived from the shared route registry. See src/utils/rootView.ts and
// src/routes/registry.ts.
app.get('/', rootHandler);

// 404 handler (must be after all routes)
app.use(notFoundHandler);

// Error handler (must be last)
app.use(errorHandler);

// Start server
const startServer = async () => {
  await migrateOrExit();
  const port = config.port;
  const host = config.host;

  app.listen(port, host, () => {
    logger.info(`Server started`, {
      environment: config.nodeEnv,
      host,
      port,
      corsOrigin: config.corsOrigin,
      triplydbEndpoint: config.triplydb.endpoint,
      operatonBaseUrl: config.operaton.baseUrl,
    });

    logger.info(`API available at: http://${host}:${port}/v1`);
    logger.info(`Health check: http://${host}:${port}/v1/health`);
    logger.info(`Legacy API: http://${host}:${port}/api (deprecated)`);

    // Account and token set but the base URL refused: every publish would
    // answer 503 without saying why (#336).
    const publishProblem = publishConfigProblem();
    if (publishProblem) {
      logger.warn('Publishing is off: TRIPLYDB_BASE_URL is refused', {
        reason: publishProblem,
      });
    }

    // Account set but the base URL refused: GET /v1/triplydb/read-target
    // answers 503 and the explorers have no TriplyDB presets (LDE #335).
    const readProblem = readConfigProblem();
    if (readProblem) {
      logger.warn('TriplyDB reads are off: TRIPLYDB_BASE_URL is refused', {
        reason: readProblem,
      });
    }

    // #163: removes TestOnly deployments after 48 hours; a no-op unless
    // TEST_DEPLOY_ENABLED=true (localhost and ACC).
    startTestDeployCleanup();
    // A no-op unless DSO_MAP_NIGHTLY_UTC is set (production only).
    startDsoMapTimer();
    // A no-op unless E2E_FIXTURES_SYNC is set (ACC only); does not block.
    startFixtureSync();
  });
};

// Graceful shutdown
process.on('SIGTERM', () => {
  logger.info('SIGTERM received, shutting down gracefully...');
  process.exit(0);
});

process.on('SIGINT', () => {
  logger.info('SIGINT received, shutting down gracefully...');
  process.exit(0);
});

// Start the server
startServer();

export default app;
