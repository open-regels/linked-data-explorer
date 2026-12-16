// packages/backend/src/utils/triplydbAssets.ts
// TriplyDB asset URLs, looked up on the configured instance. The assets API is
// always asked on `config.triplydb.baseUrl`, never on a host taken from an
// endpoint or from RDF data.

import { config } from './config';
import { checkTriplyDbBaseUrl } from './outboundUrl';

export type AssetUrlKind = 'complete' | 'incomplete' | 'other';

// <host>/datasets/<account>/<dataset>/assets/<id>/<versionId>
const COMPLETE_PATH = /^\/datasets\/[^/]+\/[^/]+\/assets\/[^/]+\/[^/]+$/;
// <host>/<account>/<dataset>/assets/<name>
const INCOMPLETE_PATH = /^\/[^/]+\/[^/]+\/assets\/[^/]+$/;

/**
 * Classify a logo reference by its path, whatever the host:
 * - `complete`: a versioned asset URL, usable as it is;
 * - `incomplete`: an asset URL without version, to be resolved through the assets API;
 * - `other`: anything else, including bare filenames and a vendor's own CDN.
 */
export function classifyAssetUrl(url: string): AssetUrlKind {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return 'other';
  }
  if (COMPLETE_PATH.test(path)) return 'complete';
  if (INCOMPLETE_PATH.test(path)) return 'incomplete';
  return 'other';
}

/**
 * The assets list of a dataset: `<base URL>/datasets/<account>/<dataset>/assets`.
 * `null` when the configured base URL is refused (not https, or a host outside
 * TRIPLYDB_ALLOWED_HOSTS): nothing, and no token, may be sent there.
 */
export function assetsListUrl(account: string, dataset: string): string | null {
  if (!checkTriplyDbBaseUrl(config.triplydb.baseUrl, 'TRIPLYDB_BASE_URL').ok) return null;
  const a = encodeURIComponent(account);
  const d = encodeURIComponent(dataset);
  return `${config.triplydb.baseUrl}/datasets/${a}/${d}/assets`;
}

/** Whether the URL's host is the configured API host or its UI host (`api.` dropped). */
export function isConfiguredAssetHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    const api = new URL(config.triplydb.baseUrl).hostname.toLowerCase();
    return host === api || host === api.replace(/^api\./, '');
  } catch {
    return false;
  }
}

/**
 * Fallback URL of an asset without a version: the UI form
 * `<UI host>/<account>/<dataset>/assets/<id>`, the UI host being the configured
 * host without a leading `api.` (the API host does not serve this shape).
 */
export function assetUiUrl(account: string, dataset: string, assetId: string): string {
  const base = config.triplydb.baseUrl.replace(/^(https?:\/\/)api\./i, '$1');
  const a = encodeURIComponent(account);
  const d = encodeURIComponent(dataset);
  return `${base}/${a}/${d}/assets/${encodeURIComponent(assetId)}`;
}
