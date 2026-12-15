import { expect, type Page } from '@playwright/test';

const LIBRARY = 'http://localhost:3101/v1/assets/bpmn';

/**
 * Opens the BPMN Modeler and waits for it to load the library from the
 * backend (BpmnService.hydrateFromServer), then for the list to show a
 * process. Signed in, the list holds the library's processes, grouped by
 * organisation; a fresh browser's seeded examples need not be among them.
 */
export async function openModeler(page: Page): Promise<void> {
  const library = page.waitForResponse(
    (res) => res.request().method() === 'GET' && res.url() === LIBRARY
  );
  await page.getByTitle('BPMN Modeler', { exact: true }).click();
  expect((await library).status()).toBe(200);
  await expect(page.getByRole('heading', { level: 3 }).first()).toBeVisible();
}

/**
 * Chooses the process named `name` until its card is the active one (the list
 * marks it bg-blue-50). A fresh browser selects its first process once its
 * examples are seeded and the library has loaded, even when another was
 * chosen meanwhile (#428); with a database the library load returns
 * processes, which makes that reachable after a create, a click or a reload.
 */
export async function keepSelected(page: Page, name: string): Promise<void> {
  const heading = page.getByRole('heading', { name, exact: true, level: 3 });
  const active = page.locator('div.bg-blue-50', { has: heading });
  await expect(async () => {
    await heading.last().click();
    await expect(active).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}
