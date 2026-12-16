// Declarations for cspPolicy.mjs, the policy shared by vite/cspPlugin.ts and
// serve-headers.mjs.

export interface CspConfig {
  globalHeaders: Record<string, string>;
}

export function buildCspConfig(apiBaseUrl: string, keycloakUrl?: string): CspConfig;
