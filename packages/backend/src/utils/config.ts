import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { TRIPLYDB_DATASETS, sparqlEndpoint } from './triplydbDatasets';

// Load environment variables
dotenv.config();

/**
 * Type-safe nested property accessor
 */
const getNestedProperty = (obj: Record<string, unknown>, path: string): unknown => {
  return path.split('.').reduce<unknown>((current, key) => {
    if (current && typeof current === 'object' && key in current) {
      return (current as Record<string, unknown>)[key];
    }
    return undefined;
  }, obj);
};

/**
 * Deployment tier display label. ACC runs NODE_ENV=acceptance and PROD
 * NODE_ENV=production, but DEPLOYMENT_ENV names the tier explicitly, set per
 * Azure App Service, and NODE_ENV is only the fallback (#328):
 *   az webapp config appsettings set -g rg-... -n ronl-linkeddata-backend-acc  --settings DEPLOYMENT_ENV=acc
 *   az webapp config appsettings set -g rg-... -n ronl-linkeddata-backend-prod --settings DEPLOYMENT_ENV=prod
 * Falls back to NODE_ENV when unset so local development stays zero-config.
 */
const rawDeploymentEnv = (process.env.DEPLOYMENT_ENV || process.env.NODE_ENV || 'development')
  .toLowerCase()
  .trim();

const formatDeploymentEnv = (env: string): string => {
  switch (env) {
    case 'prod':
    case 'production':
      return 'PROD';
    case 'acc':
    case 'acceptance':
    case 'staging':
      return 'ACC';
    case 'dev':
    case 'development':
    case 'local':
      return 'development';
    case 'test':
      return 'test';
    default:
      return env;
  }
};

/**
 * Where e2e-fixtures/ is read from: <package root>/e2e-fixtures in the deploy
 * package (the ACC workflow copies it there), else the repository root of a
 * checkout. Resolved from this file, as utils/dsoMapConfig.ts finds config/.
 */
const defaultFixturesRoot = (): string => {
  const packageRoot = path.resolve(__dirname, '../..');
  const inPackage = path.join(packageRoot, 'e2e-fixtures');
  return fs.existsSync(inPackage) ? inPackage : path.resolve(packageRoot, '../../e2e-fixtures');
};

const positiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = parseInt(value ?? '', 10);
  return parsed > 0 ? parsed : fallback;
};

const triplydbBaseUrl = (
  process.env.TRIPLYDB_BASE_URL || 'https://api.open-regels.triply.cc'
).replace(/\/+$/, '');
const triplydbAccount = process.env.TRIPLYDB_ACCOUNT || '';
const triplydbEndpoint =
  process.env.TRIPLYDB_ENDPOINT ||
  (triplydbAccount
    ? sparqlEndpoint(triplydbBaseUrl, triplydbAccount, TRIPLYDB_DATASETS.dmnDiscovery)
    : '');

/**
 * PUBLIC_URL: where this backend is reached from outside, for the `servers` of
 * the OpenAPI documents. Optional; when set, an absolute http(s) origin.
 */
// Never echoes the value: it may carry a password (https://user:secret@host).
const PUBLIC_URL_ERROR =
  'PUBLIC_URL must be an absolute http(s) URL without a path, query, fragment or credentials';

const parsePublicUrl = (raw: string | undefined): string | undefined => {
  const value = raw?.trim();
  if (!value) {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(PUBLIC_URL_ERROR);
  }
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.username !== '' ||
    url.password !== '' ||
    /[?#]/.test(value)
  ) {
    throw new Error(PUBLIC_URL_ERROR);
  }
  return url.origin;
};

/**
 * Application configuration
 */
