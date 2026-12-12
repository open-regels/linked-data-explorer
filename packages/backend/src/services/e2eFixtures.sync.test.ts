jest.mock('../utils/logger', () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));
jest.mock('./e2eFixtures.units', () => ({ loadFixtureUnits: jest.fn() }));
jest.mock('./processBundleDeploy', () => ({ deployProcessBundle: jest.fn() }));
jest.mock('./operaton.service', () => ({
  operatonService: {
    latestProcessDeploymentName: jest.fn(),
    hasDeploymentNamed: jest.fn(),
    missingUntenantedDecisions: jest.fn(),
    deployDrd: jest.fn(),
  },
}));

import { config } from '../utils/config';
import logger from '../utils/logger';
import type { DecisionUnit, FixtureUnits, ProcessUnit } from './e2eFixtures.units';
import { loadFixtureUnits } from './e2eFixtures.units';
import { operatonService } from './operaton.service';
import { deployProcessBundle } from './processBundleDeploy';
import {
  checkFixtures,
  getFixtureSyncStatus,
  resetFixtureSyncForTests,
  startFixtureSync,
} from './e2eFixtures.sync';

const mockLoad = loadFixtureUnits as jest.Mock;
const mockBundle = deployProcessBundle as jest.Mock;
const mockLatest = operatonService.latestProcessDeploymentName as jest.Mock;
const mockHasNamed = operatonService.hasDeploymentNamed as jest.Mock;
const mockMissing = operatonService.missingUntenantedDecisions as jest.Mock;
const mockDrd = operatonService.deployDrd as jest.Mock;

const MINUTE = 60_000;

function decision(file: string, keys: string[]): DecisionUnit {
  return {
    kind: 'decision',
    file,
    keys,
    deploymentName: `e2e-fixtures:${file}:aaaaaaaaaaaa`,
    fingerprint: 'a'.repeat(64),
    xml: `<definitions id="${file}" />`,
    resourceName: file.split('/').pop() as string,
  };
}

function processUnit(key: string, tenant: string): ProcessUnit {
  const deploymentName = `e2e-fixtures:${key}:bbbbbbbbbbbb`;
  return {
    kind: 'process',
    key,
    tenant,
    deploymentName,
    fingerprint: 'b'.repeat(64),
    payload: {
      bpmnXml: `<process id="${key}" />`,
      deploymentName,
      forms: [],
      documents: [],
      subProcesses: [],
      organization: tenant,
    },
  };
}

let units: FixtureUnits;

beforeEach(() => {
  jest.resetAllMocks();
  resetFixtureSyncForTests();
  units = {
    decisions: [decision('flevoland/a.dmn', ['A']), decision('heusden/b.dmn', ['B1', 'B2'])],
    processes: [processUnit('P1', 'flevoland'), processUnit('P2', 'heusden')],
    externalKeys: ['zorgtoeslag_resultaat'],
  };
  mockLoad.mockImplementation(() => units);
  // Everything in step by default.
  mockLatest.mockImplementation(
    async (key: string) => units.processes.find((p) => p.key === key)?.deploymentName ?? null
  );
  mockHasNamed.mockResolvedValue(true);
  mockMissing.mockResolvedValue([]);
  mockDrd.mockResolvedValue({ deploymentId: 'drd-1' });
  mockBundle.mockResolvedValue({
    deploymentId: 'bundle-1',
    resourceCount: 1,
    bundleRecorded: true,
  });
  config.operaton.baseUrl = 'https://e/engine-rest';
  config.e2eFixtures.syncEngine = '';
});

