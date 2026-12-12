// Waits until the backend that was just deployed reports its E2E fixtures in step.
//
// Usage: node scripts/wait-for-fixtures.mjs <health-url> <expected-sha>
//
// ACC's backend keeps its engine in step with e2e-fixtures/ itself and reports it
// on /v1/health as `e2eFixtures`. The previous build keeps answering while Azure
// starts the new one, so only an answer whose build.sha is the expected one counts.
// Exits 0 when in step; exits 1 when the sync is switched off (E2E_FIXTURES_SYNC
// unset), when it failed, or when it has not settled within five minutes.
import { pathToFileURL } from 'node:url';

const GIVE_UP_AFTER = 5 * 60_000;
const PAUSE = 15_000;
const CALL_TIMEOUT = 10_000;

/** 'ok', 'fail' or 'off' once the expected build has answered; otherwise 'wait'. */
export function judge(body, expectedSha) {
  if (!body || typeof body !== 'object') return 'wait';
  if (body.build?.sha !== expectedSha) return 'wait';
  const sync = body.e2eFixtures;
  if (!sync || typeof sync !== 'object') return 'wait';
  // A mismatch between the engine and its settings fails without running a check,
  // so `failed` counts even when checkedAt is still null.
  if (sync.state === 'failed') return 'fail';
  if (sync.state === 'off') return 'off';
  if (sync.state === 'in-sync' && sync.checkedAt) return 'ok';
  return 'wait';
}

/** Why the wait ended without an answer that says ok, off or failed. */
export function timeoutReason(lastBody, expectedSha) {
  const seen = lastBody?.build?.sha;
  if (seen !== expectedSha) {
    return `The deployed build never answered (last build.sha seen: ${seen ?? 'unreadable'}, expected ${expectedSha}).`;
  }
  return 'The first check of the E2E fixtures did not finish within 5 minutes.';
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main([url, expectedSha]) {
  if (!url || !expectedSha) {
    console.log('Usage: node scripts/wait-for-fixtures.mjs <health-url> <expected-sha>');
    return 1;
  }
  const start = Date.now();
  let body;
  let failed = false;
  for (let attempt = 1; ; attempt++) {
    body = undefined;
    try {
      body = await (await fetch(url, { signal: AbortSignal.timeout(CALL_TIMEOUT) })).json();
    } catch {
      // No usable answer: the app may be restarting.
    }
    const verdict = judge(body, expectedSha);
    console.log(
      `Attempt ${attempt}: build.sha ${body?.build?.sha ?? 'unreadable'}, ` +
        `e2eFixtures.state ${body?.e2eFixtures?.state ?? 'unreadable'}`
    );
    if (verdict === 'ok') {
      console.log(
        `E2E fixtures in step. Deployed: ${
          (Array.isArray(body.e2eFixtures.deployed) && body.e2eFixtures.deployed.join(', ')) ||
          'none'
        }`
      );
      return 0;
    }
    if (verdict === 'off') {
      console.log(
        "E2E_FIXTURES_SYNC is not set on the ACC backend App Service: ACC's engine is not kept in step with e2e-fixtures/. Set it to the value of OPERATON_BASE_URL."
      );
      return 1;
    }
    if (verdict === 'fail') {
      failed = true;
      break;
    }
    if (Date.now() - start + PAUSE >= GIVE_UP_AFTER) break;
    await sleep(PAUSE);
  }
  const problems = body?.e2eFixtures?.problems;
  console.log('E2E fixtures are not in step with the engine:');
  if (!failed) console.log(timeoutReason(body, expectedSha));
  for (const problem of Array.isArray(problems) ? problems : []) console.log(problem);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
