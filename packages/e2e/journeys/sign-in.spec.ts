import { expect, test } from '@playwright/test';
import { keycloakCredentials } from '../support/keycloak';
import { signIn } from '../support/sign-in';

// Locally this journey uses the owner's real lde-e2e credentials, and a trace
// keeps what it typed and sent: none outside CI (support/traces.test.ts).
test.use({ trace: process.env.CI ? 'retain-on-failure' : 'off' });

// Sign-in through "Medewerker" (#424, part 2); the steps are support/sign-in.ts.
test('signed in through Medewerker, the app shows an author', async ({ page }) => {
  const { username } = keycloakCredentials(process.env);
  await page.goto('/');
  await signIn(page);
  expect(
    await page.getByText('View only', { exact: true }).isVisible(),
    `${username} is signed in without the realm role lde-author`
  ).toBe(false);
});
