// packages/backend/src/routes/dmn.routes.ts
// UPDATED: Added optional endpoint parameter for dynamic TriplyDB endpoint selection

import { Router, Request, Response } from 'express';
import { sparqlService } from '../services/sparql.service';
import logger from '../utils/logger';
import { ApiResponse } from '../types/api.types';
import { getErrorMessage, getErrorDetails, isAxiosError } from '../utils/errors';
import { operatonService } from '../services/operaton.service';
import { dmnValidationService } from '../services/dmn-validation.service';
import { deployProcessBundle } from '../services/processBundleDeploy';
import { sendProblem } from '../utils/problem';
import { refuseOptionalEndpoint, refuseTarget, checkOperatonTarget } from '../utils/outboundUrl';
import { config } from '../utils/config';
import { asRecord, checkBoardOwner } from '../utils/validation';
import { optionalAuthor, requireAuthor } from '../middleware/auth.middleware';
import {
  clientAddress,
  extractDecisionKeys,
  findBlockingKey,
  MAX_TEST_DEPLOY_DECISIONS,
  takeRateSlot,
} from '../services/testDeploy.service';

const router = Router();

/**
 * GET /api/dmns
 * List all DMN models
 *
 * NEW: Optional query parameter 'endpoint' for dynamic TriplyDB endpoint selection
 * NEW: Optional query parameter 'refresh' to bypass cache and fetch fresh data
 * Example: GET /api/dmns?endpoint=https://api.open-regels.triply.cc/datasets/stevengort/Facts/services/facts/sparql
 * Example: GET /api/dmns?refresh=true
 *
 * If no endpoint is provided, uses default from config (TRIPLYDB_ENDPOINT)
 * Cache is maintained separately per endpoint (5 minute TTL per endpoint)
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    // NEW: Extract optional endpoint parameter
    const requestedEndpoint = req.query.endpoint as string | undefined;
    if (refuseOptionalEndpoint(res, req, req.query.endpoint, 'endpoint')) return;
    // NEW: Extract optional refresh parameter
    const refresh = req.query.refresh === 'true' || req.query.refresh === '1';

    if (requestedEndpoint) {
      logger.info('DMN list request with custom endpoint', {
        endpoint: requestedEndpoint,
        refresh,
      });
    } else if (refresh) {
      logger.info('DMN list request (refresh requested)');
    } else {
      logger.info('DMN list request (using default endpoint)');
    }

    // Pass endpoint and refresh to sparqlService
    const dmns = await sparqlService.getAllDmns(requestedEndpoint, refresh);

    // Enrich each DMN with a relative URL clients can use to download the
    // deployed DMN XML from Operaton. The handler lives at
    // `GET /v1/dmns/:identifier/xml` (also reachable via the legacy
    // `/api/dmns` alias). Relative URLs keep the response portable across
    // local / ACC / PROD without the backend needing to know its own host.
    const dmnsWithLinks = dmns.map((dmn) => ({
      ...dmn,
      xmlUrl: `/v1/dmns/${encodeURIComponent(dmn.identifier)}/xml`,
    }));

    res.json({
      success: true,
      data: {
        total: dmnsWithLinks.length,
        dmns: dmnsWithLinks,
        fromCache: !refresh, // Helpful for debugging
      },
      timestamp: new Date().toISOString(),
    } as ApiResponse);
  } catch (error: unknown) {
    const errorDetails = getErrorDetails(error);
    logger.error('DMN list error', errorDetails);

    sendProblem(res, req, { status: 500, code: 'QUERY_ERROR', detail: getErrorMessage(error) });
  }
});

/**
 * GET /api/dmns/semantic-equivalences
 * Find variables that share the same skos:exactMatch URI across DMNs
 */
router.get('/semantic-equivalences', async (req: Request, res: Response) => {
  try {
    const endpoint = req.query.endpoint as string | undefined;
    if (refuseOptionalEndpoint(res, req, req.query.endpoint, 'endpoint')) return;
    const equivalences = await sparqlService.findSemanticEquivalences(endpoint);

    res.json({
      success: true,
      data: equivalences,
      timestamp: new Date().toISOString(),
    } as ApiResponse);
  } catch (error: unknown) {
    const errorDetails = getErrorDetails(error);
    logger.error('Semantic equivalences error', errorDetails);
    sendProblem(res, req, { status: 500, code: 'QUERY_ERROR', detail: getErrorMessage(error) });
  }
});