describe('startFixtureSync', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  test('is off when E2E_FIXTURES_SYNC is unset and calls nothing', async () => {
    startFixtureSync();
    await jest.advanceTimersByTimeAsync(20 * MINUTE);

    expect(getFixtureSyncStatus()).toEqual({
      state: 'off',
      checkedAt: null,
      deployed: [],
      problems: [],
    });
    expect(mockLoad).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  test('runs when the setting equals OPERATON_BASE_URL apart from a trailing slash', async () => {
    config.e2eFixtures.syncEngine = 'https://e/engine-rest/';

    startFixtureSync();
    await jest.advanceTimersByTimeAsync(0);

    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(mockLoad).toHaveBeenCalledWith(config.e2eFixtures.root);
    expect(getFixtureSyncStatus().state).toBe('in-sync');
  });

  test('a check that throws at start-up or on the interval is logged, not an unhandled rejection', async () => {
    config.e2eFixtures.syncEngine = 'https://e/engine-rest';
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      // The summary log runs after the check itself; make it throw at start-up
      // and again on the first interval tick.
      (logger.info as jest.Mock).mockImplementation((message: string) => {
        if (message.includes('check finished')) throw new Error('logger broke');
      });

      startFixtureSync();
      await jest.advanceTimersByTimeAsync(0);
      expect(logger.error).toHaveBeenCalledWith('[E2E fixtures] check crashed', {
        error: 'logger broke',
      });

      await jest.advanceTimersByTimeAsync(15 * MINUTE);
      expect(mockLoad).toHaveBeenCalledTimes(2);
      // The running flag was cleared, so the tick ran a full check again.
      expect(logger.error).toHaveBeenCalledTimes(2);
    } finally {
      process.off('unhandledRejection', unhandled);
    }
    expect(unhandled).not.toHaveBeenCalled();
  });

  test('checks again every 15 minutes', async () => {
    config.e2eFixtures.syncEngine = 'https://e/engine-rest';

    startFixtureSync();
    await jest.advanceTimersByTimeAsync(15 * MINUTE - 1);
    expect(mockLoad).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(1);
    expect(mockLoad).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(15 * MINUTE);
    expect(mockLoad).toHaveBeenCalledTimes(3);
  });

  test('a setting for another engine is failed, names both addresses and calls nothing', async () => {
    config.e2eFixtures.syncEngine = 'https://other';

    startFixtureSync();
    await jest.advanceTimersByTimeAsync(20 * MINUTE);

    const status = getFixtureSyncStatus();
    expect(status.state).toBe('failed');
    expect(status.problems).toHaveLength(1);
    expect(status.problems[0]).toContain('https://other');
    expect(status.problems[0]).toContain('https://e/engine-rest');
    expect(mockLoad).not.toHaveBeenCalled();
    expect(mockHasNamed).not.toHaveBeenCalled();
    expect(mockLatest).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('[E2E fixtures]'));
  });
});

