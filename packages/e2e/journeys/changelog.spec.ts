import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const changelog = JSON.parse(
  readFileSync(new URL('../../frontend/src/changelog.json', import.meta.url), 'utf8')
) as { versions: { version: string }[] };

test('the changelog shows the first entry of changelog.json', async ({ page }) => {
  const first = changelog.versions[0].version;
  await page.goto('/');
  await page.getByTitle('Changelog', { exact: true }).click();
  await expect(page.getByText(`v${first}`, { exact: true })).toBeVisible();
});
