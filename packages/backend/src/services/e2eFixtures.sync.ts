// packages/backend/src/services/e2eFixtures.sync.ts
// Keeps ACC's Operaton engine in step with the repository's e2e-fixtures/: at
// start-up and every 15 minutes it deploys each unit that is out of step,
// through the same code the deploy routes use. On only when E2E_FIXTURES_SYNC
// names the engine in OPERATON_BASE_URL, so a copied setting cannot deploy
// into another engine. The status is reported on /v1/health.

import { config } from '../utils/config';
import { getErrorMessage } from '../utils/errors';
import logger from '../utils/logger';
import { loadFixtureUnits } from './e2eFixtures.units';
import type { DecisionUnit, ProcessUnit } from './e2eFixtures.units';
import { operatonService } from './operaton.service';
import { deployProcessBundle } from './processBundleDeploy';

export type FixtureSyncState = 'off' | 'checking' | 'in-sync' | 'failed';

export interface FixtureSyncStatus {
  state: FixtureSyncState;
  /** ISO time the last check finished; null before the first. */
  checkedAt: string | null;
  /** Units deployed by the last check: process keys and decision file keys. */
  deployed: string[];
  /** One readable line per failing unit in the last check. */
  problems: string[];
}

const PREFIX = '[E2E fixtures]';
const INTERVAL = 15 * 60_000;
const MAX_ERROR_TEXT = 300;

/** An engine error for a problem line: the message, cut to 300 characters. */
const errorText = (error: unknown): string => {
  const message = getErrorMessage(error);
  return message.length > MAX_ERROR_TEXT ? `${message.slice(0, MAX_ERROR_TEXT)}…` : message;
};

const initialStatus = (): FixtureSyncStatus => ({
  state: 'off',
  checkedAt: null,
  deployed: [],
  problems: [],
});

let status: FixtureSyncStatus = initialStatus();
let running = false;

const copy = (s: FixtureSyncStatus): FixtureSyncStatus => ({
  ...s,
  deployed: [...s.deployed],
  problems: [...s.problems],
});

export function getFixtureSyncStatus(): FixtureSyncStatus {
  return copy(status);
}

/** Test-only: back to `off`, with no check running. */
export function resetFixtureSyncForTests(): void {
  status = initialStatus();
  running = false;
}

interface CheckResult {
  deployed: string[];
  problems: string[];
}

/** In step: a deployment with this name exists and every key has an untenanted definition. */
async function syncDecision(unit: DecisionUnit, result: CheckResult): Promise<void> {
  try {
    // A newer version deployed by someone else is left alone: only the
    // fixture's own deployment and the presence of its keys count.
    const inStep =
      (await operatonService.hasDeploymentNamed(unit.deploymentName)) &&
      (await operatonService.missingUntenantedDecisions(unit.keys)).length === 0;
    if (inStep) return;
    // Untenanted, as POST /v1/dmns/deploy does for a signed-in author.
    const deployment = await operatonService.deployDrd(
      unit.xml,
      unit.deploymentName,
      unit.resourceName
    );
    result.deployed.push(unit.file);
    logger.info(`${PREFIX} deployed decision file ${unit.file}`, {
      unit: unit.file,
      deploymentName: unit.deploymentName,
      deploymentId: deployment.deploymentId,
    });
  } catch (error: unknown) {
    result.problems.push(`${unit.file}: ${errorText(error)}`);
  }
}

/** Never deployed: only checked, because ttl-editor publishes them. */
async function checkExternal(keys: string[], result: CheckResult): Promise<void> {
  if (keys.length === 0) return;
  try {
    const missing = await operatonService.missingUntenantedDecisions(keys);
    for (const key of missing) {
      result.problems.push(
        `${key}: no untenanted decision on the engine. It is not deployed from e2e-fixtures; ttl-editor owns it, publish it from there.`
      );
    }
  } catch (error: unknown) {
    result.problems.push(
      `${keys.join(', ')}: could not check the external decisions: ${errorText(error)}`
    );
  }
}

