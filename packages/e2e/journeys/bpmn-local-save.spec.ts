import { expect, test } from '@playwright/test';

// Signed out, the modeler keeps a save in this browser, whether or not the
// backend has a database (the run has one since #424, part 3). Each test gets a
// fresh browser context, so nothing is stored when it starts.
const NAME = 'E2E start';

test('a change to a process survives a reload', async ({ page }) => {
  await page.goto('/');
  await page.getByTitle('BPMN Modeler', { exact: true }).click();
  await expect(page.getByText(NAME, { exact: true })).toHaveCount(0);

  // A fresh browser seeds the example processes, then selects the first one
  // even when a process was created meanwhile (it reads the active process
  // from the first render, #428). Wait for the seed before creating.
  await expect(page.getByText('AWB Generic Process (Example)').first()).toBeVisible();
  await page.getByTitle('Create New Process').click();
  // The canvas has no roles; bpmn-js marks each shape with its element id.
  await page.locator('.djs-element[data-element-id="StartEvent_1"]').click();
  // The bpmn-js properties panel keeps the name under its collapsed General group.
  await page.getByText('General', { exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill(NAME);

  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(save).toBeDisabled();

  await page.reload();
  await page.getByText('New Process', { exact: true }).first().click();
  await expect(page.locator('.djs-element[data-element-id="StartEvent_1"]')).toBeVisible();
  await expect(page.getByText(NAME, { exact: true })).toBeVisible();
});
