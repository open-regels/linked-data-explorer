// NEW FILE: packages/frontend/src/utils/logoResolver.ts

/**
 * Logo Resolution Utility
 *
 * Resolves relative logo paths from RDF to actual TriplyDB asset URLs.
 * Handles caching and error gracefully.
 */

import { getConfig } from '../config';
import { getReadTarget } from '../readTarget';

interface Asset {
  id: string;
  name: string;
  url: string;
  size: number;
  contentType: string;
}

interface AssetCache {
  assets: Asset[];
  timestamp: number;
  endpoint: string;
}

// Cache TTL: 1 hour (logos don't change frequently)
const CACHE_TTL = 60 * 60 * 1000;

// In-memory cache per endpoint
const assetCache = new Map<string, AssetCache>();

/**
 * Extract filename from relative path
 * Examples:
 * - "./assets/Sociale_Verzekeringsbank_logo.png" → "Sociale_Verzekeringsbank_logo.png"
 * - "assets/logo.png" → "logo.png"
 * - "logo.png" → "logo.png"
 */
function extractFilename(relativePath: string): string {
  return relativePath.split('/').pop() || relativePath;
}

/**
 * Extract account and dataset from SPARQL endpoint URL
 * Example: <base>/datasets/<account>/facts/services/facts/sparql
 * Returns: { account: "<account>", dataset: "facts" }
 */
function parseEndpoint(endpoint: string): { account: string; dataset: string } | null {
  try {
    const match = endpoint.match(/datasets\/([^/]+)\/([^/]+)/);
    if (match) {
      // The path segments are still URL-encoded; the request encodes them once.
      return {
        account: decodeURIComponent(match[1]),
        dataset: decodeURIComponent(match[2]),
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Response type from the assets API
 */
interface AssetsApiResponse {
  success: boolean;
  assets: Asset[];
  count: number;
}

/**
 * Fetch assets from backend API
 */
async function fetchAssets(account: string, dataset: string, apiToken?: string): Promise<Asset[]> {
  const { backendUrl } = getConfig();

  const params = new URLSearchParams({ account, dataset });

  const response = await fetch(`${backendUrl}/v1/triplydb/assets?${params}`, {
    headers: apiToken ? { Authorization: `Bearer ${apiToken}` } : undefined,
  });

  if (!response.ok) {
    console.warn(`[logoResolver] Failed to fetch assets: ${response.statusText}`);
    return [];
  }

  const data = (await response.json()) as AssetsApiResponse;

  return data.assets || [];
}

/**
 * Get cached assets or fetch new ones
 */
async function getAssets(endpoint: string, apiToken?: string): Promise<Asset[]> {
  const now = Date.now();
  const cached = assetCache.get(endpoint);

  // Return cached if still valid
  if (cached && now - cached.timestamp < CACHE_TTL) {
    return cached.assets;
  }

  // Parse endpoint to get account/dataset
  const parsed = parseEndpoint(endpoint);
  if (!parsed) {
    console.warn('Could not parse endpoint for assets:', endpoint);
    return [];
  }

  // Fetch new assets
  try {
    const assets = await fetchAssets(parsed.account, parsed.dataset, apiToken);

    // Cache results
    assetCache.set(endpoint, {
      assets,
      timestamp: now,
      endpoint,
    });

    return assets;
  } catch (error) {
    console.error('Error fetching assets:', error);
    return [];
  }
}

type AssetUrlKind = 'complete' | 'incomplete' | 'other';

// <host>/datasets/<account>/<dataset>/assets/<id>/<versionId>
const COMPLETE_PATH = /^\/datasets\/[^/]+\/[^/]+\/assets\/[^/]+\/[^/]+$/;
// <host>/<account>/<dataset>/assets/<name>
const INCOMPLETE_PATH = /^\/[^/]+\/[^/]+\/assets\/[^/]+$/;

/** Classifies an absolute URL by its path (as the backend does); a relative path is 'other'. */
function classifyAssetUrl(url: string): AssetUrlKind {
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

/** Whether the URL's host is the read target's API host or its UI host (`api.` dropped). */
function isConfiguredHost(url: string): boolean {
  const base = getReadTarget()?.baseUrl;
  if (!base) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    const api = new URL(base).hostname.toLowerCase();
    return host === api || host === api.replace(/^api\./, '');
  } catch {
    return false;
  }
}

/**
 * Resolve a relative logo path to actual TriplyDB asset URL
 *
 * @param relativePath - Relative path from RDF (e.g., "./assets/logo.png")
 * @param endpoint - SPARQL endpoint URL for context
 * @param apiToken - Optional API token for private datasets
 * @returns Full URL to the asset, or null if not found
 */
export async function resolveLogo(
  relativePath: string | null | undefined,
  endpoint: string,
  apiToken?: string
): Promise<string | null> {
  if (!relativePath) {
    // eslint-disable-next-line no-console
    console.log('[resolveLogo] No path provided, returning null');
    return null;
  }

  // Asset URLs are recognised by their path, whatever the host (the same two
  // shapes as the backend): a versioned one is usable as it is, an unversioned
  // one is resolved through the assets API on the configured instance.
  const kind = classifyAssetUrl(relativePath);

  if (kind === 'complete') {
    // eslint-disable-next-line no-console
    console.log('[resolveLogo] Already a complete TriplyDB URL with version ID, returning as-is');
    return relativePath;
  }

  // Some other full URL, returned as-is
  if (
    kind === 'other' &&
    (relativePath.startsWith('http://') || relativePath.startsWith('https://'))
  ) {
    // eslint-disable-next-line no-console
    console.log('[resolveLogo] Non-TriplyDB full URL, returning as-is');
    return relativePath;
  }

  // Extract filename from either relative path or incomplete TriplyDB URL
  const filename = extractFilename(relativePath);

  // Get assets
  const assets = await getAssets(endpoint, apiToken);

  // Find matching asset by filename
  const match = assets.find((asset) => asset.name === filename);

  if (match) return match.url;
  // An unversioned asset URL on a host that is not the configured instance is
  // returned unchanged (never fetched from here), as the backend does.
  if (kind === 'incomplete' && !isConfiguredHost(relativePath)) return relativePath;
  return null;
}

/**
 * Clear cache for an endpoint
 */
export function clearLogoCache(endpoint?: string): void {
  if (endpoint) {
    assetCache.delete(endpoint);
  } else {
    assetCache.clear();
  }
}

/**
 * Prefetch assets for an endpoint to warm the cache
 */
export async function prefetchLogos(endpoint: string, apiToken?: string): Promise<void> {
  await getAssets(endpoint, apiToken);
}