/** In step: the key's latest definition under its tenant has exactly this deployment name. */
async function syncProcess(unit: ProcessUnit, result: CheckResult): Promise<void> {
  if (unit.payload === null) {
    result.problems.push(`${unit.key}: ${unit.problem ?? 'the bundle cannot be built'}`);
    return;
  }
  try {
    const latest = await operatonService.latestProcessDeploymentName(unit.key, unit.tenant);
    if (latest === unit.deploymentName) return;
    const deployment = await deployProcessBundle(unit.payload);
    result.deployed.push(unit.key);
    logger.info(`${PREFIX} deployed process ${unit.key}`, {
      unit: unit.key,
      tenant: unit.tenant,
      deploymentName: unit.deploymentName,
      deploymentId: deployment.deploymentId,
    });
    if (deployment.bundleRecordingError !== undefined) {
      logger.warn(`${PREFIX} deployed process ${unit.key}, but it was not recorded in the store`, {
        unit: unit.key,
        error: deployment.bundleRecordingError,
      });
    }
  } catch (error: unknown) {
    result.problems.push(`${unit.key}: ${errorText(error)}`);
  }
}

async function runCheck(): Promise<CheckResult> {
  const result: CheckResult = { deployed: [], problems: [] };
  let units;
  try {
    units = loadFixtureUnits(config.e2eFixtures.root);
  } catch (error: unknown) {
    result.problems.push(`e2e-fixtures could not be read: ${errorText(error)}`);
    return result;
  }
  // Decisions first: the processes call them. One unit at a time; a failing
  // unit is reported and retried at the next check.
  for (const unit of units.decisions) await syncDecision(unit, result);
  await checkExternal(units.externalKeys, result);
  for (const unit of units.processes) await syncProcess(unit, result);
  return result;
}

/** One full check. While one is running, returns the status without doing anything. */
export async function checkFixtures(): Promise<FixtureSyncStatus> {
  if (running) return getFixtureSyncStatus();
  running = true;
  // The previous results stay visible until this check finishes.
  status = { ...status, state: 'checking' };
  try {
    const { deployed, problems } = await runCheck();
    for (const problem of problems) logger.error(`${PREFIX} ${problem}`);
    if (problems.length === 0) {
      logger.info(`${PREFIX} check finished: in-sync`, { deployed });
    } else {
      logger.warn(`${PREFIX} check finished: ${problems.length} problem(s)`, { deployed });
    }
    status = {
      state: problems.length === 0 ? 'in-sync' : 'failed',
      checkedAt: new Date().toISOString(),
      deployed,
      problems,
    };
    return getFixtureSyncStatus();
  } finally {
    running = false;
  }
}

/** For the timer: a check that throws is logged, never an unhandled rejection. */
const checkInBackground = (): void => {
  checkFixtures().catch((error: unknown) => {
    logger.error(`${PREFIX} check crashed`, { error: getErrorMessage(error) });
  });
};

const withoutTrailingSlash = (url: string): string => url.replace(/\/+$/, '');

/**
 * Off unless E2E_FIXTURES_SYNC is set (ACC only). When it names an engine other
 * than OPERATON_BASE_URL nothing is deployed and the status is `failed`.
 * Otherwise checks now, without blocking start-up, and every 15 minutes.
 */
export function startFixtureSync(): void {
  const syncEngine = config.e2eFixtures.syncEngine;
  if (!syncEngine) return;
  const engine = config.operaton.baseUrl;
  if (withoutTrailingSlash(syncEngine) !== withoutTrailingSlash(engine)) {
    const problem = `E2E_FIXTURES_SYNC (${syncEngine}) is not OPERATON_BASE_URL (${engine}), so the sync stays off`;
    logger.error(`${PREFIX} ${problem}`);
    status = { state: 'failed', checkedAt: null, deployed: [], problems: [problem] };
    return;
  }
  logger.info(`${PREFIX} sync is on`, { engine });
  checkInBackground();
  setInterval(checkInBackground, INTERVAL).unref();
}
