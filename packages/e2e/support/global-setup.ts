import { checkOperaton, operatonCredentials, operatonUrl } from './operaton.ts';

/** Before any journey: the engine must be up and accept the run (#424). */
export default async function globalSetup(): Promise<void> {
  await checkOperaton(operatonUrl(process.env), operatonCredentials(process.env));
}