/**
 * GET /api/dmns/enhanced-chain-links
 * Find chain links via exact identifier match AND semantic skos:exactMatch
 */
router.get('/enhanced-chain-links', async (req: Request, res: Response) => {
  try {
    const endpoint = req.query.endpoint as string | undefined;
    if (refuseOptionalEndpoint(res, req, req.query.endpoint, 'endpoint')) return;
    const links = await sparqlService.findEnhancedChainLinks(endpoint);

    // Standardize response format to match other endpoints
    res.json({
      success: true,
      data: links,
      timestamp: new Date().toISOString(),
    } as ApiResponse);
  } catch (error: unknown) {
    const errorDetails = getErrorDetails(error);
    logger.error('Enhanced chain links error', errorDetails);
    sendProblem(res, req, { status: 500, code: 'QUERY_ERROR', detail: getErrorMessage(error) });
  }
});

/**
 * GET /api/dmns/cycles
 * Detect circular dependencies in DMN chains
 */
router.get('/cycles', async (req: Request, res: Response) => {
  try {
    const endpoint = req.query.endpoint as string | undefined;
    if (refuseOptionalEndpoint(res, req, req.query.endpoint, 'endpoint')) return;
    const cycles = await sparqlService.detectChainCycles(endpoint);

    res.json({
      success: true,
      data: cycles,
      timestamp: new Date().toISOString(),
    } as ApiResponse);
  } catch (error: unknown) {
    const errorDetails = getErrorDetails(error);
    logger.error('Cycle detection error', errorDetails);
    sendProblem(res, req, { status: 500, code: 'QUERY_ERROR', detail: getErrorMessage(error) });
  }
});

/**
 * POST /api/dmns/drd/deploy
 * Assemble and deploy a DRD from an ordered chain of DMN identifiers.
 * Body: { dmnIds: string[], deploymentName: string }
 */
