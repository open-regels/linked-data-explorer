/**
 * The Keycloak the run signs in at (#424, part 2): in CI the job's own, with
 * the realm in keycloak/ronl-ci-realm.json; locally the RBA stack's, on the
 * same http://localhost:8080. E2E_KEYCLOAK_URL points elsewhere, on this
 * machine only. Credentials come from the shell, never a .env.
 */
import { localUrl } from './local-url.ts';

const REALM = 'ronl';
const E2E_CLIENT = 'lde-e2e';

export type KeycloakCredentials = { username: string; password: string; clientSecret: string };

/** Keycloak's base URL, without a trailing slash; throws when it is not local. */
export function keycloakUrl(env: NodeJS.ProcessEnv): string {
  return localUrl('E2E_KEYCLOAK_URL', env.E2E_KEYCLOAK_URL, 'http://localhost:8080');
}

/** The lde-e2e user's password and the lde-e2e client's secret, from the shell. */
export function keycloakCredentials(env: NodeJS.ProcessEnv): KeycloakCredentials {
  return {
    username: env.E2E_KEYCLOAK_USERNAME || 'lde-e2e',
    password: env.E2E_KEYCLOAK_PASSWORD ?? '',
    clientSecret: env.E2E_KEYCLOAK_CLIENT_SECRET ?? '',
  };
}

/** A token for lde-e2e by the password grant on client lde-e2e; throws with what to fix. */
export async function e2eToken(url: string, creds: KeycloakCredentials): Promise<string> {
  const res = await fetch(`${url}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: E2E_CLIENT,
      client_secret: creds.clientSecret,
      username: creds.username,
      password: creds.password,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (res.ok && body.access_token) return body.access_token;
  if (body.error === 'invalid_client' || body.error === 'unauthorized_client') {
    throw new Error(
      `Keycloak at ${url} refused client ${E2E_CLIENT} (${body.error}). Set ` +
        'E2E_KEYCLOAK_CLIENT_SECRET in the shell to its secret; a .env is not read.'
    );
  }
  throw new Error(
    `Keycloak at ${url} refused ${creds.username}'s sign-in (${res.status} ${body.error ?? ''}). ` +
      'Set E2E_KEYCLOAK_PASSWORD in the shell (and E2E_KEYCLOAK_USERNAME if the user is ' +
      'not lde-e2e); a .env is not read.'
  );
}

/** Stops the run before any journey when Keycloak, the realm or the sign-in is not there. */
export async function checkKeycloak(url: string, creds: KeycloakCredentials): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${url}/realms/${REALM}/.well-known/openid-configuration`, {
      signal: AbortSignal.timeout(5_000),
    });
  } catch (error) {
    throw new Error(
      `No Keycloak answers at ${url} (${(error as Error).message}). Start the RBA stack's ` +
        'Keycloak, or point E2E_KEYCLOAK_URL at a local one.'
    );
  }
  if (!res.ok) {
    throw new Error(
      `Keycloak at ${url} has no realm ${REALM} (${res.status}). Locally that is the RBA ` +
        "stack's realm; in CI the job imports keycloak/ronl-ci-realm.json."
    );
  }
  await e2eToken(url, creds);
}
