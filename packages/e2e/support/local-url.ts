/**
 * A service URL that must be on this machine (#424): the journeys deploy to,
 * sign in at and write to the services they run against, so a shared one
 * (operaton.open-regels.nl, keycloak.open-regels.nl, ACC) is never a target.
 */
export const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** `raw` (or `fallback` when unset), without a trailing slash; throws unless local. */
export function localUrl(variable: string, raw: string | undefined, fallback: string): string {
  const value = raw?.trim() || fallback;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${variable} is not a URL: ${value}`);
  }
  if (!LOCAL_HOSTS.has(url.hostname) || url.username || url.password) {
    throw new Error(
      `${variable} ${value} is not on this machine. The journeys write to the ` +
        'services they run against, so only localhost, 127.0.0.1 or [::1] is allowed.'
    );
  }
  return value.replace(/\/+$/, '');
}
