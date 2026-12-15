import { LOCAL_HOSTS } from './local-url.ts';

/**
 * The run's database (#424, part 3): the job's own Postgres in CI, a
 * throwaway `lde_e2e` database on ronl-postgres locally. It carries a password,
 * so it has no default and comes from the shell. Only `lde_e2e` is accepted:
 * the journeys save and delete processes, and must never do so in a
 * development library such as `lde_assets`. Checked when the config loads, so
 * a refusal stops the run before any server starts.
 */
export const DATABASE = 'lde_e2e';

export function databaseUrl(env: NodeJS.ProcessEnv): string {
  const raw = env.E2E_DATABASE_URL?.trim();
  if (!raw) {
    throw new Error(
      "Set E2E_DATABASE_URL to the run's database, postgresql://…@localhost:5432/lde_e2e " +
        '(packages/e2e/README.md, "The database").'
    );
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('E2E_DATABASE_URL is not a URL.');
  }
  // Masked through the URL object: url.password is percent-encoded, so a
  // password with ; or = would not be found in the raw string.
  const masked = new URL(raw);
  if (masked.password) masked.password = '***';
  const shown = masked.href;
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error(`E2E_DATABASE_URL ${shown} is not a postgres: or postgresql: address.`);
  }
  if (!LOCAL_HOSTS.has(url.hostname)) {
    throw new Error(
      `E2E_DATABASE_URL ${shown} is not on this machine. The journeys write to the ` +
        'database they run against, so only localhost, 127.0.0.1 or [::1] is allowed.'
    );
  }
  // pg lets ?host= and ?port= override the address above, so no query string.
  if (url.search) {
    throw new Error(
      `E2E_DATABASE_URL ${shown} has a query string; none is accepted, because pg ` +
        'lets ?host= and ?port= replace the address that was checked.'
    );
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (database !== DATABASE) {
    throw new Error(
      `E2E_DATABASE_URL ${shown} names database "${database}"; only ${DATABASE} is accepted. ` +
        'The journeys save and delete processes, and must never touch a development library.'
    );
  }
  return raw;
}
