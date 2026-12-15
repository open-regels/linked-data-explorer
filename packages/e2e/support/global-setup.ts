import { checkKeycloak, keycloakCredentials, keycloakUrl } from './keycloak.ts';
import { checkOperaton, operatonCredentials, operatonUrl } from './operaton.ts';

/** Before any journey: the engine and Keycloak must be up and accept the run (#424). */
export default async function globalSetup(): Promise<void> {
  await checkOperaton(operatonUrl(process.env), operatonCredentials(process.env));
  await checkKeycloak(keycloakUrl(process.env), keycloakCredentials(process.env));
}
