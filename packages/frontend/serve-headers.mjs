// The extra response headers of the lde-frontend container image, for
// scripts/serve.mjs's --headers option: the Content-Security-Policy and its
// companions, the same ones the Azure build writes to
// dist/staticwebapp.config.json (vite/cspPlugin.ts). serve.mjs calls this once
// at start-up with the runtime config it read from the environment, so
// connect-src admits the BACKEND_URL and KEYCLOAK_URL the container was given.
import { buildCspConfig } from './vite/cspPolicy.mjs';

/** @param {{ backendUrl: string, keycloakUrl?: string }} config */
export function headers(config) {
  return buildCspConfig(config.backendUrl, config.keycloakUrl).globalHeaders;
}
