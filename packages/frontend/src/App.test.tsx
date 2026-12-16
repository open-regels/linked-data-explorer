// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';

// #163: signed in as an lde-author unless a test says otherwise.
const authMock = vi.hoisted(() => ({
  state: { ready: true, signedIn: true, isAuthor: true, name: 'Test' } as {
    ready: boolean;
    signedIn: boolean;
    isAuthor: boolean;
    name?: string;
  },
}));
vi.mock('./services/auth', () => ({
  getAuthState: () => authMock.state,
  subscribe: () => () => undefined,
  authHeaders: async (): Promise<Record<string, string>> =>
    authMock.state.signedIn ? { Authorization: 'Bearer test-token' } : {},
  initAuth: async () => undefined,
  signIn: vi.fn(),
  signOut: vi.fn(),
}));

const executeSparqlQuery = vi.fn();
vi.mock('./services/sparqlService', () => ({
  executeSparqlQuery: (...args: unknown[]) => executeSparqlQuery(...args),
}));

vi.mock('./components/BpmnModeler/BpmnModeler', () => ({
  default: ({ endpoint }: { endpoint: string }) => <div>BpmnModeler:{endpoint}</div>,
}));
vi.mock('./components/ChainBuilder/ChainBuilder', () => ({
  default: ({ endpoint }: { endpoint: string }) => <div>ChainBuilder:{endpoint}</div>,
}));
vi.mock('./components/Changelog', () => ({ default: () => <div>Changelog stub</div> }));
vi.mock('./components/DmnValidator', () => ({
  default: ({ apiBaseUrl }: { apiBaseUrl: string }) => <div>DmnValidator:{apiBaseUrl}</div>,
}));
vi.mock('./components/DocumentComposer/DocumentComposer', () => ({
  default: ({ endpoint }: { endpoint: string }) => <div>DocumentComposer:{endpoint}</div>,
}));
vi.mock('./components/DsoExplorer/DsoExplorer', () => ({
  // Keeps the link it was mounted with, as the real one does.
  default: function DsoExplorerStub({
    env,
    link,
  }: {
    env: string;
    link?: { urn?: string } | null;
  }) {
    const [urn] = useState(link?.urn);
    return <div>{['DsoExplorer', env, urn].filter(Boolean).join(':')}</div>;
  },
}));
vi.mock('./components/FormEditor/FormEditor', () => ({
  default: () => <div>FormEditor stub</div>,
}));
vi.mock('./components/GraphView', () => ({
  default: ({ data }: { data: { results: { bindings: unknown[] } } | null }) => (
    <div>GraphView:{data ? data.results.bindings.length : 'none'}</div>
  ),
}));
vi.mock('./components/ResultsTable', () => ({
  default: ({
    data,
    endpoint,
  }: {
    data: { results: { bindings: unknown[] } } | null;
    endpoint: string;
  }) => (
    <div>
      ResultsTable:{endpoint}:{data ? data.results.bindings.length : 'none'}
    </div>
  ),
}));
vi.mock('./components/RopaEditor/RopaEditor', () => ({
  default: () => <div>RopaEditor stub</div>,
}));
vi.mock('./components/ShaclValidator', () => ({
  default: ({ apiBaseUrl }: { apiBaseUrl: string }) => <div>ShaclValidator:{apiBaseUrl}</div>,
}));

import App from './App';
import { NO_READ_TARGET_NOTICE, setReadTargetForTests } from './readTarget';
import { TEST_READ_TARGET } from './test/runtimeConfig';
import { ALL_QUERIES, presetEndpoints, SAMPLE_QUERIES } from './utils/constants';

// The presets the app builds from the read target the tests set up (setup.ts).
const PRESET_ENDPOINTS = presetEndpoints(import.meta.env.DEV, TEST_READ_TARGET);

const VIEWMODE_STORAGE_KEY = 'linkedDataExplorer_activeView';

/** The endpoint name also appears in the header's <datalist> <option>; scope to the
 *  settings-panel row (a <div>, not an <option>) to avoid an ambiguous text match. */