export const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  /** Raw deployment tier value: 'dev' | 'acc' | 'prod' | 'test' | ... */
  deploymentEnv: rawDeploymentEnv,
  /** Display label for the deployment tier; used by the root page and /v1/health. */
  displayEnv: formatDeploymentEnv(rawDeploymentEnv),
  port: parseInt(process.env.PORT || '3001', 10),
  host: process.env.HOST || 'localhost',

  publicUrl: parsePublicUrl(process.env.PUBLIC_URL),

  corsOrigin: (process.env.CORS_ORIGIN || 'http://localhost:3000').split(','),

  triplydb: {
    /**
     * The default SPARQL endpoint of the explorer. Unset, it is the
     * DMN-discovery endpoint of the base URL and account below (LDE #335).
     */
    endpoint: triplydbEndpoint,
    timeout: parseInt(process.env.TRIPLYDB_TIMEOUT || '30000', 10),
    /**
     * The TriplyDB this backend reads from and publishes to (ttl-editor#234,
     * LDE #335). A trailing slash made every TriplyDB URL `…//datasets/` (#336).
     */
    baseUrl: triplydbBaseUrl,
    account: triplydbAccount,
    /**
     * What only publishing needs (ttl-editor#234). The token lives only here,
     * never in a browser. Without account and token the backend still starts;
     * only publishing answers 503.
     */
    publish: {
      apiToken: process.env.TRIPLYDB_API_TOKEN || '',
    },
  },

  operaton: {
    baseUrl: process.env.OPERATON_BASE_URL || '',
    timeout: parseInt(process.env.OPERATON_TIMEOUT || '10000', 10),
    // #415 in ronl-business-api: the engine requires a login (basic auth).
    username: process.env.OPERATON_USERNAME,
    password: process.env.OPERATON_PASSWORD,
  },

  /**
   * Sign-in for the state-changing routes (#163): Keycloak access tokens from
   * realm `ronl`, issued to one of `clients`, carrying the realm role `role`.
   * A deployed tier must name its Keycloak; localhost defaults to the local one.
   */
  auth: {
    keycloakUrl: (
      process.env.KEYCLOAK_URL ||
      (['ACC', 'PROD'].includes(formatDeploymentEnv(rawDeploymentEnv))
        ? ''
        : 'http://localhost:8080')
    ).replace(/\/+$/, ''),
    realm: process.env.KEYCLOAK_REALM || 'ronl',
    // PROD has no lde-e2e client, so it is not trusted there by default
    // (#332 M-5); AUTH_CLIENTS still overrides on any tier.
    clients: (
      process.env.AUTH_CLIENTS ||
      (formatDeploymentEnv(rawDeploymentEnv) === 'PROD'
        ? 'linked-data-explorer,ttl-editor'
        : 'linked-data-explorer,ttl-editor,lde-e2e')
    )
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean),
    role: 'lde-author' as const,
  },

  /**
   * Anonymous test deploys to tenant TestOnly (#163). Localhost and ACC only:
   * off unless TEST_DEPLOY_ENABLED is exactly 'true', so PROD stays off.
   */
  testDeploy: {
    enabled: process.env.TEST_DEPLOY_ENABLED === 'true',
    tenantId: 'TestOnly' as const,
    ttlHours: 48,
    maxPerHour: 10,
  },

  outbound: {
    /** Admit http: and internal addresses for SPARQL endpoints. Local development only. */
    allowLocalEndpoints: process.env.ALLOW_LOCAL_ENDPOINTS === 'true',
    /** Hosts a TriplyDB call carrying a caller's token may go to. */
    triplydbAllowedHosts: (process.env.TRIPLYDB_ALLOWED_HOSTS || 'api.open-regels.triply.cc')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  },

  dso: {
    catalogueBaseUrl:
      process.env.DSO_CATALOGUE_BASE_URL ||
      'https://service.pre.omgevingswet.overheid.nl/publiek/catalogus/api/opvragen/v3',
    rtrBaseUrl:
      process.env.DSO_RTR_BASE_URL ||
      'https://service.pre.omgevingswet.overheid.nl/publiek/toepasbare-regels/api/rtrgegevens/v2',
    zoekinterfaceBaseUrl:
      process.env.DSO_ZOEKINTERFACE_BASE_URL ||
      'https://service.pre.omgevingswet.overheid.nl/publiek/toepasbare-regels/api/zoekinterface/v2',
    opvragenWerkzaamhedenBaseUrl:
      process.env.DSO_OPVRAGEN_WERKZAAMHEDEN_BASE_URL ||
      'https://service.pre.omgevingswet.overheid.nl/publiek/toepasbare-regels/api/opvragenwerkzaamheden/v1',
    uitvoerenGegevensBaseUrl:
      process.env.DSO_UITVOEREN_GEGEVENS_BASE_URL ||
      'https://service.pre.omgevingswet.overheid.nl/publiek/toepasbare-regels/api/toepasbareregelsuitvoerengegevens/v1',
    ozonBaseUrl:
      process.env.DSO_OZON_BASE_URL ||
      'https://service.pre.omgevingswet.overheid.nl/publiek/omgevingsdocumenten/api/presenteren/v8',
    apiKey: process.env.DSO_API_KEY || '',
    timeout: parseInt(process.env.DSO_TIMEOUT || '15000', 10),
  },

  dsoProd: {
    catalogueBaseUrl:
      process.env.DSO_CATALOGUE_BASE_URL_PROD ||
      'https://service.omgevingswet.overheid.nl/publiek/catalogus/api/opvragen/v3',
    rtrBaseUrl:
      process.env.DSO_RTR_BASE_URL_PROD ||
      'https://service.omgevingswet.overheid.nl/publiek/toepasbare-regels/api/rtrgegevens/v2',
    zoekinterfaceBaseUrl:
      process.env.DSO_ZOEKINTERFACE_BASE_URL_PROD ||
      'https://service.omgevingswet.overheid.nl/publiek/toepasbare-regels/api/zoekinterface/v2',
    opvragenWerkzaamhedenBaseUrl:
      process.env.DSO_OPVRAGEN_WERKZAAMHEDEN_BASE_URL_PROD ||
      'https://service.omgevingswet.overheid.nl/publiek/toepasbare-regels/api/opvragenwerkzaamheden/v1',
    uitvoerenGegevensBaseUrl:
      process.env.DSO_UITVOEREN_GEGEVENS_BASE_URL_PROD ||
      'https://service.omgevingswet.overheid.nl/publiek/toepasbare-regels/api/toepasbareregelsuitvoerengegevens/v1',
    ozonBaseUrl:
      process.env.DSO_OZON_BASE_URL_PROD ||
      'https://service.omgevingswet.overheid.nl/publiek/omgevingsdocumenten/api/presenteren/v8',
    apiKey: process.env.DSO_API_KEY_PROD || '',
  },

  /**
   * The nightly DSO map batch (dso.open-regels.nl). Its routes take a token of
   * their own: role `role`, issued to one of `clients`. An author's token does
   * not start runs.
   */
  dsoMap: {
    role: process.env.DSO_MAP_ROLE || 'lde-batch',
    clients: (process.env.DSO_MAP_CLIENTS || 'lde-batch')
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean),
    /** When the backend starts the nightly run, HH:MM in UTC. Empty: it does not. */
    nightlyUtc: process.env.DSO_MAP_NIGHTLY_UTC || '',
    /** Gemeenten worked on at the same time. Small: DSO is a shared service. */
    concurrency: positiveInt(process.env.DSO_MAP_CONCURRENCY, 2),
    /** Calls per second to all DSO APIs together. Their lowest limit is 14, for the RTR. */
    maxPerSecond: positiveInt(process.env.DSO_MAP_MAX_PER_SECOND, 5),
    /** Wait before a failed call is made once more. */
    retryDelayMs: 5000,
    /** Wait after DSO answers "too many requests", unless it asks for longer. */
    throttlePauseMs: 60_000,
  },

  /**
   * ACC keeps its engine in step with e2e-fixtures/. `syncEngine` names the
   * engine the sync is meant for; it runs only when that is OPERATON_BASE_URL.
   * Empty: off (every tier but ACC).
   */
  e2eFixtures: {
    syncEngine: process.env.E2E_FIXTURES_SYNC || '',
    root: process.env.E2E_FIXTURES_ROOT || defaultFixturesRoot(),
  },

  edocs: {
    baseUrl: process.env.EDOCS_BASE_URL || '',
    library: process.env.EDOCS_LIBRARY || '',
    userId: process.env.EDOCS_USER_ID || '',
    password: process.env.EDOCS_PASSWORD || '',
    stubMode: process.env.EDOCS_STUB_MODE !== 'false', // defaults to true for safety
  },

  database: {
    url: process.env.DATABASE_URL || '',
  },

  logging: {
    level: process.env.LOG_LEVEL || 'info',
    format: process.env.LOG_FORMAT || 'json',
  },

  performance: {
    chainExecutionTimeout: parseInt(process.env.CHAIN_EXECUTION_TIMEOUT || '5000', 10),
    maxChainDepth: parseInt(process.env.MAX_CHAIN_DEPTH || '10', 10),
    enableCaching: process.env.ENABLE_CACHING === 'true',
  },

  isProduction: () => process.env.NODE_ENV === 'production',
  isDevelopment: () => process.env.NODE_ENV === 'development',
  isTest: () => process.env.NODE_ENV === 'test',
};

/**
 * Validate required configuration values
 * add 'edocs.baseUrl' to the required array in validateConfig only when !stubMode
 */
const validateConfig = () => {
  const required = ['triplydb.endpoint', 'operaton.baseUrl'];
  // Operaton requires a login on the deployed tiers. LDE ACC runs
  // NODE_ENV=acceptance, so the tier decides, not NODE_ENV=production.
  if (['ACC', 'PROD'].includes(config.displayEnv)) {
    required.push('operaton.username', 'operaton.password', 'auth.keycloakUrl');
  }
  const missing: string[] = [];

  required.forEach((key) => {
    const value = getNestedProperty(config as Record<string, unknown>, key);
    if (!value) {
      missing.push(key);
    }
  });

  if (missing.length > 0 && !config.isTest()) {
    const hint = missing.includes('triplydb.endpoint')
      ? ' (triplydb.endpoint: set TRIPLYDB_ENDPOINT or TRIPLYDB_ACCOUNT)'
      : '';
    throw new Error(`Missing required configuration: ${missing.join(', ')}${hint}`);
  }
};

// Validate on module load
validateConfig();

export default config;
