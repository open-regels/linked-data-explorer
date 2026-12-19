// packages/backend/src/services/triplydb.service.ts
// Service for proxying TriplyDB API calls to avoid CORS issues
// Uses the guarded outbound HTTP client (#142), since every call here goes to
// a host (and dataset/account) the caller chose, not one this service picks.
// FIXED: Uses correct sync API from TriplyDB documentation

import { logger } from '../utils/logger';
import { config } from '../utils/config';
import { createOutboundClient } from '../utils/outboundHttp';
import { checkTriplyDbBaseUrl } from '../utils/outboundUrl';
import { TRIPLYDB_DATASETS, sparqlEndpoint } from '../utils/triplydbDatasets';

export interface TriplyDBConfig {
  baseUrl: string;
  account: string;
  dataset: string;
  apiToken: string;
}

interface Graph {
  name: string;
  graphName?: string;
}

interface SparqlBinding {
  value: string;
  type?: string;
  datatype?: string;
  'xml:lang'?: string;
}

interface SparqlQueryResult {
  results?: {
    bindings?: Record<string, SparqlBinding>[];
  };
}

// Every call here goes to a host the caller chose, so all of them use the
// guarded client (#142). Status handling stays with the callers below.
const client = createOutboundClient({ timeout: config.triplydb.timeout });

async function send(
  url: string,
  init: {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    headers: Record<string, string>;
    body?: string | FormData;
  }
): Promise<{ ok: boolean; status: number; statusText: string; text: string; link: string }> {
  const response = await client.request<string>({
    url,
    method: init.method,
    headers: init.headers,
    data: init.body,
    responseType: 'text',
    transformResponse: [(data) => data],
    validateStatus: () => true,
  });
  return {
    ok: response.status >= 200 && response.status < 300,
    status: response.status,
    statusText: response.statusText,
    text: typeof response.data === 'string' ? response.data : '',
    // Where the next page of a long list is.
    link: String(response.headers?.link ?? ''),
  };
}

/** Longest piece of a plain-text error body that reaches a message. */
const REASON_MAX = 200;

/**
 * TriplyDB's reason for a failed write, short enough for the editor's message
 * (#336). The whole body used to go into the error, and on a gateway error
 * that is an HTML page. A JSON body gives its `message`; an HTML page gives
 * only the status text; any other text is cut at REASON_MAX characters.
 */
function failureReason(response: { statusText: string; text: string }): string {
  const text = response.text.trim();
  try {
    const body = JSON.parse(text) as { message?: unknown };
    if (typeof body?.message === 'string' && body.message) return body.message;
  } catch {
    // Not JSON: fall through.
  }
  if (text.startsWith('<')) return response.statusText || 'unreadable answer';
  return text.length > REASON_MAX ? `${text.slice(0, REASON_MAX)}…` : text;
}

/**
 * Execute a SPARQL query against any TriplyDB endpoint
 * Used by the /v1/triplydb/query endpoint to enable dynamic endpoint selection
 */
export async function executeQuery(endpoint: string, query: string): Promise<SparqlQueryResult> {
  logger.info('[TriplyDB Service] Executing SPARQL query', {
    endpoint: endpoint,
    queryLength: query.length,
  });

  try {
    const response = await send(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/sparql-query',
        Accept: 'application/sparql-results+json',
      },
      body: query,
    });

    if (!response.ok) {
      const errorText = response.text;
      logger.error('[TriplyDB Service] Query execution failed', {
        status: response.status,
        statusText: response.statusText,
        error: errorText,
      });
      throw new Error(`Query failed: ${response.status} ${errorText}`);
    }

    const data = JSON.parse(response.text) as SparqlQueryResult;

    logger.info('[TriplyDB Service] Query executed successfully', {
      resultCount: data.results?.bindings?.length || 0,
    });

    return data;
  } catch (error) {
    logger.error('[TriplyDB Service] Error executing query', {
      error: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined,
    });
    throw new Error(`Failed to execute query: ${(error as Error).message}`);
  }
}

