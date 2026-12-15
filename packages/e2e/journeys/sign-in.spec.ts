import { expect, test } from '@playwright/test';
import { keycloakCredentials } from '../support/keycloak';

// Sign-in through "Medewerker" (#424, part 2), in the popup the app opens.
// Locally the RBA stack's Keycloak shows its own login theme, which hides the
// __medewerker__ hint; in CI Keycloak's stock page prefills it as the
// username. Filling the username works on both.
test('signed in through Medewerker, the app shows an author', async ({ page }) => {
  const { username, password } = keycloakCredentials(process.env);

  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('menuitem', { name: 'Medewerker' }).click(),
  ]);
  await popup.waitForLoadState();

  // A client without this run's origin shows Keycloak's error page, not a form.
  const loginForm = popup.locator('#username');
  const redirectRefused = popup.getByText('Invalid parameter: redirect_uri');
  await expect(loginForm.or(redirectRefused)).toBeVisible();
  expect(
    await redirectRefused.isVisible(),
    'Keycloak refused http://localhost:4173 as a redirect: add it to the client ' +
      'linked-data-explorer (packages/e2e/README.md, "Signing in")'
  ).toBe(false);

  await loginForm.fill(username);
  await popup.locator('#password').fill(password);
  await popup.locator('#kc-login').click();

  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  expect(
    await page.getByText('View only', { exact: true }).isVisible(),
    `${username} is signed in without the realm role lde-author`
  ).toBe(false);
});