function endpointRow(name: string): HTMLElement {
  return screen.getAllByText(name).find((el) => el.tagName === 'DIV')!;
}

afterEach(() => {
  setReadTargetForTests(TEST_READ_TARGET);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  localStorage.clear();
  executeSparqlQuery.mockReset();
});

describe('App — sidebar navigation', () => {
  test('defaults to the QUERY view with the SPARQL editor and results pane', () => {
    render(<App />);
    expect(screen.getByLabelText('SPARQL Query')).toBeTruthy();
    expect(screen.getByText('Results View')).toBeTruthy();
    expect(screen.getByText('Run Query')).toBeTruthy();
  });

  test.each([
    ['DMN Orchestration', `ChainBuilder:${PRESET_ENDPOINTS[1]?.url}`],
    ['BPMN Modeler', `BpmnModeler:${PRESET_ENDPOINTS[1]?.url}`],
    ['Form Editor', 'FormEditor stub'],
    ['Document Composer', `DocumentComposer:${PRESET_ENDPOINTS[1]?.url}`],
    ['RoPA Records', 'RopaEditor stub'],
    ['DSO Explorer', 'DsoExplorer:pre'],
    ['Changelog', 'Changelog stub'],
  ])('clicking the %s nav icon renders the corresponding view', async (title, expectedText) => {
    render(<App />);
    await userEvent.click(screen.getByTitle(title));
    expect(screen.getByText(expectedText)).toBeTruthy();
  });

  test('clicking Graph Visualization renders GraphView with no data yet', async () => {
    render(<App />);
    await userEvent.click(screen.getByTitle('Graph Visualization'));
    expect(screen.getByText('GraphView:none')).toBeTruthy();
  });

  test('persists the active view to localStorage and restores it on remount', async () => {
    const { unmount } = render(<App />);
    await userEvent.click(screen.getByTitle('BPMN Modeler'));
    expect(localStorage.getItem(VIEWMODE_STORAGE_KEY)).toBe('BPMN');
    unmount();

    render(<App />);
    expect(screen.getByText(`BpmnModeler:${PRESET_ENDPOINTS[1]?.url}`)).toBeTruthy();
  });

  test('falls back to the QUERY view when localStorage holds an invalid value', () => {
    localStorage.setItem(VIEWMODE_STORAGE_KEY, 'NOT_A_REAL_VIEW');
    render(<App />);
    expect(screen.getByLabelText('SPARQL Query')).toBeTruthy();
  });

  test('the DMN and SHACL validators stay mounted (hidden via CSS) on every other view, with the backend from the settings', () => {
    const configured = window.__LDE_CONFIG__;
    window.__LDE_CONFIG__ = { ...configured!, backendUrl: 'https://backend.example.com' };
    try {
      render(<App />);
      expect(
        screen.getByText('DmnValidator:https://backend.example.com').parentElement?.className
      ).toContain('hidden');
      expect(
        screen.getByText('ShaclValidator:https://backend.example.com').parentElement?.className
      ).toContain('hidden');
    } finally {
      window.__LDE_CONFIG__ = configured;
    }
  });
});

