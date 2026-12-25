// @vitest-environment jsdom
/**
 * Every module that reads an endpoint reads it when it is used, never at
 * import (Review Focus 2). startApp imports the app before it checks the
 * settings; a module that called getConfig() at import would throw there,
 * before the page could say which setting is missing.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const kc = vi.hoisted(() => ({ created: 0 }));

vi.mock('keycloak-js', () => ({
  default: class {
    constructor() {
      kc.created += 1;
    }
  },
}));

// bpmn-js ships ESM with extensionless imports, which Node cannot load outside
// a bundler; BpmnCanvas.test.tsx stubs it the same way. Neither reads a setting.
vi.mock('bpmn-js/lib/Modeler', () => ({ default: class {} }));
vi.mock('bpmn-js-properties-panel', () => ({
  BpmnPropertiesPanelModule: {},
  BpmnPropertiesProviderModule: {},
  CamundaPlatformPropertiesProviderModule: {},
}));

// The modules that used to read VITE_BACKEND_URL, VITE_KEYCLOAK_URL or
// VITE_CPSV_EDITOR_URL from the bundle, and those that read OPERATON_URL.
// Keyed by the file's path, as import.meta.glob names it below.
const READERS: Record<string, () => Promise<unknown>> = {
  './App.tsx': () => import('./App'),
  './components/BpmnModeler/BpmnCanvas.tsx': () => import('./components/BpmnModeler/BpmnCanvas'),
  './components/BpmnModeler/DmnTemplateSelector.tsx': () =>
    import('./components/BpmnModeler/DmnTemplateSelector'),
  './components/ChainBuilder/ChainBuilder.tsx': () =>
    import('./components/ChainBuilder/ChainBuilder'),
  './components/ChainBuilder/ChainComposer.tsx': () =>
    import('./components/ChainBuilder/ChainComposer'),
  './components/ChainBuilder/ChainConfig.tsx': () =>
    import('./components/ChainBuilder/ChainConfig'),
  './components/ChainBuilder/VendorModal.tsx': () =>
    import('./components/ChainBuilder/VendorModal'),
  './components/DsoExplorer/DsoExplorer.tsx': () => import('./components/DsoExplorer/DsoExplorer'),
  './components/RopaEditor/RopaRecordEditor.tsx': () =>
    import('./components/RopaEditor/RopaRecordEditor'),
  './readTarget.ts': () => import('./readTarget'),
  './services/assetService.ts': () => import('./services/assetService'),
  './services/auth.ts': () => import('./services/auth'),
  './services/bpmnService.ts': () => import('./services/bpmnService'),
  './services/deployTargetService.ts': () => import('./services/deployTargetService'),
  './services/documentService.ts': () => import('./services/documentService'),
  './services/dsoService.ts': () => import('./services/dsoService'),
  './services/formService.ts': () => import('./services/formService'),
  './services/ropaService.ts': () => import('./services/ropaService'),
  './services/sparqlService.ts': () => import('./services/sparqlService'),
  './services/templateService.ts': () => import('./services/templateService'),
  './utils/exportService.ts': () => import('./utils/exportService'),
  './utils/logoResolver.ts': () => import('./utils/logoResolver'),
};

let configured: Window['__LDE_CONFIG__'];

beforeEach(() => {
  configured = window.__LDE_CONFIG__;
  delete window.__LDE_CONFIG__;
  vi.resetModules();
  kc.created = 0;
});
afterEach(() => {
  window.__LDE_CONFIG__ = configured;
});

describe('importing a former reader without config.js', () => {
  // A cold import of App or BpmnCanvas pulls in bpmn-js and the whole app,
  // which takes longer than the default 5 seconds after resetModules.
  test.each(Object.keys(READERS))(
    '%s imports without throwing',
    async (name) => {
      await expect(READERS[name]()).resolves.toBeDefined();
    },
    30_000
  );

  test('creates no Keycloak instance', async () => {
    await READERS['./services/auth.ts']();
    expect(kc.created).toBe(0);
  });
});

// Every non-test source file that calls getConfig() is listed above, so a new
// reader cannot skip the import check; config.ts defines it, startApp.tsx runs
// the start-up check itself.
describe('READERS', () => {
  test('lists every module that calls getConfig()', () => {
    const sources = import.meta.glob<string>(
      ['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}', '!./test/**'],
      {
        query: '?raw',
        import: 'default',
        eager: true,
      }
    );
    const callers = Object.entries(sources)
      .filter(([, source]) => source.includes('getConfig('))
      .map(([path]) => path)
      .filter((path) => path !== './config.ts' && path !== './startApp.tsx')
      .sort();
    expect(callers.length).toBeGreaterThan(0);
    expect(callers).toEqual(Object.keys(READERS).sort());
  });
});
