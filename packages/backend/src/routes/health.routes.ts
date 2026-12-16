// packages/backend/src/routes/health.routes.ts
// Dutch Government API Design Rules Compliant Implementation - FIXED

import { Router, Request, Response } from 'express';
import axios from 'axios';
import { config } from '../utils/config';
import { operatonBasicAuth } from '../utils/operaton-auth';
import { logger } from '../utils/logger';
import { sparqlService } from '../services/sparql.service';
import { shaclValidationService, ShaclLayerStatus } from '../services/shacl-validation.service';
import { getBuildInfo } from '../utils/buildInfo';
import { getFixtureSyncStatus } from '../services/e2eFixtures.sync';
import { readTarget } from '../services/triplydb.service';
import { TRIPLYDB_DATASETS } from '../utils/triplydbDatasets';

const router = Router();

// Get package.json for version info
import packageJson from '../../package.json';

/** Longest a TriplyDB probe may take; the probes run side by side. */
const TRIPLYDB_PROBE_TIMEOUT_MS = 5000;
const probeTimeout = () => Math.min(config.triplydb.timeout, TRIPLYDB_PROBE_TIMEOUT_MS);

interface TriplyEndpointHealth {
  status: 'up' | 'down';
  latency: number;
  url: string;
  dataset?: string;
}

/** The URL without credentials, so a misconfigured endpoint cannot leak them. */
function publicUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return url;
  }
}

