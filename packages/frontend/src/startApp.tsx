import React from 'react';
import ReactDOM from 'react-dom/client';

import App from './App';
import { ConfigMissingError, getConfig, notConfiguredMessage } from './config';
import { loadReadTarget } from './readTarget';
import { initAuth } from './services/auth';

/**
 * Starts the explorer in `rootElement`, or, when it is not configured (no
 * /config.js, or a required setting missing), shows one sentence saying so
 * instead: no sign-in, and no explorer pointed nowhere.
 */
export async function startApp(rootElement: HTMLElement): Promise<void> {
  const root = ReactDOM.createRoot(rootElement);
  try {
    getConfig();
  } catch (error) {
    if (!(error instanceof ConfigMissingError)) throw error;
    root.render(<p role="alert">{notConfiguredMessage(error)}</p>);
    return;
  }

  // The TriplyDB instance the backend reads from and publishes to; the presets
  // follow it. A failure leaves the explorer without presets, not without a page.
  await loadReadTarget();

  // #163: once per page load, resolve a returning sign-in; the app renders
  // signed out meanwhile, and a first-time visitor is never sent to Keycloak.
  void initAuth();

  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