/**
 * Execute a SPARQL CONSTRUCT/DESCRIBE query against any SPARQL endpoint and return
 * the resulting graph serialised as Turtle.
 *
 * Sibling to executeQuery(): that helper negotiates SPARQL-results JSON for
 * SELECT/ASK; this one negotiates `text/turtle` for graph-returning queries so the
 * caller can parse the closure with an RDF parser (n3). Used by the SHACL
 * validator's merge-simulated mode to union already-published triples with an
 * uploaded file before validation. Standard SPARQL 1.1 only — no TriplyDB-specific
 * extensions — so it keeps working against any compliant endpoint.
 */
export async function constructGraph(endpoint: string, query: string): Promise<string> {
  logger.info('[TriplyDB Service] Executing SPARQL CONSTRUCT', {
    endpoint: endpoint,
    queryLength: query.length,
  });

  try {
    const response = await send(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/sparql-query',
        Accept: 'text/turtle',
      },
      body: query,
    });

    if (!response.ok) {
      const errorText = response.text;
      logger.error('[TriplyDB Service] CONSTRUCT execution failed', {
        status: response.status,
        statusText: response.statusText,
        error: errorText,
      });
      throw new Error(`CONSTRUCT failed: ${response.status} ${errorText}`);
    }

    const turtle = response.text;

    logger.info('[TriplyDB Service] CONSTRUCT executed successfully', {
      bytes: turtle.length,
    });

    return turtle;
  } catch (error) {
    logger.error('[TriplyDB Service] Error executing CONSTRUCT', {
      error: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined,
    });
    throw new Error(`Failed to execute CONSTRUCT: ${(error as Error).message}`);
  }
}

/**
 * The non-secret part of where the editors publish to (ttl-editor#234), or
 * null when publishing is not configured: no account, no token, or a base URL
 * outside TRIPLYDB_ALLOWED_HOSTS. The token is never part of the answer.
 */
export function publishTarget(): { baseUrl: string; account: string } | null {
  const { baseUrl, account } = config.triplydb;
  const { apiToken } = config.triplydb.publish;
  if (!account || !apiToken) return null;
  if (!checkTriplyDbBaseUrl(baseUrl, 'TRIPLYDB_BASE_URL').ok) return null;
  return { baseUrl, account };
}

/**
 * Why publishing is off although it was meant to be on, or null. With account
 * and token set but the base URL refused (a host outside
 * TRIPLYDB_ALLOWED_HOSTS, or plain http), every publish answers 503; the
 * server logs this reason at startup so the cause is not silent (#336). With
 * no account or token, publishing is simply not set up, which is no problem.
 */
export function publishConfigProblem(): string | null {
  const { baseUrl, account } = config.triplydb;
  const { apiToken } = config.triplydb.publish;
  if (!account || !apiToken) return null;
  const check = checkTriplyDbBaseUrl(baseUrl, 'TRIPLYDB_BASE_URL');
  return check.ok ? null : check.reason;
}

export { TRIPLYDB_DATASETS, sparqlEndpoint };

/** Where the explorers and editors read from (LDE #335): no token involved. */
export interface ReadTarget {
  baseUrl: string;
  account: string;
  endpoints: { dmnDiscovery: string; ronl: string; facts: string };
}

/**
 * The TriplyDB this backend reads from, with the SPARQL endpoint of each fixed
 * dataset, or null when it is not configured: no account, or a base URL
 * outside TRIPLYDB_ALLOWED_HOSTS (the check publishing uses). Unlike
 * publishing, reads need no token.
 */
export function readTarget(): ReadTarget | null {
  const { baseUrl, account } = config.triplydb;
  if (!account) return null;
  if (!checkTriplyDbBaseUrl(baseUrl, 'TRIPLYDB_BASE_URL').ok) return null;
  const endpoint = (dataset: string) => sparqlEndpoint(baseUrl, account, dataset);
  return {
    baseUrl: baseUrl.replace(/\/+$/, ''),
    account,
    endpoints: {
      dmnDiscovery: endpoint(TRIPLYDB_DATASETS.dmnDiscovery),
      ronl: endpoint(TRIPLYDB_DATASETS.ronl),
      facts: endpoint(TRIPLYDB_DATASETS.facts),
    },
  };
}

