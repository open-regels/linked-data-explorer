import { expect, test } from '@playwright/test';
import { keepSelected, openModeler } from '../support/modeler';

// Signed out, the modeler keeps a save in this browser, whether or not the
// backend has a database (the run has one since #424, part 3). Each test gets a
// fresh browser context, so nothing is stored when it starts.
const NAME = 'E2E start';

test('a change to a process survives a reload', async ({ page }) => {
  await page.goto('/');
  await openModeler(page);
  await expect(page.getByText(NAME, { exact: true })).toHaveCount(0);

  await page.getByTitle('Create New Process').click();
  const start = page.locator('.djs-element[data-element-id="StartEvent_1"]');
  await keepSelected(page, 'New Process');
  // The canvas has no roles; bpmn-js marks each shape with its element id.
  await start.click();
  // The bpmn-js properties panel keeps the name under its collapsed General group.
  await page.getByText('General', { exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill(NAME);

  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(save).toBeDisabled();

  await page.reload();
  await keepSelected(page, 'New Process');
  await expect(start).toBeVisible();
  await expect(page.getByText(NAME, { exact: true })).toBeVisible();
});
