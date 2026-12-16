import { expect, test, type Page } from '@playwright/test';

// The run's own made-up TriplyDB (BACKEND_ENV in playwright.config.ts). The
// read target is built from its settings, and nothing in the run can reach it.
const BASE = 'https://api.triplydb.invalid';
const ACCOUNT = 'e2e-account';
const sparql = (dataset: string) =>
  `${BASE}/datasets/${ACCOUNT}/${dataset}/services/${dataset}/sparql`;
const DMN_DISCOVERY = sparql('DMN-discovery');
const RONL = sparql('RONL');
const FACTS = sparql('facts');

const NOTICE =
  'The backend has no TriplyDB configured, so there are no preset endpoints. You can still add one.';

// The header input is the endpoint in use; the presets are listed in the
// settings panel, which the Settings button opens.
const endpointInput = (page: Page) => page.getByPlaceholder('Select or type endpoint URL');
const openSettings = (page: Page) => page.getByTitle('Settings', { exact: true }).click();

test("the backend's read target is built from its settings", async ({ request }) => {
  const response = await request.get('http://localhost:3101/v1/triplydb/read-target');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({
    baseUrl: BASE,
    account: ACCOUNT,
    endpoints: { dmnDiscovery: DMN_DISCOVERY, ronl: RONL, facts: FACTS },
  });
});

test("the explorer offers the backend's TriplyDB endpoints", async ({ page }) => {
  await page.goto('/');
  await expect(endpointInput(page)).toHaveValue(DMN_DISCOVERY);

  // The header picker's suggestions: a <datalist> of the presets.
  const options = page.locator('#endpoint-options option');
  await expect(options.and(page.locator(`[value="${DMN_DISCOVERY}"]`))).toHaveText('DMN Discovery');
  await expect(options.and(page.locator(`[value="${RONL}"]`))).toHaveText('RONL');

  // The settings panel lists them by name and URL. The names also appear in
  // the hidden <option>s above, so only the panel's own elements are matched.
  await openSettings(page);
  const panelText = (text: string) =>
    page.getByText(text, { exact: true }).and(page.locator(':not(option)'));
  await expect(panelText('DMN Discovery')).toBeVisible();
  await expect(panelText(DMN_DISCOVERY)).toBeVisible();
  await expect(panelText('RONL')).toBeVisible();
  await expect(panelText(RONL)).toBeVisible();
  await expect(page.getByText(NOTICE, { exact: true })).toHaveCount(0);
});

test("Reset defaults brings the backend's endpoints back", async ({ page }) => {
  await page.goto('/');
  await endpointInput(page).fill('https://elsewhere.invalid/sparql');
  await openSettings(page);

  // Reset Defaults asks first (window.confirm).
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Reset Defaults' }).click();

  await expect(endpointInput(page)).toHaveValue(DMN_DISCOVERY);
  await expect(page.getByText(RONL, { exact: true })).toBeVisible();
});

test('without a TriplyDB the explorer still starts and says why', async ({ page }) => {
  await page.route('**/v1/triplydb/read-target', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/problem+json',
      body: JSON.stringify({ title: 'TriplyDB not configured', status: 503 }),
    })
  );
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Linked Data Explorer' })).toBeVisible();
  await expect(endpointInput(page)).toHaveValue('');

  await openSettings(page);
  await expect(page.getByRole('note').filter({ hasText: NOTICE })).toBeVisible();
  await expect(page.getByText(ACCOUNT)).toHaveCount(0);
});
