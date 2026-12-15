/// <reference types="vite/client" />

interface ImportMetaEnv {
  // Commit SHA of the build, injected by the deploy workflows. Absent locally.
  readonly VITE_BUILD_SHA?: string;
  // GitHub Actions run number, injected by the deploy workflows. Absent locally.
  readonly VITE_BUILD_RUN?: string;
  // Add more env variables here as needed
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** The settings config.js sets before the app starts; see src/config.ts. */
interface Window {
  __LDE_CONFIG__?: Readonly<import('./config').LdeConfig>;
}