describe('checkFixtures', () => {
  test('all in step: in-sync, nothing deployed, only reads', async () => {
    const status = await checkFixtures();

    expect(status.state).toBe('in-sync');
    expect(status.deployed).toEqual([]);
    expect(status.problems).toEqual([]);
    expect(status.checkedAt).toEqual(expect.any(String));
    expect(new Date(status.checkedAt as string).toISOString()).toBe(status.checkedAt);
    expect(mockDrd).not.toHaveBeenCalled();
    expect(mockBundle).not.toHaveBeenCalled();
    expect(mockLatest).toHaveBeenCalledWith('P1', 'flevoland');
    expect(mockLatest).toHaveBeenCalledWith('P2', 'heusden');
    expect(getFixtureSyncStatus()).toEqual(status);
    expect(logger.info).toHaveBeenCalledWith(expect.stringMatching(/^\[E2E fixtures\].*in-sync/), {
      deployed: [],
    });
  });

  test.each([
    ['an older hash', 'e2e-fixtures:P1:000000000000'],
    ['a hand-made name', 'Modeler deploy'],
    ['no definition at all', null],
  ])('a process whose latest deployment has %s is deployed', async (_label, latest) => {
    mockLatest.mockImplementation(async (key: string) =>
      key === 'P1' ? latest : units.processes[1].deploymentName
    );

    const status = await checkFixtures();

    expect(mockBundle).toHaveBeenCalledTimes(1);
    expect(mockBundle).toHaveBeenCalledWith(units.processes[0].payload);
    expect(mockBundle.mock.calls[0][0].deploymentName).toBe(units.processes[0].deploymentName);
    expect(status.deployed).toEqual(['P1']);
    expect(status.state).toBe('in-sync');
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('[E2E fixtures]'),
      expect.objectContaining({ unit: 'P1' })
    );
  });

  test('a recording failure after a process deploy is a warning, not a problem', async () => {
    mockLatest.mockResolvedValue(null);
    mockBundle.mockResolvedValue({
      deploymentId: 'bundle-1',
      resourceCount: 1,
      bundleRecorded: false,
      bundleRecordingError: 'no database',
    });

    const status = await checkFixtures();

    expect(status.state).toBe('in-sync');
    expect(status.deployed).toEqual(['P1', 'P2']);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('[E2E fixtures]'),
      expect.objectContaining({ unit: 'P1', error: 'no database' })
    );
  });

  test('a decision whose deployment exists is not deployed, even when a newer foreign version is latest', async () => {
    // Only hasDeploymentNamed and missingUntenantedDecisions decide; nothing
    // here asks which deployment holds the latest decision.
    const status = await checkFixtures();

    expect(mockHasNamed).toHaveBeenCalledWith(units.decisions[0].deploymentName);
    expect(mockMissing).toHaveBeenCalledWith(['A']);
    expect(mockMissing).toHaveBeenCalledWith(['B1', 'B2']);
    expect(mockDrd).not.toHaveBeenCalled();
    expect(status.state).toBe('in-sync');
  });

  test('a decision without its deployment is deployed untenanted', async () => {
    mockHasNamed.mockImplementation(
      async (name: string) => name !== units.decisions[0].deploymentName
    );

    const status = await checkFixtures();

    const unit = units.decisions[0];
    expect(mockDrd).toHaveBeenCalledTimes(1);
    expect(mockDrd).toHaveBeenCalledWith(unit.xml, unit.deploymentName, unit.resourceName);
    expect(mockDrd.mock.calls[0]).toHaveLength(3);
    expect(status.deployed).toEqual(['flevoland/a.dmn']);
    expect(status.state).toBe('in-sync');
  });

  test('a decision with a missing key is deployed', async () => {
    mockMissing.mockImplementation(async (keys: string[]) => (keys.includes('B2') ? ['B2'] : []));

    const status = await checkFixtures();

    const unit = units.decisions[1];
    expect(mockDrd).toHaveBeenCalledTimes(1);
    expect(mockDrd).toHaveBeenCalledWith(unit.xml, unit.deploymentName, unit.resourceName);
    expect(status.deployed).toEqual(['heusden/b.dmn']);
  });

  test('every decision deploy comes before every process deploy', async () => {
    mockHasNamed.mockResolvedValue(false);
    mockLatest.mockResolvedValue(null);

    const status = await checkFixtures();

    expect(mockDrd).toHaveBeenCalledTimes(2);
    expect(mockBundle).toHaveBeenCalledTimes(2);
    const lastDrd = Math.max(...mockDrd.mock.invocationCallOrder);
    const firstBundle = Math.min(...mockBundle.mock.invocationCallOrder);
    expect(lastDrd).toBeLessThan(firstBundle);
    expect(status.deployed).toEqual(['flevoland/a.dmn', 'heusden/b.dmn', 'P1', 'P2']);
  });

  test('a broken unit, a failing deploy and a failing read each add a problem; the rest still run', async () => {
    units.processes.push({
      kind: 'process',
      key: 'P3',
      tenant: 'toeslagen',
      deploymentName: 'e2e-fixtures:P3:cccccccccccc',
      fingerprint: 'c'.repeat(64),
      payload: null,
      problem: 'toeslagen/P3.bpmn references form x',
    });
    // P1 is out of step and its deploy fails; the first decision's read throws.
    mockLatest.mockImplementation(async (key: string) =>
      key === 'P1' ? null : units.processes[1].deploymentName
    );
    mockBundle.mockRejectedValue(new Error('engine said 500'));
    mockHasNamed.mockImplementation(async (name: string) => {
      if (name === units.decisions[0].deploymentName) throw new Error('socket hang up');
      return false;
    });

    const status = await checkFixtures();

    expect(status.state).toBe('failed');
    expect(status.problems).toHaveLength(3);
    expect(status.problems).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/flevoland\/a\.dmn.*socket hang up/),
        expect.stringMatching(/P1.*engine said 500/),
        expect.stringMatching(/P3.*toeslagen\/P3\.bpmn references form x/),
      ])
    );
    // The second decision still deployed after the first one's read failed.
    expect(status.deployed).toEqual(['heusden/b.dmn']);
    // P2 was still checked after P1 failed; P3 never reaches the engine.
    expect(mockLatest).toHaveBeenCalledWith('P2', 'heusden');
    expect(mockLatest).not.toHaveBeenCalledWith('P3', expect.anything());
    expect(mockBundle).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(3);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('[E2E fixtures]'));
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(/^\[E2E fixtures\].*3 problem/),
      {
        deployed: ['heusden/b.dmn'],
      }
    );
  });

  test('a missing external decision is failed, names its owner and is never deployed', async () => {
    mockMissing.mockImplementation(async (keys: string[]) =>
      keys.includes('zorgtoeslag_resultaat') ? ['zorgtoeslag_resultaat'] : []
    );

    const status = await checkFixtures();

    expect(status.state).toBe('failed');
    expect(status.problems).toHaveLength(1);
    expect(status.problems[0]).toContain('zorgtoeslag_resultaat');
    expect(status.problems[0]).toContain('ttl-editor');
    expect(mockMissing).toHaveBeenCalledWith(['zorgtoeslag_resultaat']);
    expect(mockDrd).not.toHaveBeenCalled();
  });

  test('a failing read of the external decisions is a problem', async () => {
    mockMissing.mockImplementation(async (keys: string[]) => {
      if (keys.includes('zorgtoeslag_resultaat')) throw new Error('timeout');
      return [];
    });

    const status = await checkFixtures();

    expect(status.state).toBe('failed');
    expect(status.problems).toEqual([expect.stringMatching(/zorgtoeslag_resultaat.*timeout/)]);
  });

  test('a long engine error is cut in the problem line', async () => {
    mockHasNamed.mockImplementation(async (name: string) => {
      if (name === units.decisions[0].deploymentName) throw new Error('x'.repeat(1000));
      return true;
    });

    const status = await checkFixtures();

    expect(status.problems).toHaveLength(1);
    expect(status.problems[0].startsWith('flevoland/a.dmn: ')).toBe(true);
    expect(status.problems[0].length).toBeLessThanOrEqual('flevoland/a.dmn: '.length + 301);
    expect(status.problems[0].endsWith('…')).toBe(true);
  });

  test('no external decisions means no external read', async () => {
    units.externalKeys = [];

    await checkFixtures();

    expect(mockMissing).toHaveBeenCalledTimes(2);
  });

  test('fixtures that cannot be loaded are failed with the message', async () => {
    mockLoad.mockImplementation(() => {
      throw new Error('Cannot read /x/manifest.json: ENOENT');
    });

    const status = await checkFixtures();

    expect(status.state).toBe('failed');
    expect(status.deployed).toEqual([]);
    expect(status.problems).toEqual([
      'e2e-fixtures could not be read: Cannot read /x/manifest.json: ENOENT',
    ]);
    expect(status.checkedAt).toEqual(expect.any(String));
    expect(mockHasNamed).not.toHaveBeenCalled();
  });

  test('two concurrent checks read the engine once; the status says checking meanwhile', async () => {
    units = { decisions: [decision('flevoland/a.dmn', ['A'])], processes: [], externalKeys: [] };
    let release!: (value: boolean) => void;
    mockHasNamed.mockImplementation(() => new Promise<boolean>((resolve) => (release = resolve)));

    const first = checkFixtures();
    const second = await checkFixtures();
    expect(second.state).toBe('checking');
    expect(getFixtureSyncStatus().state).toBe('checking');

    release(true);
    const done = await first;

    expect(done.state).toBe('in-sync');
    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(mockHasNamed).toHaveBeenCalledTimes(1);
  });

  test('during a check the previous results stay until it finishes', async () => {
    mockLatest.mockResolvedValue(null);
    await checkFixtures();
    expect(getFixtureSyncStatus().deployed).toEqual(['P1', 'P2']);
    const previousCheckedAt = getFixtureSyncStatus().checkedAt;

    let release!: (value: boolean) => void;
    mockHasNamed.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (release = resolve))
    );
    mockLatest.mockImplementation(
      async (key: string) => units.processes.find((p) => p.key === key)?.deploymentName ?? null
    );
    const running = checkFixtures();

    expect(getFixtureSyncStatus()).toEqual({
      state: 'checking',
      checkedAt: previousCheckedAt,
      deployed: ['P1', 'P2'],
      problems: [],
    });

    release(true);
    const status = await running;
    expect(status.deployed).toEqual([]);
    expect(status.state).toBe('in-sync');
  });

  test('a returned status cannot change the module state', async () => {
    const status = await checkFixtures();
    status.problems.push('tampered');
    status.deployed.push('tampered');

    expect(getFixtureSyncStatus().problems).toEqual([]);
    expect(getFixtureSyncStatus().deployed).toEqual([]);
  });
});
