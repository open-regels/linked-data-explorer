// The stack action's bounded wait (#425). A backend that dies at start-up
// (a refused setting, migrateOrExit) must fail the wait at once, not after
// its whole bound: WAIT_PID names the process to watch.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const SCRIPT = fileURLToPath(
  new URL('../../../.github/actions/lde-stack/wait-for.sh', import.meta.url)
);

function run(args: string[], env: Record<string, string> = {}) {
  const started = Date.now();
  const r = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  return {
    status: r.status,
    out: `${r.stdout}${r.stderr}`,
    seconds: (Date.now() - started) / 1000,
  };
}

test('a check that passes ends the wait', () => {
  const r = run(['Thing', '10', '-', 'true']);
  assert.equal(r.status, 0);
  assert.match(r.out, /Thing is ready/);
});

test('a check that never passes fails at its bound, naming the service', () => {
  const r = run(['Thing', '3', '-', 'false']);
  assert.equal(r.status, 1);
  assert.match(r.out, /Thing did not become ready within 3 s/);
  assert.ok(r.seconds < 8, `took ${r.seconds} s`);
});

test('a watched process that has exited fails the wait at once', async () => {
  const child = spawn(process.execPath, ['-e', '0']);
  await new Promise((resolve) => child.on('exit', resolve));
  const r = run(['The LDE backend', '60', '-', 'false'], { WAIT_PID: String(child.pid) });
  assert.equal(r.status, 1);
  assert.match(r.out, /The LDE backend exited before it became ready/);
  assert.ok(r.seconds < 8, `took ${r.seconds} s`);
});