describe('App — running SPARQL queries', () => {
  test('Run Query executes against the current endpoint and query, and renders the results', async () => {
    executeSparqlQuery.mockResolvedValue({
      head: { vars: ['s'] },
      results: { bindings: [{ s: { type: 'uri', value: 'http://a' } }] },
    });
    render(<App />);

    await userEvent.click(screen.getByText('Run Query'));

    expect(executeSparqlQuery).toHaveBeenCalledWith(
      PRESET_ENDPOINTS[1]?.url,
      SAMPLE_QUERIES[0].sparql
    );
    expect(await screen.findByText(`ResultsTable:${PRESET_ENDPOINTS[1]?.url}:1`)).toBeTruthy();
  });

  test('a query containing "?s ?p ?o" auto-switches to the Visualize view on success', async () => {
    executeSparqlQuery.mockResolvedValue({
      head: { vars: ['s', 'p', 'o'] },
      results: { bindings: [{}, {}] },
    });
    render(<App />);

    const textarea = screen.getByLabelText('SPARQL Query');
    await userEvent.clear(textarea);
    await userEvent.type(textarea, 'SELECT ?s ?p ?o WHERE {{ ?s ?p ?o }}');
    await userEvent.click(screen.getByText('Run Query'));

    expect(await screen.findByText('GraphView:2')).toBeTruthy();
  });

  test('a failed query shows a dismissible error overlay', async () => {
    executeSparqlQuery.mockRejectedValue(new Error('endpoint unreachable'));
    render(<App />);

    await userEvent.click(screen.getByText('Run Query'));

    expect(await screen.findByText('endpoint unreachable')).toBeTruthy();
    await userEvent.click(screen.getByLabelText('Dismiss error'));
    expect(screen.queryByText('endpoint unreachable')).toBeNull();
  });

  test('selecting a library query loads its SPARQL text into the editor', async () => {
    render(<App />);
    const secondQuery = ALL_QUERIES[1];

    await userEvent.click(screen.getByText(secondQuery.name));

    expect((screen.getByLabelText('SPARQL Query') as HTMLTextAreaElement).value).toBe(
      secondQuery.sparql
    );
  });

  test('manually editing the query clears the selected-library highlight', async () => {
    render(<App />);
    const firstQueryButton = screen.getByText(ALL_QUERIES[0].name);
    await userEvent.click(firstQueryButton);
    expect(firstQueryButton.className).toContain('bg-blue-100');

    await userEvent.type(screen.getByLabelText('SPARQL Query'), ' extra');
    expect(firstQueryButton.className).not.toContain('bg-blue-100');
  });
});

describe('App — sidebar overflow on a short viewport', () => {
  // The rail holds a dozen icons between a pinned logo and a pinned Settings
  // button. On a short window the middle section must scroll rather than
  // overflow, or the last icons — Changelog, and Settings below it — are
  // pushed past the bottom edge with no way to reach them. That is what
  // happened before this test existed.
  //
  // min-h-0 is the load-bearing half and the reason this is asserted at all.
  // A flex child defaults to min-height:auto, which refuses to shrink below
  // its content, so overflow-y-auto alone does nothing here. Someone tidying
  // the class list would not know that, and the regression is silent: the
  // layout only breaks below a certain viewport height, which jsdom never
  // exercises and no snapshot would catch.
  test('the icon rail scrolls instead of overflowing, with Settings pinned outside it', () => {
    render(<App />);

    const scroller = screen.getByTitle('SPARQL Editor').parentElement!;

    expect(scroller.className).toContain('overflow-y-auto');
    expect(scroller.className).toContain('min-h-0');

    // Settings must sit OUTSIDE the scrolling section, otherwise it scrolls
    // out of reach exactly when the rail is too short to show it.
    expect(scroller).not.toContainElement(screen.getByTitle('Settings'));
  });
});

