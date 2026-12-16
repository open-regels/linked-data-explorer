// packages/backend/src/utils/triplydbDatasets.ts
// The TriplyDB datasets the explorers read, and the SPARQL endpoint of one.
// Kept apart from triplydb.service.ts because config.ts needs it to default
// TRIPLYDB_ENDPOINT, and the service imports config.

/**
 * The datasets the editors and explorers read, fixed in code. An organisation
 * running its own TriplyDB creates datasets with these names. TriplyDB treats
 * dataset names case-insensitively; `RONL` is the canonical spelling.
 */
export const TRIPLYDB_DATASETS = {
  dmnDiscovery: 'DMN-discovery',
  ronl: 'RONL',
  facts: 'facts',
} as const;

/**
 * The SPARQL endpoint of a dataset's service of the same name:
 * `<base URL>/datasets/<account>/<dataset>/services/<dataset>/sparql`.
 * Trailing slashes on the base URL are dropped, and the account and dataset
 * are percent-encoded, so neither can add a path segment.
 */
export function sparqlEndpoint(baseUrl: string, account: string, dataset: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  const a = encodeURIComponent(account);
  const d = encodeURIComponent(dataset);
  return `${base}/datasets/${a}/${d}/services/${d}/sparql`;
}
