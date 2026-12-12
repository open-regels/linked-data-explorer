// Run with: node scripts/wait-for-fixtures.test.mjs
import assert from 'node:assert/strict';

import { judge, timeoutReason } from './wait-for-fixtures.mjs';

const SHA = 'abc123';
const body = (state, checkedAt = '2026-12-09T10:00:00Z', sha = SHA) => ({
  build: { sha },
  e2eFixtures: { state, checkedAt, deployed: [], problems: [] },
});

assert.equal(judge(body('in-sync'), SHA), 'ok');
assert.equal(judge(body('failed'), SHA), 'fail');
// An engine mismatch fails without a check having run.
assert.equal(judge(body('failed', null), SHA), 'fail');
assert.equal(judge(body('off', null), SHA), 'off');

// Still the previous build, or not yet the answer.
assert.equal(judge(body('in-sync', undefined, 'other'), SHA), 'wait');
assert.equal(judge(body('failed', undefined, 'other'), SHA), 'wait');
assert.equal(judge({ e2eFixtures: body('in-sync').e2eFixtures }, SHA), 'wait');
assert.equal(judge(body('checking'), SHA), 'wait');
assert.equal(judge(body('in-sync', null), SHA), 'wait');
// A build that predates the field.
assert.equal(judge({ build: { sha: SHA } }, SHA), 'wait');

// Unreadable.
for (const bad of [undefined, null, '', 'html', 42, [], {}]) {
  assert.equal(judge(bad, SHA), 'wait');
}

// Time-out reasons.
assert.match(timeoutReason(body('in-sync', undefined, 'other'), SHA), /never answered.*other/);
assert.match(timeoutReason(undefined, SHA), /never answered.*unreadable/);
assert.match(timeoutReason(body('checking', null), SHA), /did not finish within 5 minutes/);
assert.match(timeoutReason(body('in-sync', null), SHA), /did not finish within 5 minutes/);

console.log('wait-for-fixtures: ok');