/**
 * Why reads are off although an account is set, or null: the base URL is
 * refused (a host outside TRIPLYDB_ALLOWED_HOSTS, or plain http), so
 * `GET /v1/triplydb/read-target` answers 503. Logged at start-up. With no
 * account, reads are simply not set up, which is no problem.
 */
export function readConfigProblem(): string | null {
  const { baseUrl, account } = config.triplydb;
  if (!account) return null;
  const check = checkTriplyDbBaseUrl(baseUrl, 'TRIPLYDB_BASE_URL');
  return check.ok ? null : check.reason;
}

/**
 * The full TriplyDB config for a publish: the server's base URL, account and
 * token, plus the dataset the author chose (ttl-editor#234).
 */
export function serverConfig(dataset: string): TriplyDBConfig {
  const target = publishTarget();
  if (!target) throw new Error('Publishing is not configured on this backend');
  return { ...target, dataset, apiToken: config.triplydb.publish.apiToken };
}

/** How long an import may take before the publication is reported as unfinished. */
const IMPORT_TIMEOUT_MS = 60_000;
const IMPORT_POLL_MS = 1_000;
/** A TriplyDB id. An empty one would turn "delete this graph" into "delete all graphs". */
const TRIPLYDB_ID = /^[0-9a-f]{24}$/;
const MAX_GRAPH_PAGES = 50;

interface GraphRecord {
  id: string;
  graphName: string;
}

const datasetUrl = (dbConfig: TriplyDBConfig) =>
  `${dbConfig.baseUrl}/datasets/${dbConfig.account}/${dbConfig.dataset}`;

const authorization = (dbConfig: TriplyDBConfig) => ({
  Authorization: `Bearer ${dbConfig.apiToken}`,
});

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'unknown error');

