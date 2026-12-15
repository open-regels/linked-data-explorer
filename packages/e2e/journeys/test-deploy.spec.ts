import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { fixture } from '../support/fixtures';

// The anonymous test deploy (#163), end to end against the run's own engine
// (#424): signed out, a DMN deploys to tenant TestOnly and evaluates there, and
// only there. API-level: no signed-out LDE screen deploys; the TTL editor's
// "Test deploy" is the caller (ttl-editor#305).
const BACKEND = 'http://127.0.0.1:3101';
const KEY = 'E2E_TestDeploy_Check';

test('signed out, a DMN deploys to TestOnly and evaluates there', async ({ request }) => {
  const options = await request.get(`${BACKEND}/v1/dmns/deploy/options`);
  expect((await options.json()).data.testDeploy).toEqual({
    enabled: true,
    tenantId: 'TestOnly',
    ttlHours: 48,
  });

  const deploy = await request.post(`${BACKEND}/v1/dmns/deploy`, {
    data: {
      xml: readFileSync(fixture('test-deploy.dmn'), 'utf8'),
      deploymentName: 'e2e-test-deploy',
      filename: 'test-deploy.dmn',
    },
  });
  // The body is the message: a refusal (the key deployed outside TestOnly, the
  // hourly limit) is a problem+json that says which.
  expect(deploy.status(), await deploy.text()).toBe(200);
  expect((await deploy.json()).data.deploymentId).toEqual(expect.any(String));

  const evaluate = (leeftijd: number, query = '?tenantId=TestOnly') =>
    request.post(`${BACKEND}/v1/dmns/evaluate/${KEY}${query}`, {
      data: { variables: { leeftijd: { value: leeftijd, type: 'Integer' } } },
    });

  for (const [leeftijd, categorie] of [
    [17, 'minderjarig'],
    [18, 'minderjarig'],
  ] as const) {
    const res = await evaluate(leeftijd);
    expect(res.status(), await res.text()).toBe(200);
    expect(await res.json()).toEqual([
      { categorie: { value: categorie, type: 'String', valueInfo: {} } },
    ]);
  }

  // The test copy does not answer an untenanted evaluate: a published link
  // can never reach it. The exact refusal, not any non-200: an engine or
  // backend failing at that moment must not count as proof of isolation.
  // Operaton answers 404 when no untenanted definition has the key.
  const untenanted = await evaluate(18, '');
  const refusal = await untenanted.text();
  expect(untenanted.status(), refusal).toBe(404);
  expect(JSON.parse(refusal), refusal).toMatchObject({ type: 'RestException' });
  expect(refusal).toContain(KEY);
});
