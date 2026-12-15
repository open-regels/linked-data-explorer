import { expect, test } from '@playwright/test';
import { fixture } from '../support/fixtures';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByTitle('DMN Validator', { exact: true }).click();
});

test('a valid DMN shows as valid', async ({ page }) => {
  await page.locator('input[type="file"][accept=".dmn,.xml"]').setInputFiles(fixture('valid.dmn'));
  await page.getByRole('button', { name: 'Validate all' }).click();
  await expect(page.getByText('All checks passed', { exact: true })).toBeVisible();
  await expect(page.getByText('Valid', { exact: true })).toBeVisible();
});

test('an invalid DMN shows its finding', async ({ page }) => {
  await page
    .locator('input[type="file"][accept=".dmn,.xml"]')
    .setInputFiles(fixture('invalid-hit-policy.dmn'));
  await page.getByRole('button', { name: 'Validate all' }).click();
  await expect(page.getByText('Invalid', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Business Rules/ }).click();
  await expect(page.getByText('BIZ-001', { exact: true })).toBeVisible();
  await expect(page.getByText(/hitPolicy "SOMETIMES" is not valid/)).toBeVisible();
});
