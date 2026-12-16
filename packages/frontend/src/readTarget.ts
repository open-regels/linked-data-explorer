/**
 * The TriplyDB instance the explorer reads from, as the backend reports it
 * (GET /v1/triplydb/read-target). The backend holds the base URL and account
 * for publishing; the explorer reads from the same place, so the preset
 * endpoints, the ROPA services list and the example test cases follow it.
 *
 * Loaded once at start-up, after the configuration check. Any failure leaves
 * the target null: the explorer starts without presets and says so.
 */
import { getConfig } from './config';

export interface ReadTarget {
  readonly baseUrl: string;
  readonly account: string;
  readonly endpoints: {
    readonly dmnDiscovery: string;
    readonly ronl: string;
    readonly facts: string;
  };
}

/** Shown wherever a missing read target leaves a list of endpoints empty. */
export const NO_READ_TARGET_NOTICE =
  'The backend has no TriplyDB configured, so there are no preset endpoints. You can still add one.';

/** Shown by the ROPA legal-basis lookup, which needs the RONL services list. */
export const NO_READ_TARGET_SERVICES_NOTICE =
  'The backend has no TriplyDB configured, so the services list is not available.';

// The shell must not wait on a hung backend. An App Service cold start can take
// longer: the explorer then starts without presets, and Reset Defaults does not
// refetch. That is acceptable.
export const READ_TARGET_TIMEOUT_MS = 5000;

let target: ReadTarget | null = null;

function isString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function parse(body: unknown): ReadTarget | null {
  if (typeof body !== 'object' || body === null) return null;
  const { baseUrl, account, endpoints } = body as Record<string, unknown>;
  if (typeof endpoints !== 'object' || endpoints === null) return null;
  const { dmnDiscovery, ronl, facts } = endpoints as Record<string, unknown>;
  if (
    !isString(baseUrl) ||
    !isString(account) ||
    !isString(dmnDiscovery) ||
    !isString(ronl) ||
    !isString(facts)
  ) {
    return null;
  }
  return { baseUrl, account, endpoints: { dmnDiscovery, ronl, facts } };
}

/** Fetches the read target and stores it, or null on any failure. Never throws. */
export async function loadReadTarget(): Promise<void> {
  // An AbortController and a timer, not AbortSignal.timeout: the same abort,
  // but under the test's fake timers too.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), READ_TARGET_TIMEOUT_MS);
  try {
    const response = await fetch(`${getConfig().backendUrl}/v1/triplydb/read-target`, {
      signal: controller.signal,
    });
    target = response.status === 200 ? parse(await response.json()) : null;
  } catch {
    target = null;
  } finally {
    clearTimeout(timer);
  }
  if (!target) {
    console.warn('[readTarget] The backend reported no TriplyDB read target.');
  }
}

export function getReadTarget(): ReadTarget | null {
  return target;
}

/** For tests: sets the stored target without a request. */
export function setReadTargetForTests(value: ReadTarget | null): void {
  target = value;
}
