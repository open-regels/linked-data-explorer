/**
 * The engine the harness backend deploys to and evaluates on (#424).
 *
 * CI starts its own Operaton on host port 8081; a local run uses the RBA
 * stack's `ronl-operaton`, on the same port. E2E_OPERATON_URL points elsewhere,
 * but only on this machine: a shared engine (operaton.open-regels.nl, ACC) is
 * never a test target, so anything else is refused before a server starts.
 */
const DEFAULT_URL = 'http://localhost:8081/engine-rest';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The engine's REST base, without a trailing slash; throws when it is not local. */
export function operatonUrl(env: NodeJS.ProcessEnv): string {
  const raw = env.E2E_OPERATON_URL?.trim() || DEFAULT_URL;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`E2E_OPERATON_URL is not a URL: ${raw}`);
  }
  if (!LOCAL_HOSTS.has(url.hostname) || url.username || url.password) {
    throw new Error(
      `E2E_OPERATON_URL ${raw} is not on this machine. The journeys deploy to the ` +
        'engine they run against, so only localhost, 127.0.0.1 or [::1] is allowed.'
    );
  }
  return raw.replace(/\/+$/, '');
}

/**
 * The engine's credentials, from the shell only: never a .env. The local
 * ronl-operaton checks them (RBA #415); CI's engine has authentication off.
 */
export function operatonCredentials(env: NodeJS.ProcessEnv): {
  username: string;
  password: string;
} {
  return {
    username: env.E2E_OPERATON_USERNAME ?? '',
    password: env.E2E_OPERATON_PASSWORD ?? '',
  };
}

/**
 * Stops the run before any journey when the engine is not there to deploy to:
 * down, refusing the credentials, or not an Operaton at all. Each failure says
 * what to do, rather than letting a journey fail later on an opaque status.
 */
export async function checkOperaton(
  url: string,
  creds: { username: string; password: string }
): Promise<void> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (creds.username) {
    const token = Buffer.from(`${creds.username}:${creds.password}`).toString('base64');
    headers.authorization = `Basic ${token}`;
  }
  let res: Response;
  try {
    res = await fetch(`${url}/version`, { headers, signal: AbortSignal.timeout(5_000) });
  } catch (error) {
    throw new Error(
      `No Operaton answers at ${url} (${(error as Error).message}). Start the RBA ` +
        "stack's ronl-operaton, or point E2E_OPERATON_URL at a local engine."
    );
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `The Operaton at ${url} refused the credentials (${res.status}). Set ` +
        'E2E_OPERATON_USERNAME and E2E_OPERATON_PASSWORD in the shell; a .env is not read.'
    );
  }
  const body: unknown = res.ok ? await res.json().catch(() => undefined) : undefined;
  if (!body || typeof body !== 'object' || !('version' in body)) {
    throw new Error(
      `What answers at ${url} is not an Operaton: /version gave ${res.status} ` +
        'without a version. Check E2E_OPERATON_URL.'
    );
  }
}
