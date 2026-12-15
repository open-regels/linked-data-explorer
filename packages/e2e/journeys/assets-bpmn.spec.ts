import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { e2eToken, keycloakCredentials, keycloakUrl } from '../support/keycloak';
import { signIn } from '../support/sign-in';

// Locally this journey uses the owner's real lde-e2e credentials, and a trace
// keeps what it typed and sent: none outside CI (support/traces.test.ts).
test.use({ trace: process.env.CI ? 'retain-on-failure' : 'off' });

// The shared library (#424, part 3): signed in, a process saved in the Modeler
// is stored by the backend, loads in another browser, and deletes.
const BACKEND = 'http://localhost:3101';
const START = 'E2E library start';

type Stored = { id: string; name: string };

async function stored(request: APIRequestContext): Promise<Stored[]> {
  const res = await request.get(`${BACKEND}/v1/assets/bpmn`);
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()).data as Stored[];
}

// Opens the Modeler and waits for it to load the library from the backend
// (BpmnService.hydrateFromServer), so a process created next is not replaced
// by that load. Signed in, the list holds the library's processes, grouped by
// organisation; a fresh browser's seeded examples need not be among them.
async function openModeler(page: Page): Promise<void> {
  const library = page.waitForResponse(
    (res) => res.request().method() === 'GET' && res.url() === `${BACKEND}/v1/assets/bpmn`
  );
  await page.getByTitle('BPMN Modeler', { exact: true }).click();
  expect((await library).status()).toBe(200);
  await expect(page.getByRole('heading', { level: 3 }).first()).toBeVisible();
}

test('signed in, a process is saved to the shared library, loads and deletes', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  const name = `E2E library ${Date.now()}`;
  const token = await e2eToken(keycloakUrl(process.env), keycloakCredentials(process.env));
  const auth = { authorization: `Bearer ${token}` };

  await test.step('clear what an earlier failed run left behind', async () => {
    // The Modeler stores a new process as soon as it is created, as "New
    // Process", so a run that failed before the rename leaves one under that
    // name. The fixture bundle's processes are named by their process keys,
    // which have no space, so neither test matches them.
    for (const p of await stored(request)) {
      if (p.name.startsWith('E2E ') || p.name === 'New Process') {
        const res = await request.delete(`${BACKEND}/v1/assets/bpmn/${p.id}`, { headers: auth });
        expect(res.status(), await res.text()).toBe(200);
      }
    }
  });

  await test.step('save', async () => {
    await page.goto('/');
    await signIn(page);
    await openModeler(page);
    await page.getByTitle('Create New Process').click();
    // The name is edited in place: a double-click opens its text box.
    await page.getByText('New Process', { exact: true }).first().dblclick();
    const nameBox = page.locator('input[type="text"]:focus');
    await nameBox.fill(name);
    await nameBox.press('Enter');
    await expect(page.getByText(name, { exact: true })).toBeVisible();

    await page.locator('.djs-element[data-element-id="StartEvent_1"]').click();
    await page.getByText('General', { exact: true }).click();
    await page.getByLabel('Name', { exact: true }).fill(START);
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeEnabled();
    // The save of this version (it carries the start event's name): a refusal
    // fails here, with the server's answer, not at a later step.
    const stored200 = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        res.url() === `${BACKEND}/v1/assets/bpmn` &&
        (res.request().postData() ?? '').includes(START)
    );
    await save.click();
    const response = await stored200;
    expect(response.status(), await response.text()).toBe(200);
    await expect(save).toBeDisabled();

    // Nothing marked as kept in this browser only.
    await expect(page.getByText(/Saved in this browser|only in this browser/)).toHaveCount(0);
    await expect
      .poll(async () => (await stored(request)).filter((p) => p.name === name).length)
      .toBe(1);
  });

  await test.step('load in another browser, then delete', async () => {
    const other = await browser.newContext({ baseURL });
    const page2 = await other.newPage();
    try {
      await page2.goto('/');
      await signIn(page2);
      await openModeler(page2);
      // A fresh browser selects its first process once its examples are seeded,
      // even when another was chosen meanwhile (#428): choose ours until it stays.
      await expect(async () => {
        await page2.getByText(name, { exact: true }).click();
        await expect(page2.getByText(START, { exact: true })).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 15_000 });

      page2.once('dialog', (dialog) => void dialog.accept());
      // The innermost card holding the name: its ancestors match too, and come first.
      const card = page2
        .locator('div.rounded-lg', { has: page2.getByText(name, { exact: true }) })
        .last();
      await card.getByTitle('Delete', { exact: true }).click();
      await expect(page2.getByText(name, { exact: true })).toHaveCount(0);
      // The Modeler deletes on the server in the background.
      await expect
        .poll(async () => (await stored(request)).some((p) => p.name === name))
        .toBe(false);
    } finally {
      await other.close();
    }
  });
});