describe('App — settings panel', () => {
  test('the gear icon toggles the settings panel', async () => {
    render(<App />);
    expect(screen.queryByText('Configuration')).toBeNull();

    await userEvent.click(screen.getByTitle('Settings'));
    expect(screen.getByText('Configuration')).toBeTruthy();

    await userEvent.click(screen.getByLabelText('Close settings'));
    expect(screen.queryByText('Configuration')).toBeNull();
  });

  // Every view routes its queries through the backend now (#161), including
  // the SPARQL editor (QUERY, the default view) which used to fetch a SPARQL
  // endpoint directly from the browser and showed a green "Direct Connection"
  // badge for it. The badge must say so, reusing the same "Proxied via
  // Backend" label/style Orchestration already used.
  test('shows "Proxied via Backend", not "Direct Connection", for the SPARQL editor', async () => {
    render(<App />);
    await userEvent.click(screen.getByTitle('Settings'));

    expect(screen.getByText('Proxied via Backend')).toBeTruthy();
    expect(screen.queryByText('Direct Connection')).toBeNull();
  });

  // Changelog, DMN Validator and SHACL Validator are full-width views the
  // 450px panel would cover, so Settings is not available there (#76).
  test.each(['SHACL Validator', 'DMN Validator', 'Changelog'])(
    'switching to %s closes Settings, and it does not reopen on the way back',
    async (view) => {
      render(<App />);
      await userEvent.click(screen.getByTitle('Settings'));
      expect(screen.getByText('Configuration')).toBeTruthy();

      await userEvent.click(screen.getByTitle(view));
      expect(screen.queryByText('Configuration')).toBeNull();

      await userEvent.click(screen.getByTitle('Graph Visualization'));
      expect(screen.queryByText('Configuration')).toBeNull();
    }
  );

  test.each(['SHACL Validator', 'DMN Validator', 'Changelog'])(
    'on %s the gear is disabled and says why',
    async (view) => {
      render(<App />);
      await userEvent.click(screen.getByTitle(view));

      const gear = screen.getByTitle('Settings are not available on this view');
      expect(gear).toBeDisabled();
      await userEvent.click(gear);
      expect(screen.queryByText('Configuration')).toBeNull();

      await userEvent.click(screen.getByTitle('Graph Visualization'));
      expect(screen.getByTitle('Settings')).toBeEnabled();
    }
  );

  test('adding a new endpoint appends it to the session list and clears the form', async () => {
    render(<App />);
    await userEvent.click(screen.getByTitle('Settings'));

    const addButton = screen
      .getByPlaceholderText('SPARQL Endpoint URL')
      .parentElement!.querySelector('button')!;
    expect(addButton).toBeDisabled();

    await userEvent.type(
      screen.getByPlaceholderText('Display Name (e.g. Local TripleDB)'),
      'My Endpoint'
    );
    await userEvent.type(
      screen.getByPlaceholderText('SPARQL Endpoint URL'),
      'http://localhost:9999/sparql'
    );
    await userEvent.click(addButton);

    expect(endpointRow('My Endpoint')).toBeTruthy();
    expect(
      (screen.getByPlaceholderText('Display Name (e.g. Local TripleDB)') as HTMLInputElement).value
    ).toBe('');
  });

  test('deleting a saved endpoint removes it from the list', async () => {
    render(<App />);
    await userEvent.click(screen.getByTitle('Settings'));

    const nameToDelete = PRESET_ENDPOINTS[0].name;
    expect(endpointRow(nameToDelete)).toBeTruthy();
    await userEvent.click(screen.getAllByTitle('Remove Endpoint')[0]);
    expect(screen.queryAllByText(nameToDelete).find((el) => el.tagName === 'DIV')).toBeUndefined();
  });

  test('Reset Defaults restores the preset endpoints only when confirmed', async () => {
    render(<App />);
    await userEvent.click(screen.getByTitle('Settings'));
    await userEvent.click(screen.getAllByTitle('Remove Endpoint')[0]);
    expect(
      screen.queryAllByText(PRESET_ENDPOINTS[0].name).find((el) => el.tagName === 'DIV')
    ).toBeUndefined();

    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await userEvent.click(screen.getByText('Reset Defaults'));
    expect(
      screen.queryAllByText(PRESET_ENDPOINTS[0].name).find((el) => el.tagName === 'DIV')
    ).toBeUndefined();

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await userEvent.click(screen.getByText('Reset Defaults'));
    expect(endpointRow(PRESET_ENDPOINTS[0].name)).toBeTruthy();
  });

  test('selects the DMN Discovery endpoint of the read target on load, without a notice', () => {
    render(<App />);
    expect(screen.getAllByPlaceholderText('Select or type endpoint URL')[0]).toHaveValue(
      TEST_READ_TARGET.endpoints.dmnDiscovery
    );
    expect(screen.queryByText(NO_READ_TARGET_NOTICE)).not.toBeInTheDocument();
  });

  test('Reset Defaults restores the target presets and selection; a user-added endpoint is dropped as before', async () => {
    render(<App />);
    await userEvent.click(screen.getByTitle('Settings'));
    await userEvent.type(screen.getByPlaceholderText('Display Name (e.g. Local TripleDB)'), 'Mine');
    await userEvent.type(
      screen.getByPlaceholderText('SPARQL Endpoint URL'),
      'https://mine.example.com/sparql'
    );
    await userEvent.click(
      screen.getByPlaceholderText('SPARQL Endpoint URL').parentElement!.querySelector('button')!
    );
    expect(endpointRow('Mine')).toBeTruthy();
    await userEvent.clear(screen.getAllByPlaceholderText('Select or type endpoint URL')[0]);

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await userEvent.click(screen.getByText('Reset Defaults'));

    expect(screen.queryAllByText('Mine').find((el) => el.tagName === 'DIV')).toBeUndefined();
    expect(endpointRow('DMN Discovery')).toBeTruthy();
    expect(screen.getAllByPlaceholderText('Select or type endpoint URL')[0]).toHaveValue(
      TEST_READ_TARGET.endpoints.dmnDiscovery
    );
  });

  test('without a read target, the app renders, shows the notice, and offers Local Jena only (development build)', async () => {
    setReadTargetForTests(null);
    render(<App />);
    await userEvent.click(screen.getByTitle('Settings'));

    expect(screen.getByText(NO_READ_TARGET_NOTICE)).toBeInTheDocument();
    expect(screen.getAllByPlaceholderText('Select or type endpoint URL')[0]).toHaveValue('');
    expect(endpointRow('Local Jena')).toBeTruthy();
    expect(screen.queryAllByText('DMN Discovery')).toHaveLength(0);
    expect(screen.queryAllByText('RONL')).toHaveLength(0);
  });

  test('without a read target, a production build has no presets at all', async () => {
    vi.stubEnv('DEV', false);
    setReadTargetForTests(null);
    render(<App />);
    await userEvent.click(screen.getByTitle('Settings'));

    expect(screen.getByText(NO_READ_TARGET_NOTICE)).toBeInTheDocument();
    expect(screen.queryAllByText('Local Jena')).toHaveLength(0);
  });

  test('switching the DSO environment updates DsoExplorer and persists to localStorage', async () => {
    render(<App />);
    await userEvent.click(screen.getByTitle('DSO Explorer'));
    expect(screen.getByText('DsoExplorer:pre')).toBeTruthy();

    await userEvent.click(screen.getByTitle('Settings'));
    await userEvent.click(screen.getByText('Production'));

    expect(screen.getByText('DsoExplorer:prod')).toBeTruthy();
    expect(localStorage.getItem('lde_dso_env')).toBe('prod');
  });
});

