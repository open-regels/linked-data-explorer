import { fileURLToPath } from 'node:url';

/** Absolute path of a pinned fixture in packages/e2e/fixtures. */
export function fixture(name: string): string {
  return fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
}
