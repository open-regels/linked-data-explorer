// packages/frontend/vite/renamedSettings.ts
//
// VITE_API_BASE_URL was renamed to VITE_BACKEND_URL with no alias. A developer's
// own .env.*.local (or the process environment) that still sets the old name
// would otherwise be ignored without a word, because .env.development supplies
// VITE_BACKEND_URL. Refuse instead, and say what to do. The value is not echoed.

export function assertNoRenamedSettings(env: Record<string, string | undefined>): void {
  if (env.VITE_API_BASE_URL) {
    throw new Error(
      'VITE_API_BASE_URL was renamed to VITE_BACKEND_URL: rename it in your .env.*.local (or environment)'
    );
  }
}
