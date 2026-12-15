import { expect, test } from '@playwright/test';
import { keycloakCredentials } from '../support/keycloak';

// Locally this journey uses the owner's real lde-e2e credentials, and a trace
// keeps what it typed and sent: none outside CI (support/traces.test.ts).
test.use({ trace: process.env.CI ? 'retain-on-failure' : 'off' });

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

  // The global setup has already checked that the client accepts this run's
  // app as a redirect: RBA's login theme shows no recognisable error text.
  const loginForm = popup.locator('#username');
  await expect(loginForm).toBeVisible();

  await loginForm.fill(username);
  await popup.locator('#password').fill(password);
  await popup.locator('#kc-login').click();

  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  expect(
    await page.getByText('View only', { exact: true }).isVisible(),
    `${username} is signed in without the realm role lde-author`
  ).toBe(false);
});
