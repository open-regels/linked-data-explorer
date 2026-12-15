import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { fixture } from '../support/fixtures';
import { e2eToken, keycloakCredentials, keycloakUrl } from '../support/keycloak';

// Locally this journey uses the owner's real lde-e2e credentials, and a trace
// keeps what it typed and sent: none outside CI (support/traces.test.ts).
test.use({ trace: process.env.CI ? 'retain-on-failure' : 'off' });

// An author's deploy (#424, part 2): signed in as lde-e2e (a token by the
// password grant, as e2e:deploy-fixtures gets one), a DMN deploys untenanted
// and evaluates there. Its own key, never the test deploy's: an untenanted
// copy of that one would make every later test deploy of it refused.
const BACKEND = 'http://localhost:3101';
const KEY = 'E2E_AuthorDeploy_Check';

test('as an author, a DMN deploys untenanted and evaluates', async ({ request }) => {
  const token = await e2eToken(keycloakUrl(process.env), keycloakCredentials(process.env));

  const deploy = await request.post(`${BACKEND}/v1/dmns/deploy`, {
    headers: { authorization: `Bearer ${token}` },
    data: {
      xml: readFileSync(fixture('author-deploy.dmn'), 'utf8'),
      deploymentName: 'e2e-author-deploy',
      filename: 'author-deploy.dmn',
    },
  });
  expect(deploy.status(), await deploy.text()).toBe(200);
  expect((await deploy.json()).data.deploymentId).toEqual(expect.any(String));

  for (const [inkomen, toeslag] of [
    [29999, true],
    [30000, false],
  ] as const) {
    const res = await request.post(`${BACKEND}/v1/dmns/evaluate/${KEY}`, {
      data: { variables: { inkomen: { value: inkomen, type: 'Integer' } } },
    });
    expect(res.status(), await res.text()).toBe(200);
    expect(await res.json()).toEqual([
      { toeslag: { value: toeslag, type: 'Boolean', valueInfo: {} } },
    ]);
  }
});