router.post('/drd/deploy', requireAuthor, async (req: Request, res: Response) => {
  try {
    const { dmnIds, deploymentName } = req.body as {
      dmnIds: string[];
      deploymentName: string;
    };

    if (!Array.isArray(dmnIds) || dmnIds.length < 2) {
      sendProblem(res, req, {
        status: 400,
        code: 'INVALID_INPUT',
        detail: 'dmnIds must be an array with at least 2 entries',
      });
      return;
    }

    if (!deploymentName?.trim()) {
      sendProblem(res, req, {
        status: 400,
        code: 'INVALID_INPUT',
        detail: 'deploymentName is required',
      });
      return;
    }

    // The last DMN in the ordered array is the entry point (the top-level decision that
    // Operaton evaluates when the DRD is called). Operaton uses the entry-point decision's
    // key as the deployment resource key, which is why the filename is derived from it.
    const entryPointId = dmnIds[dmnIds.length - 1];
    const filename = `${entryPointId}.dmn`;

    const drdXml = await operatonService.assembleDrd(dmnIds, deploymentName);
    const result = await operatonService.deployDrd(drdXml, deploymentName, filename);

    res.json({
      success: true,
      data: {
        deploymentId: result.deploymentId,
        entryPointId,
        filename,
        dmnCount: dmnIds.length,
      },
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    logger.error('DRD deploy error', getErrorDetails(error));
    sendProblem(res, req, {
      status: 500,
      code: 'DRD_DEPLOY_FAILED',
      detail: getErrorMessage(error),
    });
  }
});

/**
 * POST /api/dmns/process/deploy
 * Deploy a BPMN process and its linked Camunda Form files in one multipart
 * request to Operaton.
 *
 * Body: {
 *   bpmnXml: string,
 *   deploymentName: string,
 *   forms: { id: string, schema: Record<string, unknown> }[]
 * }
 */
router.post('/process/deploy', requireAuthor, async (req: Request, res: Response) => {
  try {
    const {
      bpmnXml,
      deploymentName,
      forms = [],
      subProcesses = [],
      documents = [],
      operatonUrl,
      boardOwner,
      organization,
    } = req.body as {
      bpmnXml: string;
      deploymentName: string;
      forms: { id: string; schema: Record<string, unknown> }[];
      subProcesses: { filename: string; xml: string }[];
      documents: { id: string; template: Record<string, unknown> }[];
      operatonUrl?: string;
      /** @deprecated ignored (#142) */
      operatonUsername?: string;
      /** @deprecated ignored (#142) */
      operatonPassword?: string;
      /** Owning board for the deployed process; auto-derived from candidate groups when omitted. */
      boardOwner?: string;
      /** Tenant tag, mandatory — becomes Operaton's native tenant-id. */
      organization?: string;
    };

    if (!bpmnXml?.trim()) {
      sendProblem(res, req, {
        status: 400,
        code: 'INVALID_INPUT',
        detail: 'bpmnXml is required',
      });
      return;
    }

    if (!deploymentName?.trim()) {
      sendProblem(res, req, {
        status: 400,
        code: 'INVALID_INPUT',
        detail: 'deploymentName is required',
      });
      return;
    }

    if (!organization?.trim()) {
      sendProblem(res, req, {
        status: 400,
        code: 'INVALID_INPUT',
        detail: 'organization is required',
      });
      return;
    }

    const boardOwnerErrors: string[] = [];
    checkBoardOwner(boardOwnerErrors, asRecord(req.body));
    if (boardOwnerErrors.length > 0) {
      sendProblem(res, req, {
        status: 400,
        code: 'INVALID_INPUT',
        detail: boardOwnerErrors.join('; '),
      });
      return;
    }

    // The deploy target is the configured Operaton, never the caller's (#142).
    // A matching operatonUrl is still accepted so an older frontend keeps working.
    if (
      operatonUrl !== undefined &&
      refuseTarget(res, req, checkOperatonTarget(operatonUrl, 'operatonUrl'))
    ) {
      return;
    }

    const result = await deployProcessBundle({
      bpmnXml,
      deploymentName,
      forms,
      subProcesses,
      documents,
      boardOwner,
      organization,
    });

    res.json({
      success: true,
      data: result,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    logger.error('Process deploy error', getErrorDetails(error));
    sendProblem(res, req, {
      status: 500,
      code: 'PROCESS_DEPLOY_FAILED',
      detail: getErrorMessage(error),
    });
  }
});

/**
 * GET /v1/dmns/deploy/options (#163)
 * Whether this tier allows anonymous test deploys to TestOnly, so the LDE
 * frontend and ttl-editor can offer "Test deploy" without a build-time setting.
 * Open, takes no input. Declared before `GET /:identifier` below.
 */
router.get('/deploy/options', (req: Request, res: Response) => {
  const { enabled, tenantId, ttlHours } = config.testDeploy;
  res.json({
    success: true,
    data: { testDeploy: { enabled, tenantId, ttlHours } },
    timestamp: new Date().toISOString(),
  });
});

/**
 * GET /v1/dmns/process/deploy-target
 * The Operaton instance `POST /dmns/process/deploy` actually deploys to
 * (#165) -- read-only, so the deploy modal can show the backend's real
 * target instead of the frontend's own build-time setting, which can drift
 * from it. Takes no input.
 *
 * Declared before `GET /:identifier` below (as every other literal route in
 * this file is) so `process` is never captured as an `:identifier` value.
 */
router.get('/process/deploy-target', (req: Request, res: Response) => {
  const operatonUrl = config.operaton.baseUrl;

  if (!operatonUrl) {
    sendProblem(res, req, {
      status: 503,
      code: 'OPERATON_NOT_CONFIGURED',
      detail: 'No Operaton is configured (OPERATON_BASE_URL is empty).',
    });
    return;
  }

  res.json({
    success: true,
    data: { operatonUrl },
    timestamp: new Date().toISOString(),
  } as ApiResponse);
});

/**
 * POST /v1/dmns/deploy
 * Deploy raw, ad-hoc DMN XML content directly to Operaton.
 *
 * Unlike `/drd/deploy`, this takes the DMN content as-is rather than
 * assembling it from pre-registered LDE norm identifiers -- built for the
 * CPSV Editor's own DMN tab, which has an uploaded/generated DMN file with
 * no registry entry of its own. Routing the deploy through this backend
 * instead of calling Operaton directly from the browser sidesteps CORS:
 * `operatonService.deployDrd`'s multipart POST is server-to-server, which
 * browsers' CORS preflight checks never apply to.
 *
 * Body: { xml: string, deploymentName: string, filename?: string }
 */
router.post('/deploy', optionalAuthor, async (req: Request, res: Response) => {
  try {
    const { xml, deploymentName, filename } = req.body as {
      xml: string;
      deploymentName: string;
      filename?: string;
    };

    if (!xml?.trim()) {
      sendProblem(res, req, { status: 400, code: 'INVALID_INPUT', detail: 'xml is required' });
      return;
    }

    if (!deploymentName?.trim()) {
      sendProblem(res, req, {
        status: 400,
        code: 'INVALID_INPUT',
        detail: 'deploymentName is required',
      });
      return;
    }

    const resourceName = filename?.trim() || `${deploymentName}.dmn`;

    // Signed in with lde-author: deploy untenanted, as before #163.
    if (res.locals.user) {
      const result = await operatonService.deployDrd(xml, deploymentName, resourceName);
      res.json({
        success: true,
        data: { deploymentId: result.deploymentId },
        timestamp: new Date().toISOString(),
      });
      return;
    }

    // Signed out: an anonymous test deploy to TestOnly, where the tier allows it.
    if (!config.testDeploy.enabled) {
      sendProblem(res, req, {
        status: 401,
        code: 'UNAUTHENTICATED',
        detail: 'Sign in to deploy: a Bearer token from realm ronl is required.',
      });
      return;
    }
    const keys = extractDecisionKeys(xml);
    if (keys.length === 0) {
      sendProblem(res, req, {
        status: 400,
        code: 'INVALID_INPUT',
        detail: 'No decision found in the DMN model.',
      });
      return;
    }
    // One engine call per key follows, before a rate slot is taken (#358).
    if (keys.length > MAX_TEST_DEPLOY_DECISIONS) {
      sendProblem(res, req, {
        status: 400,
        code: 'INVALID_INPUT',
        detail: `A test deploy holds at most ${MAX_TEST_DEPLOY_DECISIONS} decisions; this model has ${keys.length}. Sign in to deploy it.`,
      });
      return;
    }
    const blocking = await findBlockingKey(keys);
    if (blocking) {
      sendProblem(res, req, {
        status: 409,
        code: 'TEST_DEPLOY_KEY_EXISTS',
        detail: `Decision key "${blocking}" already exists in the engine. Sign in to deploy it, or rename the decision to test it.`,
      });
      return;
    }
    // The slot is taken only once the request would deploy (#332 M-3): a DMN
    // refused for having no decision, or for a key that exists, spends none.
    // The key lookup above is an anonymous engine read, as the open evaluate
    // route already is, so counting it would protect nothing new.
    if (!takeRateSlot(clientAddress(req))) {
      sendProblem(res, req, {
        status: 429,
        code: 'TEST_DEPLOY_RATE_LIMITED',
        detail: `At most ${config.testDeploy.maxPerHour} test deploys per hour from one address.`,
      });
      return;
    }
    const { tenantId, ttlHours } = config.testDeploy;
    // Operaton picks the parser by the resource's extension. An anonymous caller
    // may only ever deploy a decision model: a `.bpmn` resource would be parsed
    // as a process, and a process can run code on the engine. So the name is
    // reduced to its stem and always ends in `.dmn`.
    const stem = resourceName.split(/[\\/]/).pop()?.split('.')[0] || 'test-deploy';
    const result = await operatonService.deployDrd(xml, deploymentName, `${stem}.dmn`, tenantId);
    res.json({
      success: true,
      data: {
        deploymentId: result.deploymentId,
        tenantId,
        expiresAt: new Date(Date.now() + ttlHours * 3600_000).toISOString(),
      },
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    logger.error('DMN deploy error', getErrorDetails(error));
    sendProblem(res, req, {
      status: 500,
      code: 'DMN_DEPLOY_FAILED',
      detail: getErrorMessage(error),
    });
  }
});

/**
 * POST /v1/dmns/evaluate/:decisionKey
 * Evaluate a decision against variables already in Operaton's native wire
 * format ({value, type, valueInfo}), passed straight through -- no
 * plain-JS-value type inference (that's evaluateDecision(), used elsewhere
 * for a different caller contract).
 *
 * Routed through this backend instead of calling Operaton directly from the
 * browser for the same CORS reason `/deploy` above is -- see the CPSV
 * Editor's DMNTab.jsx (handleEvaluateDMN and friends).
 *
 * Unlike every other route in this file, the response is Operaton's raw
 * evaluate response forwarded byte-for-byte (success or failure), not the
 * `{success, data, error}` envelope -- the DMN tab reads Operaton's raw JSON
 * directly (e.g. checking a failed response's body for `"type":
 * "RestException"`), exactly as it did calling Operaton directly before
 * being proxied through here, so no frontend response-parsing changes were
 * needed beyond the URL.
 *
 * Body: { variables: Record<string, {value, type, valueInfo?}> }
 */
router.post('/evaluate/:decisionKey', async (req: Request, res: Response) => {
  const { decisionKey } = req.params;
  // #163: ?tenantId=TestOnly evaluates an anonymous test deploy. No other
  // tenant is reachable through this open route.
  const tenantId = typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined;
  if (tenantId !== undefined && tenantId !== config.testDeploy.tenantId) {
    sendProblem(res, req, {
      status: 400,
      code: 'INVALID_PARAM',
      detail: `tenantId may only be ${config.testDeploy.tenantId}`,
    });
    return;
  }
  try {
    const variables = req.body?.variables ?? {};
    const result = tenantId
      ? await operatonService.evaluateRaw(decisionKey, variables, tenantId)
      : await operatonService.evaluateRaw(decisionKey, variables);
    res.json(result);
  } catch (error: unknown) {
    if (isAxiosError(error) && error.response) {
      res.status(error.response.status ?? 500).json(error.response.data);
      return;
    }
    logger.error('DMN evaluate error', getErrorDetails(error));
    res.status(500).json({ type: 'ProxyError', message: getErrorMessage(error) });
  }
});

/**
 * GET /v1/dmns/:identifier/xml
 * Fetch the deployed DMN XML content from Operaton.
 *
 * Served under the canonical `/v1/dmns` mount via the registry, and at the
 * legacy `/api/dmns` alias, which adds the `Deprecation` and successor `Link`
 * headers (see routes/index.ts). Uses the `:identifier` parameter name to match
 * the convention of the surrounding routes. The `identifier` value is passed verbatim as the Operaton decision
 * definition key — for RONL DMNs deployed via this platform these are
 * equivalent by convention.
 *
 * The response is `application/xml` with `Content-Disposition: attachment`
 * so browsers save the file as `<identifier>.dmn`. Declared before the
 * `GET /:identifier` route below to match the "more specific first" pattern
 * used elsewhere in this file, though strictly speaking the segment counts
 * differ so Express would not confuse them either way.
 */
router.get('/:identifier/xml', async (req: Request, res: Response) => {
  const { identifier } = req.params;

  logger.info('DMN XML download request', { identifier });

  try {
    const dmnXml = await operatonService.fetchDmnXml(identifier);

    if (!dmnXml) {
      sendProblem(res, req, {
        status: 404,
        code: 'DMN_NOT_FOUND',
        detail: `DMN definition not found in Operaton: ${identifier}`,
      });
      return;
    }

    res.setHeader('Content-Type', 'application/xml');
    res.setHeader('Content-Disposition', `attachment; filename="${identifier}.dmn"`);
    res.send(dmnXml);
  } catch (error: unknown) {
    const errorDetails = getErrorDetails(error);
    logger.error('DMN XML download error', errorDetails);
    sendProblem(res, req, {
      status: 500,
      code: 'DMN_FETCH_FAILED',
      detail: getErrorMessage(error),
    });
  }
});

/**
 * GET /api/dmns/:identifier
 * Get a specific DMN by identifier
 *
 * NEW: Optional query parameter 'endpoint' for dynamic TriplyDB endpoint selection
 */
router.get('/:identifier', async (req: Request, res: Response) => {
  try {
    const { identifier } = req.params;
    const requestedEndpoint = req.query.endpoint as string | undefined;
    if (refuseOptionalEndpoint(res, req, req.query.endpoint, 'endpoint')) return;

    logger.info('DMN details request', {
      identifier,
      ...(requestedEndpoint && { endpoint: requestedEndpoint }),
    });

    const dmn = await sparqlService.getDmnByIdentifier(identifier, requestedEndpoint);

    if (!dmn) {
      sendProblem(res, req, {
        status: 404,
        code: 'NOT_FOUND',
        detail: `DMN not found: ${identifier}`,
      });
      return;
    }

    // Enrich with the XML download link (same convention as the list endpoint).
    const dmnWithLink = {
      ...dmn,
      xmlUrl: `/v1/dmns/${encodeURIComponent(identifier)}/xml`,
    };

    res.json({
      success: true,
      data: dmnWithLink,
      timestamp: new Date().toISOString(),
    } as ApiResponse);
  } catch (error: unknown) {
    const errorDetails = getErrorDetails(error);
    logger.error('DMN details error', errorDetails);

    sendProblem(res, req, { status: 500, code: 'QUERY_ERROR', detail: getErrorMessage(error) });
  }
});

/**
 * POST /v1/dmns/validate
 * Validate a DMN file against the RONL DMN+ syntactic layers.
 *
 * Request body (JSON):
 *   { "content": "<DMN XML as a string>" }
 *
 * Response (JSON):
 *   {
 *     "success": true,
 *     "data": {
 *       "valid": boolean,
 *       "parseError": string | null,
 *       "layers": {
 *         "base":        { "label": "Base DMN",         "issues": Issue[] },
 *         "business":    { "label": "Business Rules",   "issues": Issue[] },
 *         "execution":   { "label": "Execution Rules",  "issues": Issue[] },
 *         "interaction": { "label": "Interaction Rules","issues": Issue[] },
 *         "content":     { "label": "Content",          "issues": Issue[] }
 *       },
 *       "summary": { "errors": number, "warnings": number, "infos": number }
 *     },
 *     "timestamp": string
 *   }
 *
 * Issue shape:
 *   {
 *     "severity": "error" | "warning" | "info",
 *     "code":     string,    // e.g. "BASE-XSD", "BIZ-006", "EXEC-004"
 *     "message":  string,
 *     "location": string?,   // element description, e.g. "<decision id="d1">"
 *     "line":     number?,   // only for BASE-XSD errors from libxmljs2
 *     "column":   number?
 *   }
 *
 * This endpoint is unauthenticated. It performs no TriplyDB or Operaton calls.
 * The 10 MB body limit is enforced by express.json() in index.ts.
 */
router.post('/validate', async (req: Request, res: Response) => {
  try {
    const { content } = req.body as { content?: string };

    if (!content || typeof content !== 'string') {
      sendProblem(res, req, {
        status: 400,
        code: 'INVALID_REQUEST',
        detail: 'Request body must contain a "content" field with the DMN XML as a string.',
      });
      return;
    }

    logger.info('[DMN Validate] Validation requested', { contentLength: content.length });

    const result = await dmnValidationService.validateDmnContent(content);

    logger.info('[DMN Validate] Complete', {
      valid: result.valid,
      errors: result.summary.errors,
      warnings: result.summary.warnings,
    });

    res.json({
      success: true,
      data: result,
      timestamp: new Date().toISOString(),
    } as ApiResponse);
  } catch (error: unknown) {
    logger.error('[DMN Validate] Unexpected error', getErrorDetails(error));
    sendProblem(res, req, {
      status: 500,
      code: 'VALIDATION_ERROR',
      detail: getErrorMessage(error),
    });
  }
});

export default router;