/** The same endpoint written differently: case of the host, trailing slashes. */
function sameEndpoint(a: string, b: string): boolean {
  const normal = (url: string): string => {
    try {
      const u = new URL(url.trim());
      // The URL parser lower-cases the scheme and host.
      return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}${u.search}`;
    } catch {
      return url.trim().replace(/\/+$/, '');
    }
  };
  return normal(a) === normal(b);
}

/**
 * Probe TriplyDB: the default endpoint (DMN discovery) and, when a read target
 * is configured, the endpoints the frontends read from (#335): DMN discovery,
 * RONL and facts. The default endpoint is probed once; when it is the read
 * target's DMN-discovery endpoint it is reported as `dmnDiscovery` only.
 * Without a read target, only the default endpoint is probed. Never throws.
 */
async function probeTriplyDb(): Promise<Record<string, TriplyEndpointHealth>> {
  const defaultUrl = config.triplydb.endpoint;
  const target = readTarget();
  const probes: Array<{ key: string; url: string; endpoint?: string; dataset?: string }> = [];
  if (!target || !sameEndpoint(target.endpoints.dmnDiscovery, defaultUrl)) {
    probes.push({ key: 'default', url: defaultUrl });
  }
  if (target) {
    probes.push(
      {
        key: 'dmnDiscovery',
        url: target.endpoints.dmnDiscovery,
        endpoint: target.endpoints.dmnDiscovery,
        dataset: TRIPLYDB_DATASETS.dmnDiscovery,
      },
      {
        key: 'ronl',
        url: target.endpoints.ronl,
        endpoint: target.endpoints.ronl,
        dataset: TRIPLYDB_DATASETS.ronl,
      },
      {
        key: 'facts',
        url: target.endpoints.facts,
        endpoint: target.endpoints.facts,
        dataset: TRIPLYDB_DATASETS.facts,
      }
    );
  }

  const results = await Promise.all(
    probes.map(async (probe): Promise<[string, TriplyEndpointHealth]> => {
      let timer: NodeJS.Timeout | undefined;
      const entry = (status: 'up' | 'down', latency = 0): [string, TriplyEndpointHealth] => [
        probe.key,
        {
          status,
          latency,
          url: publicUrl(probe.url),
          ...(probe.dataset && { dataset: probe.dataset }),
        },
      ];
      try {
        const timeout = new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('TriplyDB probe timed out')), probeTimeout());
        });
        const result = await Promise.race([
          sparqlService.healthCheck(probe.endpoint, probeTimeout()),
          timeout,
        ]);
        if (result.status === 'down') {
          logger.warn('TriplyDB health check failed', { endpoint: probe.key, error: result.error });
        }
        return entry(result.status, result.latency || 0);
      } catch (error) {
        logger.warn('TriplyDB health check failed', {
          endpoint: probe.key,
          error: error instanceof Error ? error.message : 'Unknown error',
        });
        return entry('down');
      } finally {
        clearTimeout(timer);
      }
    })
  );
  return Object.fromEntries(results);
}

/**
 * GET /v1/health/ready
 *
 * Readiness for CI and container probes (#422): 200 as soon as the process
 * serves requests, which is after its database migrations, because
 * startServer() runs them before listen(). Makes no outbound call, so it does
 * not flip when TriplyDB or Operaton is down; GET /v1/health reports those.
 */
router.get('/ready', (_req: Request, res: Response) => {
  res.set('API-Version', packageJson.version);
  res.json({ status: 'ready', version: packageJson.version, build: getBuildInfo() });
});

/**
 * Health check endpoint - Compliant with Dutch Government API Design Rules
 *
 * GET /v1/health
 *
 * Compliance notes:
 * - API-05: Uses noun "health" for resource name
 * - API-54: Singular resource (standalone, not in collection)
 * - API-57: Returns API-Version header with full semantic version
 * - API-04: English is acceptable for technical/monitoring endpoints
 *
 * Returns comprehensive health information including:
 * - Application metadata (name, version, environment)
 * - The running build (`build`): commit SHA and run number (#122)
 * - Service status (TriplyDB, Operaton). `services.triplydb.endpoints` names each
 *   probed TriplyDB endpoint with its own status; `services.triplydb.status` is
 *   down when any of them is. Either failure gives `status: 'degraded'`, but
 *   only Operaton down also gives HTTP 503 (see below).
 * - SHACL shape layers loaded (`shacl.complete`)
 * - The e2e-fixtures sync (`e2eFixtures`): whether ACC's engine holds every bundle
 * - System uptime and timestamp
 *
 * An incomplete SHACL shape set does not change `status` or the HTTP code: it
 * disables one feature, not the API, and a 503 would invite platform health
 * probes to act on it. The deploy workflows fail on `shacl.complete` instead.
 *
 * The same goes for TriplyDB: any probed endpoint down gives `status: 'degraded'`
 * with HTTP 200. It disables the views that read from it, not the API, and the
 * deploy gate waits for a 200. The deploy workflows read the endpoints and warn.
 * The rule for the HTTP code: 503 when Operaton is down (the engine is the API's
 * core) or the check itself failed (`unhealthy`); otherwise 200.
 *
 * `version` names the release and `build` names the artifact, so the two answer
 * different questions and `version` stays as it is (API-57). An untracked build
 * (local development, tests) is reported, never degraded. The deploy workflows
 * wait for `build.sha` to equal the commit they deployed.
 */
router.get('/', async (_req: Request, res: Response) => {
  const healthCheck = {
    // Application metadata (integrated from root endpoint)
    name: 'Linked Data Explorer Backend',
    version: packageJson.version,
    environment: config.nodeEnv,
    build: getBuildInfo(),

    // Health status
    status: 'healthy', // 'healthy' | 'degraded' | 'unhealthy'
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),

    // Service checks
    services: {
      triplydb: {
        status: 'unknown', // 'up' | 'down' | 'unknown'; down when any endpoint is down
        latency: 0, // of the default endpoint, or of DMN discovery when that is the same
        lastCheck: new Date().toISOString(),
        // Per probed endpoint; filled in below
        endpoints: {} as Record<string, TriplyEndpointHealth>,
      },
      operaton: {
        status: 'unknown',
        latency: 0,
        lastCheck: new Date().toISOString(),
      },
    },

    // SHACL shape layers; replaced below once the status is read
    shacl: { complete: false } as ShaclLayerStatus | { complete: false; error: string },

    // e2e-fixtures sync on ACC ('off' elsewhere); synchronous, never throws
    e2eFixtures: getFixtureSyncStatus(),

    // API documentation reference (API-51 compliant)
    documentation: '/v1/openapi.json',
  };

  // Set API-Version header (API-57 requirement)
  res.set('API-Version', packageJson.version);

  try {
    // TriplyDB and Operaton are checked together, so the slower one alone
    // bounds the answer (the deploy gate's curl gives up after ten seconds).
    const checkTriplyDb = async () => {
      const triplyEndpoints = await probeTriplyDb();
      const probed = Object.values(triplyEndpoints);
      const primary = triplyEndpoints.default ?? triplyEndpoints.dmnDiscovery;
      healthCheck.services.triplydb.endpoints = triplyEndpoints;
      healthCheck.services.triplydb.latency = primary?.latency ?? 0;
      if (probed.some((e) => e.status === 'down')) {
        healthCheck.services.triplydb.status = 'down';
        healthCheck.status = 'degraded';
      } else {
        healthCheck.services.triplydb.status = 'up';
      }
    };
    let operatonDown = false;
    const checkOperaton = async () => {
      const operatonStart = Date.now();
      try {
        // /version needs the engine login like everything outside the public
        // rules (#415 in ronl-business-api).
        const auth = operatonBasicAuth();
        await axios.get(`${config.operaton.baseUrl}/version`, {
          timeout: config.operaton.timeout || 5000,
          ...(auth && { auth }),
        });
        healthCheck.services.operaton.status = 'up';
        healthCheck.services.operaton.latency = Date.now() - operatonStart;
      } catch (error) {
        logger.warn('Operaton health check failed', {
          error: error instanceof Error ? error.message : 'Unknown error',
        });
        healthCheck.services.operaton.status = 'down';
        healthCheck.status = 'degraded';
        operatonDown = true;
      }
    };
    await Promise.all([checkTriplyDb(), checkOperaton()]);

    // SHACL shape layers: reported only, never degrades the status (see above)
    try {
      healthCheck.shacl = await shaclValidationService.getLayerStatus();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      logger.warn('SHACL shape status check failed', { error: message });
      healthCheck.shacl = { complete: false, error: message };
    }

    // Update last check timestamp
    healthCheck.services.triplydb.lastCheck = new Date().toISOString();
    healthCheck.services.operaton.lastCheck = new Date().toISOString();

    // 503 only when Operaton is down; a TriplyDB-only degradation stays 200
    const statusCode = operatonDown ? 503 : 200;

    // Set Content-Type explicitly (security best practice)
    res.set('Content-Type', 'application/json');

    res.status(statusCode).json(healthCheck);
  } catch (error) {
    logger.error('Health check failed', {
      error: error instanceof Error ? error.message : 'Unknown error',
    });

    // Set API-Version header even for error responses
    res.set('API-Version', packageJson.version);
    res.set('Content-Type', 'application/json');

    res.status(503).json({
      ...healthCheck,
      status: 'unhealthy',
      error: error instanceof Error ? error.message : 'Health check failed',
    });
  }
});

export default router;