describe('App — link to the DSO Explorer', () => {
  const URN = 'nl.imow-gm0995.activiteit.HoutopstandVellen';
  const open = (url: string) => {
    window.history.replaceState(null, '', url);
    return render(
      <StrictMode>
        <App />
      </StrictMode>
    );
  };
  afterEach(() => window.history.replaceState(null, '', '/'));

  test('wins over the stored view and environment, and is removed from the address', async () => {
    localStorage.setItem(VIEWMODE_STORAGE_KEY, 'BPMN');
    localStorage.setItem('lde_dso_env', 'pre');
    open(`/?view=dso&tab=quality&env=prod&datum=02-12-2026&urn=${URN}#top`);

    expect(screen.getByText(`DsoExplorer:prod:${URN}`)).toBeTruthy();
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#top');
  });

  test('is applied once: coming back to the DSO Explorer starts empty', async () => {
    open(`/?view=dso&env=prod&urn=${URN}`);
    await userEvent.click(screen.getByTitle('BPMN Modeler'));
    await userEvent.click(screen.getByTitle('DSO Explorer'));
    expect(screen.getByText('DsoExplorer:prod')).toBeTruthy();
  });

  test('keeps the stored environment when the link names none', () => {
    localStorage.setItem('lde_dso_env', 'prod');
    open(`/?view=dso&urn=${URN}`);
    expect(screen.getByText(`DsoExplorer:prod:${URN}`)).toBeTruthy();
  });

  test('leaves any other query string alone', () => {
    open('/?foo=bar');
    expect(screen.getByLabelText('SPARQL Query')).toBeTruthy();
    expect(window.location.search).toBe('?foo=bar');
  });
});

