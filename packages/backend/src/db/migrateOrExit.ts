import { config } from '../utils/config';
import logger from '../utils/logger';
import { migrate } from './migrate';

/**
 * Runs the database migrations at start-up, and stops the process with exit
 * code 1 when they fail (#422). Without this, a configured but unreachable
 * database ended the process on an unhandled rejection that did not say why.
 *
 * The reason is logged without the connection string: a driver error can
 * quote it, and it carries the database password.
 */
export async function migrateOrExit(
  run: () => Promise<void> = migrate,
  exit: (code: number) => void = process.exit
): Promise<void> {
  try {
    await run();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const url = config.database.url;
    logger.error('[DB] Database migrations failed; stopping', {
      error: url ? reason.split(url).join('[DATABASE_URL]') : reason,
    });
    exit(1);
  }
}
