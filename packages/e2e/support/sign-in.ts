import { expect, type Page } from '@playwright/test';
import { keycloakCredentials } from './keycloak.ts';

/**
 * Signs in as lde-e2e through "Medewerker" in the popup the app opens (#424).
 * Locally the RBA stack's Keycloak shows its own login theme, which hides the
 * __medewerker__ hint; in CI Keycloak's stock page prefills it as the
 * username. Filling the username works on both. The global setup has already
 * checked that the client accepts this run's app as a redirect. Ends when the
 * app shows "Sign out".
 */
export async function signIn(page: Page): Promise<void> {
  const { username, password } = keycloakCredentials(process.env);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('menuitem', { name: 'Medewerker' }).click(),
  ]);
  await popup.waitForLoadState();
  const loginForm = popup.locator('#username');
  await expect(loginForm).toBeVisible();
  await loginForm.fill(username);
  await popup.locator('#password').fill(password);
  await popup.locator('#kc-login').click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}