describe('App — cache refresh (Orchestration view)', () => {
  test('Refresh Cache clears the backend cache then briefly re-mounts ChainBuilder with a fresh endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    await userEvent.click(screen.getByTitle('DMN Orchestration'));
    await userEvent.click(screen.getByText('Refresh Cache'));

    // The versioned route, not the deprecated /api alias (#340): a test pinned
    // to the alias would keep it alive.
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/v1/cache/clear?endpoint='), {
      method: 'DELETE',
      headers: { Authorization: 'Bearer test-token' },
    });
    await waitFor(() =>
      expect(screen.getByText(`ChainBuilder:${PRESET_ENDPOINTS[1]?.url}`)).toBeTruthy()
    );
  });

  test('a failed cache-clear request shows its error on the view that caused it', async () => {
    // Regression test. The error overlay used to live inside the "Right Panel",
    // which App.tsx hides while viewMode === ORCHESTRATION — the only view from
    // which Refresh Cache can be triggered. The error state was set correctly
    // and had nowhere to render, so the failure was silent until the user
    // happened to navigate elsewhere. The overlay is now a child of the
    // workspace container and renders in every view.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    render(<App />);

    await userEvent.click(screen.getByTitle('DMN Orchestration'));
    await userEvent.click(screen.getByText('Refresh Cache'));

    expect(await screen.findByText('Failed to clear cache')).toBeTruthy();

    // ...and it is still dismissible from here.
    await userEvent.click(screen.getByLabelText('Dismiss error'));
    await waitFor(() => expect(screen.queryByText('Failed to clear cache')).toBeNull());
  });
});

describe('App — CSV export', () => {
  test('Export CSV builds a download from the current results', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:mock');
    const revokeObjectURL = vi.fn();
    global.URL.createObjectURL = createObjectURL;
    global.URL.revokeObjectURL = revokeObjectURL;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    executeSparqlQuery.mockResolvedValue({
      head: { vars: ['s'] },
      results: { bindings: [{ s: { type: 'uri', value: 'http://a' } }] },
    });
    render(<App />);

    await userEvent.click(screen.getByText('Run Query'));
    await screen.findByText(/ResultsTable:/);
    await userEvent.click(screen.getByText('Export CSV'));

    expect(createObjectURL).toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock');
  });
});

describe('App — cache refresh needs a sign-in (#163)', () => {
  afterEach(() => {
    authMock.state = { ready: true, signedIn: true, isAuthor: true, name: 'Test' };
  });

  test('signed out, Refresh Cache is locked with "Sign in to refresh the cache"', async () => {
    authMock.state = { ready: true, signedIn: false, isAuthor: false };
    render(<App />);
    await userEvent.click(screen.getByTitle('DMN Orchestration'));
    expect(screen.getByRole('button', { name: /Refresh Cache/ })).toBeDisabled();
    expect(screen.getByText('Sign in to refresh the cache')).toBeInTheDocument();
  });

  test('the header offers Sign in when signed out', () => {
    authMock.state = { ready: true, signedIn: false, isAuthor: false };
    render(<App />);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  test('a 401 from the backend is shown as "Sign in to refresh the cache"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401 }));
    render(<App />);
    await userEvent.click(screen.getByTitle('DMN Orchestration'));
    await userEvent.click(screen.getByText('Refresh Cache'));
    await waitFor(() =>
      expect(screen.getAllByText('Sign in to refresh the cache').length).toBeGreaterThan(0)
    );
  });
});
