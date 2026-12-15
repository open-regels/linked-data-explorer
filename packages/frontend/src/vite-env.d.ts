/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_BACKEND_URL: string;
  // Base URL of the CPSV Editor, used for the DSO → DMN publish handoff deep-link.
  readonly VITE_CPSV_EDITOR_URL: string;
  // Keycloak serving realm ronl, for sign-in (#163).
  readonly VITE_KEYCLOAK_URL: string;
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