/** Every graph of the dataset with its id, following TriplyDB's pages. */
async function graphRecords(dbConfig: TriplyDBConfig): Promise<GraphRecord[]> {
  const first = `${datasetUrl(dbConfig)}/graphs`;
  const records: GraphRecord[] = [];
  let url: string | undefined = first;
  for (let page = 0; url; page += 1) {
    // The token goes along, so a next page must be this same list.
    if (page === MAX_GRAPH_PAGES || (url !== first && !url.startsWith(`${first}?`))) {
      throw new Error('the list of graphs could not be read to the end');
    }
    const response = await send(url, {
      method: 'GET',
      headers: { ...authorization(dbConfig), Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`listing the graphs failed: ${response.status} ${failureReason(response)}`);
    }
    records.push(...(JSON.parse(response.text) as GraphRecord[]));
    url = /<([^>]+)>\s*;[^,]*rel="?next"?/.exec(response.link)?.[1];
  }
  return records;
}

const graphUrl = (dbConfig: TriplyDBConfig, { id }: GraphRecord) => {
  if (!TRIPLYDB_ID.test(id)) throw new Error('TriplyDB gave a graph without a valid id');
  return `${datasetUrl(dbConfig)}/graphs/${id}`;
};

async function deleteGraph(dbConfig: TriplyDBConfig, graph: GraphRecord): Promise<void> {
  const response = await send(graphUrl(dbConfig, graph), {
    method: 'DELETE',
    headers: authorization(dbConfig),
  });
  if (!response.ok) throw new Error(`${response.status} ${failureReason(response)}`);
}

async function renameGraph(
  dbConfig: TriplyDBConfig,
  graph: GraphRecord,
  graphName: string
): Promise<void> {
  const response = await send(graphUrl(dbConfig, graph), {
    method: 'PATCH',
    headers: { ...authorization(dbConfig), 'Content-Type': 'application/json' },
    body: JSON.stringify({ graphName }),
  });
  if (!response.ok) throw new Error(`${response.status} ${failureReason(response)}`);
}

/** Waits until the import is finished, and gives the name of the one graph it made. */
async function importedGraph(
  dbConfig: TriplyDBConfig,
  uploaded: string,
  graph: string
): Promise<string> {
  let jobId: unknown;
  try {
    jobId = (JSON.parse(uploaded) as { jobId?: unknown }).jobId;
  } catch {
    // Not JSON: no job to follow.
  }
  if (typeof jobId !== 'string' || !TRIPLYDB_ID.test(jobId)) {
    throw new Error('TriplyDB did not say how the upload went. Check the graphs in TriplyDB.');
  }

  const deadline = Date.now() + IMPORT_TIMEOUT_MS;
  for (;;) {
    const response = await send(`${datasetUrl(dbConfig)}/jobs/${jobId}`, {
      method: 'GET',
      headers: authorization(dbConfig),
    });
    if (!response.ok) {
      throw new Error(
        `TriplyDB did not say how the upload went: ${response.status} ${failureReason(response)}. Check the graphs in TriplyDB.`
      );
    }
    const job = JSON.parse(response.text) as {
      status?: string;
      error?: { message?: string };
      graphNames?: string[];
    };
    if (job.status === 'error' || job.status === 'canceled') {
      throw new Error(`TriplyDB upload failed: ${job.error?.message ?? job.status}`);
    }
    if (job.status === 'finished') {
      const names = job.graphNames ?? [];
      const [name] = names;
      // The name asked for, or the same with the number TriplyDB adds when it is taken.
      const ours =
        name === graph ||
        (name?.startsWith(`${graph}-`) && /^\d+$/.test(name.slice(graph.length + 1)));
      if (names.length !== 1 || !ours) {
        throw new Error('TriplyDB put the upload in another graph. Check the graphs in TriplyDB.');
      }
      return name;
    }
    if (Date.now() >= deadline) {
      throw new Error(
        'TriplyDB is still processing the upload. Check the graphs in TriplyDB before publishing again.'
      );
    }
    await new Promise((resolve) => setTimeout(resolve, IMPORT_POLL_MS));
  }
}

/**
 * Gives the new graph the name of the old one, which goes. Until the old graph
 * is deleted every failure leaves it in place and takes the new one away.
 */
async function replaceGraph(
  dbConfig: TriplyDBConfig,
  imported: string,
  graph: string
): Promise<void> {
  const twoGraphs = `The dataset now also holds the graph ${imported}; delete it in TriplyDB.`;
  let records: GraphRecord[];
  try {
    records = await graphRecords(dbConfig);
  } catch (error) {
    throw new Error(`The earlier publication was not replaced: ${messageOf(error)}. ${twoGraphs}`);
  }
  const old = records.find((record) => record.graphName === graph);
  const fresh = records.find((record) => record.graphName === imported);
  if (!old || !fresh) {
    throw new Error(`The earlier publication was not found, so not replaced. ${twoGraphs}`);
  }

  try {
    await deleteGraph(dbConfig, old);
  } catch (error) {
    // A gateway error can hide a delete that did happen. Taking the new graph
    // away as well would then leave nothing, so look first.
    let left: GraphRecord[];
    try {
      left = await graphRecords(dbConfig);
    } catch {
      throw new Error(
        `It is unknown whether the earlier publication was deleted: ${messageOf(error)}. Check the graphs ${graph} and ${imported} in TriplyDB.`
      );
    }
    if (left.some((record) => record.id === old.id)) {
      try {
        await deleteGraph(dbConfig, fresh);
      } catch {
        throw new Error(
          `The earlier publication could not be deleted: ${messageOf(error)}. ${twoGraphs}`
        );
      }
      throw new Error(
        `The earlier publication could not be deleted, so nothing was published: ${messageOf(error)}`
      );
    }
  }

  try {
    await renameGraph(dbConfig, fresh, graph).catch(() => renameGraph(dbConfig, fresh, graph));
  } catch (error) {
    throw new Error(
      `The new publication is in TriplyDB as ${imported}: ${messageOf(error)}. Rename that graph to ${graph}, then publish again.`
    );
  }
}

/** The last publication per graph: two at the same moment would see each other's graphs. */
const lastPublication = new Map<string, Promise<void>>();

/**
 * Upload a TTL file as the one graph with this name, replacing the earlier one.
 * The filename gets `.ttl` when it lacks it.
 *
 * TriplyDB cannot replace one graph: an upload under a name that is taken gets
 * `-1`, `-2` and so on, and its overwrite option empties the whole dataset. So
 * the upload comes first, and only when it is finished the old graph goes and
 * the new one gets its name (#480).
 */
export async function uploadTtl(
  dbConfig: TriplyDBConfig,
  ttl: string,
  filename: string,
  graph: string
): Promise<void> {
  const key = `${datasetUrl(dbConfig)} ${graph}`;
  const before = lastPublication.get(key) ?? Promise.resolve();
  const publication = before
    .catch(() => undefined)
    .then(() => uploadAndReplace(dbConfig, ttl, filename, graph));
  lastPublication.set(key, publication);
  try {
    await publication;
  } finally {
    if (lastPublication.get(key) === publication) lastPublication.delete(key);
  }
}

async function uploadAndReplace(
  dbConfig: TriplyDBConfig,
  ttl: string,
  filename: string,
  graph: string
): Promise<void> {
  const name = filename.endsWith('.ttl') ? filename : `${filename}.ttl`;
  const url = `${datasetUrl(dbConfig)}/jobs?defaultGraphName=${encodeURIComponent(graph)}`;
  const form = new FormData();
  form.append('file', new File([ttl], name, { type: 'text/turtle;charset=utf-8' }));
  form.append('defaultGraphName', graph);

  const response = await send(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${dbConfig.apiToken}` },
    body: form,
  });
  if (!response.ok) {
    throw new Error(`TriplyDB upload failed: ${response.status} ${failureReason(response)}`);
  }

  const imported = await importedGraph(dbConfig, response.text, graph);
  if (imported !== graph) await replaceGraph(dbConfig, imported, graph);
}

/** Upload an image, given as a data URL, as an asset of the dataset. */
export async function uploadAsset(
  dbConfig: TriplyDBConfig,
  fileName: string,
  dataUrl: string
): Promise<void> {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl);
  if (!match) throw new Error('Invalid image data URL');
  const [, mimeType, base64] = match;
  const form = new FormData();
  form.append('file', new File([Buffer.from(base64, 'base64')], fileName, { type: mimeType }));

  const response = await send(
    `${dbConfig.baseUrl}/datasets/${dbConfig.account}/${dbConfig.dataset}/assets`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${dbConfig.apiToken}` },
      body: form,
    }
  );
  if (!response.ok) {
    throw new Error(`TriplyDB asset upload failed: ${response.status} ${failureReason(response)}`);
  }
}

