import { expect, test } from '@playwright/test';
import { e2eToken, keycloakCredentials, keycloakUrl } from '../support/keycloak';

// Locally this journey uses the owner's real lde-e2e credentials, and a trace
// keeps what it typed and sent: none outside CI (support/traces.test.ts).
test.use({ trace: process.env.CI ? 'retain-on-failure' : 'off' });

// Forms and document templates in the shared library (#424, part 3), through
// the API: their screens sit behind deploy flows. An author saves, lists and
// deletes; without a token the save is refused.
const BACKEND = 'http://localhost:3101';

function bodies(stamp: number): Record<'forms' | 'documents', Record<string, unknown>> {
  const at = new Date().toISOString();
  return {
    forms: {
      id: `e2e-form-${stamp}`,
      name: `E2E form ${stamp}`,
      schema: { components: [] },
      createdAt: at,
      updatedAt: at,
    },
    documents: {
      id: `e2e-document-${stamp}`,
      name: `E2E document ${stamp}`,
      schemaVersion: 1,
      zones: {},
      bindings: [],
      assets: [],
      createdAt: at,
      updatedAt: at,
    },
  };
}

for (const kind of ['forms', 'documents'] as const) {
  test(`an author saves, lists and deletes ${kind}`, async ({ request }) => {
    const token = await e2eToken(keycloakUrl(process.env), keycloakCredentials(process.env));
    const auth = { authorization: `Bearer ${token}` };
    const body = bodies(Date.now())[kind];
    const url = `${BACKEND}/v1/assets/${kind}`;
    const listed = async () =>
      ((await (await request.get(url)).json()).data as { id: string }[]).some(
        (a) => a.id === body.id
      );

    const anonymous = await request.post(url, { data: body });
    expect(anonymous.status(), await anonymous.text()).toBe(401);

    try {
      const saved = await request.post(url, { headers: auth, data: body });
      expect(saved.status(), await saved.text()).toBe(200);
      expect(await listed()).toBe(true);
    } finally {
      const deleted = await request.delete(`${url}/${body.id}`, { headers: auth });
      expect(deleted.status(), await deleted.text()).toBe(200);
    }
    expect(await listed()).toBe(false);
  });
}
