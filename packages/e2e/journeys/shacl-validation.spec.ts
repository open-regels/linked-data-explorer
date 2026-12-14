import { expect, test } from '@playwright/test';
import { fixture } from '../support/fixtures';

// File-local mode, the view's default: shapes only, no published data.
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByTitle('SHACL Validator', { exact: true }).click();
});

test('a conforming TTL passes in file mode', async ({ page }) => {
  await page.locator('input[type="file"][accept=".ttl"]').setInputFiles(fixture('conforming.ttl'));
  await page.getByRole('button', { name: 'Validate all' }).click();
  await expect(page.getByText('Valid', { exact: true })).toBeVisible();
});

test('a non-conforming TTL shows its violation', async ({ page }) => {
  await page
    .locator('input[type="file"][accept=".ttl"]')
    .setInputFiles(fixture('non-conforming.ttl'));
  await page.getByRole('button', { name: 'Validate all' }).click();
  await expect(page.getByText('Invalid', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /RONL Custom/ }).click();
  await expect(
    page.getByText(/A public organisation must have at most one foaf:homepage/)
  ).toBeVisible();
});