/**
 * List all graphs in a TriplyDB dataset
 */
export async function listGraphs(dbConfig: TriplyDBConfig): Promise<string[]> {
  const graphsUrl = `${dbConfig.baseUrl}/datasets/${dbConfig.account}/${dbConfig.dataset}/graphs`;

  logger.info('[TriplyDB Service] Fetching graphs', {
    url: graphsUrl,
    account: dbConfig.account,
    dataset: dbConfig.dataset,
  });

  try {
    const response = await send(graphsUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${dbConfig.apiToken}`,
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      const errorText = response.text;
      logger.error('[TriplyDB Service] Failed to fetch graphs', {
        status: response.status,
        statusText: response.statusText,
        error: errorText,
      });
      throw new Error(`Failed to fetch graphs: ${response.status} ${errorText}`);
    }

    const data = JSON.parse(response.text) as { graphs?: Graph[] } | Graph[];

    // Extract graph names
    const graphs = Array.isArray(data) ? data : data.graphs || [];
    const graphNames = graphs.map((g: Graph) => g.graphName || g.name || String(g));

    logger.info('[TriplyDB Service] Graphs retrieved successfully', {
      count: graphNames.length,
      graphs: graphNames,
    });

    return graphNames;
  } catch (error) {
    logger.error('[TriplyDB Service] Error listing graphs', {
      error: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined,
    });
    throw new Error(`Failed to list graphs: ${(error as Error).message}`);
  }
}

/**
 * Update a TriplyDB service to include all graphs
 * Uses the correct sync API from TriplyDB documentation:
 * POST /datasets/{account}/{dataset}/services/{serviceName}
 * Body: {"sync": "true"}
 *
 * @param dbConfig     - TriplyDB configuration
 * @param serviceName  - Name of the service to sync
 * @param graphNames   - Optional pre-fetched graph list (used only for the response count)
 * @param graphName    - Optional graph IRI that triggered this sync (for traceability)
 */
export async function updateService(
  dbConfig: TriplyDBConfig,
  serviceName: string,
  graphNames?: string[],
  graphName?: string
): Promise<{
  success: boolean;
  message: string;
  graphCount: number;
  graphName?: string;
}> {
  logger.info('[TriplyDB Service] Synchronizing service', {
    serviceName: serviceName,
    account: dbConfig.account,
    dataset: dbConfig.dataset,
    triggeredByGraph: graphName || '(not specified)',
  });

  // Fetch all graphs to get count (for response message)
  if (!graphNames || graphNames.length === 0) {
    logger.debug('[TriplyDB Service] Fetching all graphs for count');
    graphNames = await listGraphs(dbConfig);
  }

  // Correct endpoint from documentation:
  // POST /datasets/{account}/{dataset}/services/{serviceName}
  // Body: {"sync": "true"}
  const serviceUrl = `${dbConfig.baseUrl}/datasets/${dbConfig.account}/${dbConfig.dataset}/services/${serviceName}`;

  logger.debug('[TriplyDB Service] Triggering service synchronization', {
    serviceUrl: serviceUrl,
    graphCount: graphNames.length,
  });

  try {
    // TriplyDB's service synchronisation API requires the literal string "true" (not the
    // boolean true) as the value for the "sync" key. This matches the documented request
    // body exactly — using a boolean would be silently ignored by the API.
    const syncResponse = await send(serviceUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${dbConfig.apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sync: 'true' }),
    });

    logger.debug('[TriplyDB Service] Sync response received', {
      status: syncResponse.status,
      ok: syncResponse.ok,
    });

    // Get response text (may be empty for success)
    const responseText = syncResponse.text;

    let responseData: { message?: string; error?: string } = {};
    if (responseText) {
      try {
        responseData = JSON.parse(responseText);
      } catch {
        // Failed to parse JSON, treat as plain text
        responseData = { message: responseText };
      }
    }

    if (!syncResponse.ok) {
      const errorMessage =
        responseData.message || responseData.error || responseText || `HTTP ${syncResponse.status}`;

      logger.error('[TriplyDB Service] Service sync failed', {
        serviceName: serviceName,
        status: syncResponse.status,
        error: errorMessage,
      });

      throw new Error(`Failed to sync service: ${syncResponse.status} ${errorMessage}`);
    }

    logger.info('[TriplyDB Service] Service synchronized successfully', {
      serviceName: serviceName,
      graphCount: graphNames.length,
      triggeredByGraph: graphName || '(not specified)',
    });

    return {
      success: true,
      message: `Service ${serviceName} updated to include ${graphNames.length} graphs`,
      graphCount: graphNames.length,
      ...(graphName ? { graphName } : {}),
    };
  } catch (error) {
    logger.error('[TriplyDB Service] Error synchronizing service', {
      serviceName: serviceName,
      error: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined,
    });
    throw new Error(`Failed to update service: ${(error as Error).message}`);
  }
}

/**
 * Check a dataset: TriplyDB's HTTP status for it (200 when it exists, 404 when
 * it does not, 401/403 for a refused token). A transport failure rejects, so
 * an unreachable TriplyDB is not mistaken for a missing dataset (ttl-editor#234).
 */
export async function testConnection(dbConfig: TriplyDBConfig): Promise<number> {
  const testUrl = `${dbConfig.baseUrl}/datasets/${dbConfig.account}/${dbConfig.dataset}`;

  logger.info('[TriplyDB Service] Testing connection', {
    url: testUrl,
    account: dbConfig.account,
    dataset: dbConfig.dataset,
  });

  const response = await send(testUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${dbConfig.apiToken}`,
      Accept: 'application/json',
    },
  });

  logger.info('[TriplyDB Service] Connection test completed', {
    success: response.ok,
    status: response.status,
  });

  return response.status;
}
