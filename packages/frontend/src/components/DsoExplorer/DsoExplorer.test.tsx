// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';

const searchBegrippen = vi.fn();
const zoekWerkzaamheden = vi.fn();
const suggereerWerkzaamheden = vi.fn();
const getWerkzaamheidDetail = vi.fn();
const getActiviteiten = vi.fn();
const getActiviteitenByOin = vi.fn();
const getActiviteitDetail = vi.fn();
const getActiviteitDossier = vi.fn();
const getCachedActiviteitDossier = vi.fn();
const fetchToepasbareRegels = vi.fn();
const fetchFormScaffold = vi.fn();
const saveForm = vi.fn();

vi.mock('../../services/dsoService', async () => {
  const actual = await vi.importActual<typeof import('../../services/dsoService')>(
    '../../services/dsoService'
  );
  return {
    ...actual,
    searchBegrippen: (...args: unknown[]) => searchBegrippen(...args),
    zoekWerkzaamheden: (...args: unknown[]) => zoekWerkzaamheden(...args),
    suggereerWerkzaamheden: (...args: unknown[]) => suggereerWerkzaamheden(...args),
    getWerkzaamheidDetail: (...args: unknown[]) => getWerkzaamheidDetail(...args),
    getActiviteiten: (...args: unknown[]) => getActiviteiten(...args),
    getActiviteitenByOin: (...args: unknown[]) => getActiviteitenByOin(...args),
    getActiviteitDetail: (...args: unknown[]) => getActiviteitDetail(...args),
    getActiviteitDossier: (...args: unknown[]) => getActiviteitDossier(...args),
    getCachedActiviteitDossier: (...args: unknown[]) => getCachedActiviteitDossier(...args),
    fetchToepasbareRegels: (...args: unknown[]) => fetchToepasbareRegels(...args),
    fetchFormScaffold: (...args: unknown[]) => fetchFormScaffold(...args),
  };
});

vi.mock('../../services/formService', () => ({
  FormService: { saveForm: (...args: unknown[]) => saveForm(...args) },
}));

import { parseDsoDeepLink } from '../../utils/dsoDeepLink';
import DsoExplorer from './DsoExplorer';

function emptyResult() {
  return { items: [], page: { number: 1, size: 10 }, hasNext: false };
}

// Replaces the old location-preset chips: pick a Level, then an Authority by
// its short (prefix-stripped) option label (e.g. "Lelystad", not "Gemeente
// Lelystad" — the option text carries no level prefix, see dsoAuthorities.ts
// shortName()).
async function selectAuthority(
  level: 'Gemeente' | 'Provincie' | 'Waterschap' | 'Rijk',
  authorityShortName: string
) {
  await userEvent.selectOptions(screen.getByLabelText('Level'), level);
  await userEvent.selectOptions(screen.getByLabelText('Authority'), authorityShortName);
}

async function clearAuthority() {
  await userEvent.selectOptions(screen.getByLabelText('Authority'), 'Choose an authority…');
}

afterEach(() => {
  vi.restoreAllMocks();
  searchBegrippen.mockReset();
  zoekWerkzaamheden.mockReset();
  suggereerWerkzaamheden.mockReset();
  getWerkzaamheidDetail.mockReset();
  getActiviteiten.mockReset();
  getActiviteitenByOin.mockReset();
  getActiviteitDetail.mockReset();
  getActiviteitDossier.mockReset();
  getCachedActiviteitDossier.mockReset();
  fetchToepasbareRegels.mockReset();
  fetchFormScaffold.mockReset();
  saveForm.mockReset();
});

describe('DsoExplorer — shell', () => {
  test('defaults to the Concepts tab and shows the pre-production badge', async () => {
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);

    expect(await screen.findByPlaceholderText('Search concepts…')).toBeTruthy();
    expect(screen.getByText('pre-production')).toBeTruthy();
  });

  test('renders the production badge when env="prod"', async () => {
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer env="prod" />);

    expect(await screen.findByText('production')).toBeTruthy();
  });

  test('switches to the Works and Activities tabs', async () => {
    searchBegrippen.mockResolvedValue(emptyResult());
    zoekWerkzaamheden.mockResolvedValue(emptyResult());
    getActiviteiten.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');

    await userEvent.click(screen.getByRole('button', { name: /Works/ }));
    expect(await screen.findByPlaceholderText('Search werkzaamheden…')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: /Activities/ }));
    expect(await screen.findByText('Valid on')).toBeTruthy();
  });
});

describe('DsoExplorer — Concepts (Begrippen) tab', () => {
  test('loads on mount and renders results', async () => {
    searchBegrippen.mockResolvedValue({
      items: [{ uri: 'x1', naam: 'Bouwwerk', definitie: 'Een gebouwd object' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    render(<DsoExplorer />);

    expect(await screen.findByText('Bouwwerk')).toBeTruthy();
    expect(searchBegrippen).toHaveBeenCalledWith('', 1, 'pre');
  });

  test('shows an empty-state message when there are no results', async () => {
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    expect(await screen.findByText('No concepts found.')).toBeTruthy();
  });

  test('shows the error message when the search fails', async () => {
    searchBegrippen.mockRejectedValue(new Error('HTTP 500'));
    render(<DsoExplorer />);
    expect(await screen.findByText('HTTP 500')).toBeTruthy();
  });

  test('typing a term and clicking Search re-queries with it', async () => {
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByText('No concepts found.');

    await userEvent.type(screen.getByPlaceholderText('Search concepts…'), 'bouwwerk');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));

    expect(searchBegrippen).toHaveBeenLastCalledWith('bouwwerk', 1, 'pre');
  });

  test('pressing Enter also triggers a search', async () => {
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByText('No concepts found.');

    await userEvent.type(screen.getByPlaceholderText('Search concepts…'), 'kap{Enter}');
    expect(searchBegrippen).toHaveBeenLastCalledWith('kap', 1, 'pre');
  });

  test('pagination: prev disabled on page 1, next disabled without hasNext, next advances the page', async () => {
    searchBegrippen.mockResolvedValue({
      items: [{ uri: 'x1', naam: 'Bouwwerk' }],
      page: { number: 1, size: 1 },
      hasNext: true,
    });
    render(<DsoExplorer />);
    await screen.findByText('Bouwwerk');

    expect(screen.getByText('Page 1')).toBeTruthy();
    const [prev, next] = screen.getAllByRole('button').slice(-2);
    expect(prev).toBeDisabled();
    expect(next).not.toBeDisabled();

    searchBegrippen.mockResolvedValue({
      items: [{ uri: 'x2', naam: 'Werk' }],
      page: { number: 2, size: 1 },
      hasNext: false,
    });
    await userEvent.click(next);
    expect(await screen.findByText('Page 2')).toBeTruthy();
    expect(searchBegrippen).toHaveBeenLastCalledWith('', 2, 'pre');
  });
});

describe('DsoExplorer — Works (Werkzaamheden) tab', () => {
  async function openWorksTab() {
    searchBegrippen.mockResolvedValue(emptyResult());
    zoekWerkzaamheden.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');
    await userEvent.click(screen.getByRole('button', { name: /Works/ }));
    await screen.findByPlaceholderText('Search werkzaamheden…');
  }

  test('loads on mount and renders results', async () => {
    zoekWerkzaamheden.mockResolvedValue({
      items: [{ urn: 'w1', omschrijving: 'Kappen' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');
    await userEvent.click(screen.getByRole('button', { name: /Works/ }));

    expect(await screen.findByText('Kappen')).toBeTruthy();
  });

  test('shows an empty-state message when there are no results', async () => {
    await openWorksTab();
    expect(await screen.findByText('No werkzaamheden found.')).toBeTruthy();
  });

  test('selecting a result opens its detail panel with version info', async () => {
    zoekWerkzaamheden.mockResolvedValue({
      items: [{ urn: 'w1', omschrijving: 'Kappen' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    getWerkzaamheidDetail.mockResolvedValue([
      { urn: 'w1', omschrijving: 'Kappen', beginDatum: '2026-01-01' },
    ]);
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');
    await userEvent.click(screen.getByRole('button', { name: /Works/ }));
    await userEvent.click(await screen.findByText('Kappen'));

    expect(await screen.findByText('Werkzaamheid detail')).toBeTruthy();
    expect(getWerkzaamheidDetail).toHaveBeenCalledWith('w1', 'pre');
  });

  test('pagination behaves the same as the Concepts tab', async () => {
    zoekWerkzaamheden.mockResolvedValue({
      items: [{ urn: 'w1', omschrijving: 'Kappen' }],
      page: { number: 1, size: 1 },
      hasNext: true,
    });
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');
    await userEvent.click(screen.getByRole('button', { name: /Works/ }));
    await screen.findByText('Kappen');

    expect(screen.getByText('Page 1')).toBeTruthy();
  });
});

describe('DsoExplorer — Activities tab', () => {
  async function openActivitiesTab() {
    searchBegrippen.mockResolvedValue(emptyResult());
    getActiviteiten.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');
    await userEvent.click(screen.getByRole('button', { name: /Activities/ }));
    await screen.findByText('Valid on');
  }

  test('loads on mount and renders results', async () => {
    getActiviteiten.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');
    await userEvent.click(screen.getByRole('button', { name: /Activities/ }));

    expect(await screen.findByText('Kapvergunning')).toBeTruthy();
  });

  test('a location preset switches to OIN mode and reveals the name filter', async () => {
    getActiviteitenByOin.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    await openActivitiesTab();

    await selectAuthority('Gemeente', 'Lelystad');

    expect(await screen.findByPlaceholderText(/Filter Lelystad activities/)).toBeTruthy();
    expect(getActiviteitenByOin).toHaveBeenCalledWith(
      '00000001005024249000',
      'pre',
      expect.any(String)
    );
  });

  test('the name filter narrows the OIN-mode result set client-side', async () => {
    getActiviteitenByOin.mockResolvedValue({
      items: [
        { urn: 'a1', omschrijving: 'Kapvergunning' },
        { urn: 'a2', omschrijving: 'Bouwvergunning' },
      ],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    await openActivitiesTab();
    await selectAuthority('Gemeente', 'Lelystad');
    await screen.findByText('Kapvergunning');

    await userEvent.type(screen.getByPlaceholderText(/Filter Lelystad activities/), 'Kap');

    expect(screen.getByText('Kapvergunning')).toBeTruthy();
    expect(screen.queryByText('Bouwvergunning')).toBeNull();
  });

  test('pasting a URN and pressing Enter opens the detail panel directly', async () => {
    getActiviteitDetail.mockResolvedValue({
      urn: 'urn:manual',
      omschrijving: 'Manual activity',
      verfijnbaar: false,
    });
    await openActivitiesTab();

    await userEvent.type(
      screen.getByPlaceholderText('Paste URN to inspect directly…'),
      'urn:manual{Enter}'
    );

    expect(await screen.findByText('Manual activity', { selector: 'p' })).toBeTruthy();
    expect(getActiviteitDetail).toHaveBeenCalledWith('urn:manual', undefined, 'pre');
  });

  test('selecting an activity shows its detail: authority, validity, refinable, and rule types', async () => {
    getActiviteiten.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    getActiviteitDetail.mockResolvedValue({
      urn: 'a1',
      omschrijving: 'Kapvergunning',
      beginDatum: '2020-01-01',
      verfijnbaar: true,
      bestuursorgaan: {
        oin: '00000001005024249000',
        organisatieType: 'GM',
        organisatieCode: '0995',
        bestuurslaag: 'Gemeente',
      },
      regelBeheerObjecten: [{ typering: 'conclusie', functioneleStructuurRef: 'fs-1' }],
    });
    fetchToepasbareRegels.mockResolvedValue({ items: [] });
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');
    await userEvent.click(screen.getByRole('button', { name: /Activities/ }));
    await userEvent.click(await screen.findByText('Kapvergunning'));

    expect(await screen.findByText('Activity detail')).toBeTruthy();
    expect(screen.getByText('Yes', { selector: 'strong' })).toBeTruthy();
    expect(screen.getAllByText('Decision criteria').length).toBeGreaterThan(0);
  });

  test('a "conclusie" applicable rule offers STTR, Extract DMN, and Publish via CPSV Editor links', async () => {
    getActiviteiten.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    getActiviteitDetail.mockResolvedValue({
      urn: 'a1',
      omschrijving: 'Kapvergunning',
      verfijnbaar: true,
      regelBeheerObjecten: [{ typering: 'conclusie', functioneleStructuurRef: 'fs-1' }],
    });
    fetchToepasbareRegels.mockResolvedValue({
      items: [{ identifier: 42, sttrVersie: 1 }],
    });
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');
    await userEvent.click(screen.getByRole('button', { name: /Activities/ }));
    await userEvent.click(await screen.findByText('Kapvergunning'));

    expect(await screen.findByText('↓ STTR')).toBeTruthy();
    expect(screen.getByText('↓ Extract DMN')).toBeTruthy();
    expect(screen.getByText('Publish via CPSV Editor')).toBeTruthy();
  });

  test('"Publish via CPSV Editor" links to the editor in the settings, one slash before the query', async () => {
    getActiviteiten.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    getActiviteitDetail.mockResolvedValue({
      urn: 'a1',
      omschrijving: 'Kapvergunning',
      verfijnbaar: true,
      regelBeheerObjecten: [{ typering: 'conclusie', functioneleStructuurRef: 'fs-1' }],
    });
    fetchToepasbareRegels.mockResolvedValue({
      items: [{ identifier: 42, sttrVersie: 1 }],
    });
    searchBegrippen.mockResolvedValue(emptyResult());
    const configured = window.__LDE_CONFIG__;
    window.__LDE_CONFIG__ = { ...configured!, cpsvEditorUrl: 'https://cpsv.example.com/' };
    try {
      render(<DsoExplorer />);
      await screen.findByPlaceholderText('Search concepts…');
      await userEvent.click(screen.getByRole('button', { name: /Activities/ }));
      await userEvent.click(await screen.findByText('Kapvergunning'));

      const publish = await screen.findByRole('link', { name: /Publish via CPSV Editor/ });
      expect(publish.getAttribute('href')).toMatch(
        /^https:\/\/cpsv\.example\.com\/\?dsoImport=dmn&dmnId=42&/
      );
    } finally {
      window.__LDE_CONFIG__ = configured;
    }
  });

  test('an "indieningsvereisten" rule\'s "Import into LDE" saves a form and flips to "Imported"', async () => {
    getActiviteiten.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    getActiviteitDetail.mockResolvedValue({
      urn: 'a1',
      omschrijving: 'Kapvergunning',
      verfijnbaar: true,
      regelBeheerObjecten: [{ typering: 'indieningsvereisten', functioneleStructuurRef: 'fs-2' }],
    });
    fetchToepasbareRegels.mockResolvedValue({ items: [{ identifier: 7 }] });
    fetchFormScaffold.mockResolvedValue({ id: 'scaffold-1', components: [], type: 'default' });
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');
    await userEvent.click(screen.getByRole('button', { name: /Activities/ }));
    await userEvent.click(await screen.findByText('Kapvergunning'));

    await userEvent.click(await screen.findByText(/Import into LDE/));

    expect(await screen.findByText('Imported')).toBeTruthy();
    expect(saveForm).toHaveBeenCalledWith(expect.objectContaining({ id: 'form_dso_7' }));
  });

  test('child activities can be navigated into, updating the detail panel', async () => {
    getActiviteiten.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Parent activity' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    getActiviteitDetail.mockImplementation(async (urn: string) => {
      if (urn === 'a1') {
        return {
          urn: 'a1',
          omschrijving: 'Parent activity',
          verfijnbaar: false,
          _links: { onderliggendeActiviteiten: [{ href: 'https://x/activiteiten/child-1' }] },
        };
      }
      return { urn: 'child-1', omschrijving: 'Child activity', verfijnbaar: false };
    });
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');
    await userEvent.click(screen.getByRole('button', { name: /Activities/ }));
    await userEvent.click(await screen.findByText('Parent activity'));
    await screen.findByText('Activity detail');

    const childLink = await screen.findByText('Child activity');
    await userEvent.click(childLink);

    expect(getActiviteitDetail).toHaveBeenCalledWith('child-1', undefined, 'pre');
  });
});

// ─── Shared helpers for the added suites ────────────────────────────────────

async function openTab(name: RegExp | string) {
  searchBegrippen.mockResolvedValue(emptyResult());
  render(<DsoExplorer />);
  await screen.findByPlaceholderText('Search concepts…');
  if (name !== 'Concepts') {
    await userEvent.click(screen.getByRole('button', { name }));
  }
}

describe('DsoExplorer — concept cards', () => {
  test('renders validity date, definition, and keywords', async () => {
    searchBegrippen.mockResolvedValue({
      items: [
        {
          uri: 'urn:begrip:1',
          naam: 'Kapvergunning',
          definitie: 'Toestemming om te kappen',
          begindatumGeldigheid: '2024-01-01',
          trefwoorden: ['kap', 'boom', 'vergunning', 'groen', 'natuur', 'extra'],
        },
      ],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    render(<DsoExplorer />);

    expect(await screen.findByText('Kapvergunning')).toBeTruthy();
    expect(screen.getByText('Toestemming om te kappen')).toBeTruthy();
    expect(screen.getByText('2024-01-01')).toBeTruthy();
    // Only the first five keywords are shown.
    expect(screen.getByText('natuur')).toBeTruthy();
    expect(screen.queryByText('extra')).toBeNull();
  });

  test('falls back to the explanation when no definition is given', async () => {
    searchBegrippen.mockResolvedValue({
      items: [{ uri: 'urn:begrip:2', naam: 'Boom', uitleg: 'Een houtachtig gewas' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    render(<DsoExplorer />);

    expect(await screen.findByText('Een houtachtig gewas')).toBeTruthy();
  });

  test('prefers the definition over the explanation when both are present', async () => {
    searchBegrippen.mockResolvedValue({
      items: [
        { uri: 'urn:begrip:3', naam: 'Boom', definitie: 'De definitie', uitleg: 'De uitleg' },
      ],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    render(<DsoExplorer />);

    expect(await screen.findByText('De definitie')).toBeTruthy();
    expect(screen.queryByText('De uitleg')).toBeNull();
  });

  test('renders a bare concept with neither dates, text nor keywords', async () => {
    searchBegrippen.mockResolvedValue({
      items: [{ uri: 'urn:begrip:4', naam: 'Kaal begrip', trefwoorden: [] }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    render(<DsoExplorer />);

    expect(await screen.findByText('Kaal begrip')).toBeTruthy();
    expect(screen.getByTitle('urn:begrip:4')).toBeTruthy();
  });

  test('a non-Error rejection surfaces the generic failure message', async () => {
    searchBegrippen.mockRejectedValue('boom');
    render(<DsoExplorer />);

    expect(await screen.findByText('Failed to load')).toBeTruthy();
  });
});

describe('DsoExplorer — Works detail panel', () => {
  async function openWithDetail(versies: unknown[]) {
    zoekWerkzaamheden.mockResolvedValue({
      items: [{ urn: 'urn:w:1', omschrijving: 'Kappen', functioneleStructuurRef: 'fs-1' }],
      page: { number: 1, size: 20 },
      hasNext: false,
    });
    getWerkzaamheidDetail.mockResolvedValue(versies);
    await openTab(/Works/);
    await userEvent.click(await screen.findByText('Kappen'));
  }

  test('shows the open version, its keywords and its relations', async () => {
    await openWithDetail([
      {
        urn: 'urn:w:1',
        omschrijving: 'Kappen van een boom',
        beginDatum: '2024-01-01',
        eindDatum: null,
        trefwoorden: ['kap', 'boom'],
        logischeRelaties: [{ urn: 'urn:rel:1', omschrijving: 'Snoeien' }, { urn: 'urn:rel:2' }],
      },
    ]);

    expect(await screen.findByText('Kappen van een boom')).toBeTruthy();
    expect(screen.getByText('∞')).toBeTruthy();
    expect(screen.getByText('kap')).toBeTruthy();
    expect(screen.getByText('Related werkzaamheden (2)')).toBeTruthy();
    expect(screen.getByText('Snoeien')).toBeTruthy();
    expect(screen.getByText('urn:rel:2')).toBeTruthy();
  });

  test('falls back to the first version when every version has ended', async () => {
    await openWithDetail([
      {
        urn: 'urn:w:1',
        omschrijving: 'Oude versie',
        beginDatum: '2020-01-01',
        eindDatum: '2022-01-01',
      },
      {
        urn: 'urn:w:1',
        omschrijving: 'Nog oudere',
        beginDatum: '2018-01-01',
        eindDatum: '2020-01-01',
      },
    ]);

    expect((await screen.findAllByText('Oude versie')).length).toBeGreaterThan(0);
    expect(screen.getByText('Version history (2)')).toBeTruthy();
    expect(screen.getAllByText(/2022-01-01/).length).toBeGreaterThan(0);
  });

  test('marks the still-open version as current in the history list', async () => {
    await openWithDetail([
      { urn: 'urn:w:1', omschrijving: 'Huidig', beginDatum: '2024-01-01', eindDatum: null },
      { urn: 'urn:w:1', omschrijving: 'Vorig', beginDatum: '2020-01-01', eindDatum: '2024-01-01' },
    ]);

    expect(await screen.findByText('current')).toBeTruthy();
  });

  test('shows the detail error when the lookup fails', async () => {
    zoekWerkzaamheden.mockResolvedValue({
      items: [{ urn: 'urn:w:1', omschrijving: 'Kappen' }],
      page: { number: 1, size: 20 },
      hasNext: false,
    });
    getWerkzaamheidDetail.mockRejectedValue(new Error('detail unavailable'));
    await openTab(/Works/);
    await userEvent.click(await screen.findByText('Kappen'));

    expect(await screen.findByText('detail unavailable')).toBeTruthy();
  });

  test('closing the detail panel returns to the list only', async () => {
    await openWithDetail([
      { urn: 'urn:w:1', omschrijving: 'Kappen van een boom', beginDatum: '2024-01-01' },
    ]);
    await screen.findByText('Werkzaamheid detail');

    await userEvent.click(
      screen.getByText('Werkzaamheid detail').nextElementSibling as HTMLElement
    );

    expect(screen.queryByText('Werkzaamheid detail')).toBeNull();
  });

  test('clicking the selected row again deselects it', async () => {
    await openWithDetail([
      { urn: 'urn:w:1', omschrijving: 'Kappen van een boom', beginDatum: '2024-01-01' },
    ]);
    await screen.findByText('Werkzaamheid detail');

    await userEvent.click(screen.getByText('Kappen'));

    expect(screen.queryByText('Werkzaamheid detail')).toBeNull();
  });

  test('a row falls back to its URN when it carries no description', async () => {
    zoekWerkzaamheden.mockResolvedValue({
      items: [{ urn: 'urn:w:bare' }],
      page: { number: 1, size: 20 },
      hasNext: false,
    });
    await openTab(/Works/);

    expect((await screen.findAllByText('urn:w:bare')).length).toBeGreaterThan(0);
  });

  test('the search error is surfaced above the list', async () => {
    zoekWerkzaamheden.mockRejectedValue(new Error('werk search down'));
    await openTab(/Works/);

    expect(await screen.findByText('werk search down')).toBeTruthy();
  });
});

describe('DsoExplorer — Works suggestions', () => {
  test('typing two or more characters shows suggestions, and picking one searches', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    zoekWerkzaamheden.mockResolvedValue(emptyResult());
    suggereerWerkzaamheden.mockResolvedValue(['kappen', 'kapvergunning']);
    await openTab(/Works/);
    await screen.findByPlaceholderText('Search werkzaamheden…');

    await userEvent.type(screen.getByPlaceholderText('Search werkzaamheden…'), 'ka');
    await act(() => vi.advanceTimersByTimeAsync(300));

    expect(await screen.findByRole('button', { name: 'kapvergunning' })).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'kapvergunning' }));

    expect(zoekWerkzaamheden).toHaveBeenLastCalledWith('kapvergunning', 1, 'pre');
    vi.useRealTimers();
  });

  test('a single character does not trigger a suggestion lookup', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    zoekWerkzaamheden.mockResolvedValue(emptyResult());
    await openTab(/Works/);
    await screen.findByPlaceholderText('Search werkzaamheden…');

    await userEvent.type(screen.getByPlaceholderText('Search werkzaamheden…'), 'k');
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(suggereerWerkzaamheden).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  test('an empty suggestion list leaves the dropdown closed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    zoekWerkzaamheden.mockResolvedValue(emptyResult());
    suggereerWerkzaamheden.mockResolvedValue([]);
    await openTab(/Works/);
    await screen.findByPlaceholderText('Search werkzaamheden…');

    await userEvent.type(screen.getByPlaceholderText('Search werkzaamheden…'), 'ka');
    await act(() => vi.advanceTimersByTimeAsync(300));

    expect(screen.queryByRole('button', { name: 'kappen' })).toBeNull();
    vi.useRealTimers();
  });

  test('Escape dismisses the suggestion dropdown', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    zoekWerkzaamheden.mockResolvedValue(emptyResult());
    suggereerWerkzaamheden.mockResolvedValue(['kappen']);
    await openTab(/Works/);
    const field = await screen.findByPlaceholderText('Search werkzaamheden…');

    await userEvent.type(field, 'ka');
    await act(() => vi.advanceTimersByTimeAsync(300));
    await screen.findByRole('button', { name: 'kappen' });

    await userEvent.type(field, '{Escape}');

    expect(screen.queryByRole('button', { name: 'kappen' })).toBeNull();
    vi.useRealTimers();
  });
});

describe('DsoExplorer — activity detail', () => {
  async function openActivities() {
    getActiviteiten.mockResolvedValue(emptyResult());
    await openTab(/Activities/);
    await screen.findByText('Valid on');
  }

  async function inspect(urn: string) {
    await userEvent.type(
      screen.getByPlaceholderText('Paste URN to inspect directly…'),
      `${urn}{Enter}`
    );
  }

  test('an activity with no description shows a placeholder and no-rules notice', async () => {
    getActiviteitDetail.mockResolvedValue({ urn: 'urn:a:1', verfijnbaar: true });
    await openActivities();

    await inspect('urn:a:1');

    expect(await screen.findByText('No description')).toBeTruthy();
    expect(screen.getByText('None registered')).toBeTruthy();
    expect(screen.getByText('Yes')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
  });

  test('a parent link can be navigated into', async () => {
    getActiviteitDetail
      .mockResolvedValueOnce({
        urn: 'urn:a:child',
        omschrijving: 'Child activity',
        verfijnbaar: false,
        _links: {
          bovenliggendeActiviteit: { href: 'https://dso.example/activiteiten/urn%3Aa%3Aparent' },
        },
      })
      .mockResolvedValue({
        urn: 'urn:a:parent',
        omschrijving: 'Parent activity',
        verfijnbaar: false,
      });
    await openActivities();

    await inspect('urn:a:child');
    await screen.findByText('Parent activity');

    await userEvent.click(screen.getByRole('button', { name: 'urn:a:parent' }));

    expect(await screen.findByText('Parent activity', { selector: 'p' })).toBeTruthy();
  });

  test('a child whose name cannot be resolved falls back to its URN', async () => {
    getActiviteitDetail.mockImplementation(async (urn: string) => {
      if (urn === 'urn:a:root') {
        return {
          urn: 'urn:a:root',
          omschrijving: 'Root',
          verfijnbaar: false,
          _links: {
            onderliggendeActiviteiten: [{ href: 'https://dso.example/activiteiten/urn%3Aa%3Akid' }],
          },
        };
      }
      throw new Error('child lookup failed');
    });
    await openActivities();

    await inspect('urn:a:root');

    expect(await screen.findByText('Child activities (1)')).toBeTruthy();
    expect(screen.getByText('urn:a:kid')).toBeTruthy();
  });

  test('a 404 is rephrased as an environment-specific message', async () => {
    getActiviteitDetail.mockRejectedValue(new Error('HTTP 404'));
    await openActivities();

    await inspect('urn:a:gone');

    expect(
      await screen.findByText(/not available in the pre-production DSO environment/)
    ).toBeTruthy();
  });

  test('a 404 names the production environment when env="prod"', async () => {
    searchBegrippen.mockResolvedValue(emptyResult());
    getActiviteiten.mockResolvedValue(emptyResult());
    getActiviteitDetail.mockRejectedValue(new Error('HTTP 404'));
    render(<DsoExplorer env="prod" />);
    await screen.findByPlaceholderText('Search concepts…');
    await userEvent.click(screen.getByRole('button', { name: /Activities/ }));
    await screen.findByText('Valid on');

    await inspect('urn:a:gone');

    expect(await screen.findByText(/not available in the production DSO environment/)).toBeTruthy();
  });

  test('a non-404 error is shown verbatim', async () => {
    getActiviteitDetail.mockRejectedValue(new Error('gateway timeout'));
    await openActivities();

    await inspect('urn:a:slow');

    expect(await screen.findByText('gateway timeout')).toBeTruthy();
  });

  test('locations and an unknown rule typering are rendered', async () => {
    fetchToepasbareRegels.mockResolvedValue({ items: [] });
    getActiviteitDetail.mockResolvedValue({
      urn: 'urn:a:2',
      omschrijving: 'Met locaties',
      verfijnbaar: false,
      beginDatum: '2024-01-01',
      eindDatum: '2030-01-01',
      regelBeheerObjecten: [{ typering: 'onbekend', functioneleStructuurRef: 'fs-x' }],
      locaties: [{ identificatie: 'loc-1' }, { identificatie: 'loc-2' }],
    });
    await openActivities();

    await inspect('urn:a:2');

    expect(await screen.findByText('Locations (2)')).toBeTruthy();
    expect(screen.getByText('loc-1')).toBeTruthy();
    expect(screen.getByText('onbekend')).toBeTruthy();
    expect(screen.getByText('2030-01-01')).toBeTruthy();
  });

  test('an authority outside the known presets is labelled by its bare code', async () => {
    fetchToepasbareRegels.mockResolvedValue({
      items: [{ identifier: 7, begindatum: '2024-02-01', sttrVersie: 3 }],
    });
    getActiviteitDetail.mockResolvedValue({
      urn: 'urn:a:3',
      omschrijving: 'Elders',
      verfijnbaar: false,
      bestuursorgaan: {
        oin: '99999999999999999999',
        bestuurslaag: 'gemeente',
        organisatieType: 'GM',
        organisatieCode: '0995',
      },
      regelBeheerObjecten: [{ typering: 'Conclusie', functioneleStructuurRef: 'fs-1' }],
    });
    await openActivities();

    await inspect('urn:a:3');

    expect((await screen.findAllByText('Decision criteria')).length).toBeGreaterThan(0);
    expect(screen.getByText(/Valid from:/)).toBeTruthy();
    expect(screen.getByText(/STTR version:/)).toBeTruthy();
    const publish = screen.getByRole('link', { name: /Publish via CPSV Editor/ });
    expect(publish.getAttribute('href')).toContain('authority=GM0995');
  });

  test('a rules lookup failure is shown inside the rule row', async () => {
    fetchToepasbareRegels.mockRejectedValue(new Error('rules unavailable'));
    getActiviteitDetail.mockResolvedValue({
      urn: 'urn:a:4',
      omschrijving: 'Met regels',
      verfijnbaar: false,
      regelBeheerObjecten: [{ typering: 'conclusie', functioneleStructuurRef: 'fs-1' }],
    });
    await openActivities();

    await inspect('urn:a:4');

    expect(await screen.findByText('rules unavailable')).toBeTruthy();
  });

  test('an empty rules list reports that none were found', async () => {
    fetchToepasbareRegels.mockResolvedValue({ items: [] });
    getActiviteitDetail.mockResolvedValue({
      urn: 'urn:a:5',
      omschrijving: 'Zonder regels',
      verfijnbaar: false,
      regelBeheerObjecten: [{ typering: 'conclusie', functioneleStructuurRef: 'fs-1' }],
    });
    await openActivities();

    await inspect('urn:a:5');

    expect(await screen.findByText('No toepasbare regels found.')).toBeTruthy();
  });

  test('a rule object without a functioneleStructuurRef is not offered as a candidate', async () => {
    getActiviteitDetail.mockResolvedValue({
      urn: 'urn:a:6',
      omschrijving: 'Zonder ref',
      verfijnbaar: false,
      regelBeheerObjecten: [{ typering: 'conclusie' }],
    });
    await openActivities();

    await inspect('urn:a:6');

    await screen.findByText('Rule types present');
    expect(screen.queryByText(/Applicable rules/)).toBeNull();
    expect(fetchToepasbareRegels).not.toHaveBeenCalled();
  });
});

// Issue #196: the child-activity name fan-out is pooled to a bounded number
// of in-flight requests, fills in progressively, and stops both writing
// state and starting new requests once the panel is torn down.
describe('DsoExplorer — child-activity name pool (#196)', () => {
  const POOL_SIZE = 5;

  async function openActivities() {
    getActiviteiten.mockResolvedValue(emptyResult());
    await openTab(/Activities/);
    await screen.findByText('Valid on');
  }

  async function inspect(urn: string) {
    const input = screen.getByPlaceholderText('Paste URN to inspect directly…');
    await userEvent.clear(input);
    await userEvent.type(input, `${urn}{Enter}`);
  }

  function childHref(i: number) {
    return `https://dso.example/activiteiten/urn%3Aa%3Akid-${i}`;
  }

  function childUrn(i: number) {
    return `urn:a:kid-${i}`;
  }

  function rootDetail(n: number) {
    return {
      urn: 'urn:a:root',
      omschrijving: 'Root',
      verfijnbaar: false,
      _links: {
        onderliggendeActiviteiten: Array.from({ length: n }, (_, i) => ({ href: childHref(i) })),
      },
    };
  }

  test('never has more than the pool size in flight at once', async () => {
    const N = 12;
    const calls: string[] = [];
    const pending = new Map<string, (v: { omschrijving: string }) => void>();
    let active = 0;
    let maxActive = 0;

    getActiviteitDetail.mockImplementation((urn: string) => {
      if (urn === 'urn:a:root') return Promise.resolve(rootDetail(N));
      calls.push(urn);
      active += 1;
      maxActive = Math.max(maxActive, active);
      return new Promise((resolve) => {
        pending.set(urn, (v) => {
          active -= 1;
          resolve(v);
        });
      });
    });

    await openActivities();
    await inspect('urn:a:root');

    expect(await screen.findByText(`Child activities (${N})`)).toBeTruthy();

    // The pool starts its first wave synchronously once the parent resolves.
    // An unpooled fan-out would have fired all N requests already.
    await waitFor(() => expect(calls.length).toBe(POOL_SIZE));
    expect(calls.length).toBe(POOL_SIZE);
    expect(maxActive).toBe(POOL_SIZE);

    // Drain the queue one request at a time; concurrency must never exceed
    // the cap even as later waves start.
    for (let i = 0; i < N; i++) {
      await waitFor(() => expect(calls.length).toBeGreaterThan(i));
      const urn = calls[i];
      await act(async () => {
        pending.get(urn)!({ omschrijving: `Name ${i}` });
        await Promise.resolve();
      });
      expect(active).toBeLessThanOrEqual(POOL_SIZE);
    }

    expect(maxActive).toBe(POOL_SIZE);
    await waitFor(() => {
      for (let i = 0; i < N; i++) {
        expect(screen.getByText(`Name ${i}`)).toBeTruthy();
      }
    });
  });

  test('resolves all children and names them regardless of resolution order', async () => {
    const N = 7;
    const calls: string[] = [];
    const pending = new Map<string, (v: { omschrijving: string }) => void>();
    const resolved = new Set<string>();

    getActiviteitDetail.mockImplementation((urn: string) => {
      if (urn === 'urn:a:root') return Promise.resolve(rootDetail(N));
      calls.push(urn);
      return new Promise((resolve) => pending.set(urn, resolve));
    });

    await openActivities();
    await inspect('urn:a:root');
    await screen.findByText(`Child activities (${N})`);

    for (let i = 0; i < N; i++) {
      await waitFor(() => {
        expect(calls.some((u) => !resolved.has(u))).toBe(true);
      });
      // Resolve the most-recently-queued outstanding request each time —
      // deliberately not FIFO — to prove ordering doesn't matter.
      const available = calls.filter((u) => !resolved.has(u));
      const urn = available[available.length - 1];
      resolved.add(urn);
      await act(async () => {
        pending.get(urn)!({ omschrijving: `Name for ${urn}` });
        await Promise.resolve();
      });
    }

    await waitFor(() => {
      for (let i = 0; i < N; i++) {
        expect(screen.getByText(`Name for ${childUrn(i)}`)).toBeTruthy();
      }
    });
  });

  test('a failing child does not prevent the others from being named', async () => {
    const N = 3;
    getActiviteitDetail.mockImplementation(async (urn: string) => {
      if (urn === 'urn:a:root') return rootDetail(N);
      if (urn === childUrn(1)) throw new Error('boom');
      return { urn, omschrijving: `Name for ${urn}` };
    });

    await openActivities();
    await inspect('urn:a:root');
    await screen.findByText(`Child activities (${N})`);

    expect(await screen.findByText(`Name for ${childUrn(0)}`)).toBeTruthy();
    expect(await screen.findByText(`Name for ${childUrn(2)}`)).toBeTruthy();
    // The failing child never gets a name, so it falls back to its raw URN.
    expect(screen.getByText(childUrn(1))).toBeTruthy();
  });

  test('a child that resolves without an omschrijving falls back to its URN', async () => {
    const N = 1;
    getActiviteitDetail.mockImplementation(async (urn: string) => {
      if (urn === 'urn:a:root') return rootDetail(N);
      return { urn, verfijnbaar: false };
    });

    await openActivities();
    await inspect('urn:a:root');
    await screen.findByText(`Child activities (${N})`);

    expect(await screen.findByText(childUrn(0))).toBeTruthy();
  });

  test('fills in names progressively rather than waiting for the slowest child', async () => {
    const N = 8;
    const calls: string[] = [];
    const pending = new Map<string, (v: { omschrijving: string }) => void>();

    getActiviteitDetail.mockImplementation((urn: string) => {
      if (urn === 'urn:a:root') return Promise.resolve(rootDetail(N));
      calls.push(urn);
      return new Promise((resolve) => pending.set(urn, resolve));
    });

    await openActivities();
    await inspect('urn:a:root');
    await screen.findByText(`Child activities (${N})`);
    await waitFor(() => expect(calls.length).toBe(POOL_SIZE));

    // Resolve only the first child in the pool; the rest are still pending.
    await act(async () => {
      pending.get(calls[0])!({ omschrijving: 'First back' });
      await Promise.resolve();
    });

    expect(await screen.findByText('First back')).toBeTruthy();
    // The others haven't resolved yet, so they still show their raw URN.
    expect(screen.getByText(childUrn(1))).toBeTruthy();
    expect(screen.getByText(childUrn(2))).toBeTruthy();
  });

  test('stops writing state and starting requests after the panel unmounts', async () => {
    const N = 8;
    const calls: string[] = [];
    const pending = new Map<string, (v: { omschrijving: string }) => void>();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    getActiviteitDetail.mockImplementation((urn: string) => {
      if (urn === 'urn:a:root') return Promise.resolve(rootDetail(N));
      calls.push(urn);
      return new Promise((resolve) => pending.set(urn, resolve));
    });

    await openActivities();
    await inspect('urn:a:root');
    await screen.findByText(`Child activities (${N})`);
    await waitFor(() => expect(calls.length).toBe(POOL_SIZE));
    const callsAtTeardown = calls.length;

    // Close the panel — this unmounts ActivityDetailPanel.
    await userEvent.click(screen.getByTitle('Close'));

    // Resolve the requests that were already in flight when torn down.
    await act(async () => {
      for (const urn of [...calls]) {
        pending.get(urn)?.({ omschrijving: `Name for ${urn}` });
      }
      await Promise.resolve();
      await Promise.resolve();
    });

    // The pool must not have queued any further requests once cancelled.
    expect(calls.length).toBe(callsAtTeardown);
    // And no state was written for an unmounted component (React logs that
    // as a console.error).
    expect(consoleError).not.toHaveBeenCalled();

    consoleError.mockRestore();
  });

  test('stops writing state and starting requests when the urn changes', async () => {
    const N = 8;
    const calls: string[] = [];
    const pending = new Map<string, (v: { omschrijving: string }) => void>();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    getActiviteitDetail.mockImplementation((urn: string) => {
      if (urn === 'urn:a:root') return Promise.resolve(rootDetail(N));
      if (urn === 'urn:a:other') {
        return Promise.resolve({ urn: 'urn:a:other', omschrijving: 'Other', verfijnbaar: false });
      }
      calls.push(urn);
      return new Promise((resolve) => pending.set(urn, resolve));
    });

    await openActivities();
    await inspect('urn:a:root');
    await screen.findByText(`Child activities (${N})`);
    await waitFor(() => expect(calls.length).toBe(POOL_SIZE));
    const callsAtTeardown = calls.length;

    // Navigate to a different activity while root's children are still pending.
    await inspect('urn:a:other');
    await screen.findByText('Other', { selector: 'p' });

    await act(async () => {
      for (const urn of [...calls]) {
        pending.get(urn)?.({ omschrijving: `Name for ${urn}` });
      }
      await Promise.resolve();
      await Promise.resolve();
    });

    // The pool must not have queued any further requests for the activity
    // that is no longer being viewed.
    expect(calls.length).toBe(callsAtTeardown);
    expect(consoleError).not.toHaveBeenCalled();
    expect(screen.queryByText(`Child activities (${N})`)).toBeNull();

    consoleError.mockRestore();
  });
});

describe('DsoExplorer — form scaffold actions', () => {
  async function openWithSubmissionRule() {
    getActiviteiten.mockResolvedValue(emptyResult());
    fetchToepasbareRegels.mockResolvedValue({ items: [{ identifier: 11 }] });
    getActiviteitDetail.mockResolvedValue({
      urn: 'urn:a:form',
      omschrijving: 'Aanvraag',
      verfijnbaar: false,
      regelBeheerObjecten: [{ typering: 'indieningsvereisten', functioneleStructuurRef: 'fs-1' }],
    });
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');
    await userEvent.click(screen.getByRole('button', { name: /Activities/ }));
    await screen.findByText('Valid on');
    await userEvent.type(
      screen.getByPlaceholderText('Paste URN to inspect directly…'),
      'urn:a:form{Enter}'
    );
    await screen.findAllByText('Submission requirements');
  }

  test('downloading the scaffold builds a JSON blob', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:mock');
    global.URL.createObjectURL = createObjectURL;
    global.URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fetchFormScaffold.mockResolvedValue({ id: 'form-11', components: [] });

    await openWithSubmissionRule();
    await userEvent.click(screen.getByRole('button', { name: /Form scaffold/ }));

    await vi.waitFor(() => expect(createObjectURL).toHaveBeenCalled());
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(JSON.parse(await blob.text())).toEqual({ id: 'form-11', components: [] });
  });

  test('a scaffold failure is reported next to the button', async () => {
    fetchFormScaffold.mockRejectedValue(new Error('scaffold unavailable'));

    await openWithSubmissionRule();
    await userEvent.click(screen.getByRole('button', { name: /Form scaffold/ }));

    expect(await screen.findByText('scaffold unavailable')).toBeTruthy();
  });

  test('an import failure is reported next to the button', async () => {
    fetchFormScaffold.mockRejectedValue(new Error('import blew up'));

    await openWithSubmissionRule();
    await userEvent.click(screen.getByRole('button', { name: /Import into LDE/ }));

    expect(await screen.findByText('import blew up')).toBeTruthy();
    expect(saveForm).not.toHaveBeenCalled();
  });

  test('the imported form is named after the activity and tagged Dutch', async () => {
    fetchFormScaffold.mockResolvedValue({ id: 'scaffold', components: [] });

    await openWithSubmissionRule();
    await userEvent.click(screen.getByRole('button', { name: /Import into LDE/ }));

    await vi.waitFor(() => expect(saveForm).toHaveBeenCalled());
    expect(saveForm).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'form_dso_11',
        name: 'Aanvraag — Submission requirements',
        language: 'nl',
        status: 'dso',
      })
    );
  });
});

describe('DsoExplorer — Activities toolbar', () => {
  async function openActivities() {
    getActiviteiten.mockResolvedValue(emptyResult());
    await openTab(/Activities/);
    await screen.findByText('Valid on');
  }

  test('a date is converted to the DSO day-month-year format on Load', async () => {
    await openActivities();

    const dateField = document.querySelector('input[type="date"]') as HTMLInputElement;
    await userEvent.type(dateField, '2026-03-14');
    await userEvent.click(screen.getByRole('button', { name: 'Load' }));

    await vi.waitFor(() =>
      expect(getActiviteiten).toHaveBeenLastCalledWith('14-03-2026', 1, 'pre')
    );
  });

  test('Load re-queries by OIN while a location preset is active', async () => {
    getActiviteitenByOin.mockResolvedValue(emptyResult());
    await openActivities();
    await selectAuthority('Provincie', 'Flevoland');
    getActiviteitenByOin.mockClear();

    await userEvent.click(screen.getByRole('button', { name: 'Load' }));

    await vi.waitFor(() => expect(getActiviteitenByOin).toHaveBeenCalled());
  });

  test('clicking the active preset again returns to the unfiltered list', async () => {
    getActiviteitenByOin.mockResolvedValue(emptyResult());
    await openActivities();

    await selectAuthority('Gemeente', 'Ede');
    expect(await screen.findByPlaceholderText(/Filter Ede activities/)).toBeTruthy();

    await clearAuthority();

    await vi.waitFor(() =>
      expect(screen.queryByPlaceholderText(/Filter Ede activities/)).toBeNull()
    );
  });

  test('the name filter can be cleared with its own button', async () => {
    getActiviteitenByOin.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    await openActivities();
    await selectAuthority('Provincie', 'Gelderland');
    await screen.findByText('Kapvergunning');

    await userEvent.type(screen.getByPlaceholderText(/Filter Gelderland/), 'zzz');
    expect(screen.getByText(/No activities matching/)).toBeTruthy();

    const clearFilter = screen
      .getByPlaceholderText(/Filter Gelderland/)
      .closest('div')!.parentElement!;
    await userEvent.click(within(clearFilter).getByRole('button', { name: 'Clear' }));

    expect(screen.getByText('Kapvergunning')).toBeTruthy();
  });

  test('an empty authority set gets its own message in OIN mode', async () => {
    getActiviteitenByOin.mockResolvedValue(emptyResult());
    await openActivities();

    await selectAuthority('Gemeente', 'Lelystad');

    expect(
      await screen.findByText('No activities found for this authority on the selected date.')
    ).toBeTruthy();
  });

  test('OIN mode reports a count instead of a page number and hides pagination', async () => {
    getActiviteitenByOin.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: true,
    });
    await openActivities();

    await selectAuthority('Gemeente', 'Lelystad');

    expect(await screen.findByText('1 activities')).toBeTruthy();
    await userEvent.type(screen.getByPlaceholderText(/Filter Lelystad/), 'Kap');
    expect(screen.getByText('1 of 1 activities')).toBeTruthy();
  });

  test('the Inspect button opens the detail panel for a pasted URN', async () => {
    getActiviteitDetail.mockResolvedValue({
      urn: 'urn:manual',
      omschrijving: 'Manual activity',
      verfijnbaar: false,
    });
    await openActivities();

    const field = screen.getByPlaceholderText('Paste URN to inspect directly…');
    expect(screen.getByRole('button', { name: 'Inspect' })).toBeDisabled();

    await userEvent.type(field, 'urn:manual');
    await userEvent.click(screen.getByRole('button', { name: 'Inspect' }));

    expect(await screen.findByText('Manual activity', { selector: 'p' })).toBeTruthy();
  });

  test('pressing Enter on a blank URN field does nothing', async () => {
    await openActivities();

    await userEvent.type(screen.getByPlaceholderText('Paste URN to inspect directly…'), '{Enter}');

    expect(screen.queryByText('Activity detail')).toBeNull();
  });

  test('a row shows its parent URN and can be deselected by clicking again', async () => {
    getActiviteiten.mockResolvedValue({
      items: [
        {
          urn: 'urn:a:kid',
          omschrijving: 'Kind',
          _links: {
            bovenliggendeActiviteit: { href: 'https://dso.example/activiteiten/urn%3Aa%3Aouder' },
          },
        },
      ],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    getActiviteitDetail.mockResolvedValue({
      urn: 'urn:a:kid',
      omschrijving: 'Kind',
      verfijnbaar: false,
    });
    await openTab(/Activities/);

    expect(await screen.findByText(/↳ urn:a:ouder/)).toBeTruthy();

    await userEvent.click(screen.getByText('Kind'));
    await screen.findByText('Activity detail');

    // Scoped to <p> elements and taking the first (DOM order: list row, then
    // the detail panel's own header) — once selected, selectedName also
    // shows as a same-text pill on the Quality Profile tab button (README
    // §1's selection hint, a <span>), so an unscoped getAllByText('Kind')[0]
    // would now hit that pill instead of the list row.
    await userEvent.click(screen.getAllByText('Kind', { selector: 'p' })[0]);
    await vi.waitFor(() => expect(screen.queryByText('Activity detail')).toBeNull());
  });

  test('the list error is surfaced when the activities query fails', async () => {
    getActiviteiten.mockRejectedValue(new Error('activities down'));
    await openTab(/Activities/);

    expect(await screen.findByText('activities down')).toBeTruthy();
  });

  test('paging forward reloads the list and clears the selection', async () => {
    getActiviteiten.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: true,
    });
    await openTab(/Activities/);
    await screen.findByText('Kapvergunning');

    const [prev, next] = screen.getAllByRole('button').slice(-2);
    expect(prev).toBeDisabled();
    await userEvent.click(next);

    await vi.waitFor(() => expect(getActiviteiten).toHaveBeenLastCalledWith(undefined, 2, 'pre'));
    expect(screen.getByText('Page 2 · 1 items')).toBeTruthy();
  });

  test('changing Level repopulates Authority and clears the results', async () => {
    getActiviteitenByOin.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    await openActivities();
    await selectAuthority('Gemeente', 'Lelystad');
    await screen.findByText('Kapvergunning');

    await userEvent.selectOptions(screen.getByLabelText('Level'), 'Provincie');

    // Authority resets to the placeholder and no longer offers a gemeente.
    const authoritySelect = screen.getByLabelText('Authority') as HTMLSelectElement;
    expect(authoritySelect.value).toBe('');
    expect(screen.queryByRole('option', { name: 'Lelystad' })).toBeNull();
    expect(screen.getByRole('option', { name: 'Flevoland' })).toBeTruthy();

    // The previous result set is cleared, and nothing is auto-loaded.
    expect(screen.queryByText('Kapvergunning')).toBeNull();
  });

  test('choosing an authority calls getActiviteitenByOin with its OIN', async () => {
    getActiviteitenByOin.mockResolvedValue(emptyResult());
    await openActivities();

    await selectAuthority('Provincie', 'Zuid-Holland');

    await vi.waitFor(() =>
      expect(getActiviteitenByOin).toHaveBeenCalledWith(
        '00000001002306608000',
        'pre',
        expect.any(String)
      )
    );
  });

  test('Authority option labels carry no level prefix, so native type-ahead works on the short name', async () => {
    await openActivities();

    await userEvent.selectOptions(screen.getByLabelText('Level'), 'Gemeente');
    const options = screen
      .getAllByRole('option')
      .filter((o) => (o as HTMLOptionElement).value !== '')
      // Scope to the Authority <select> only — the Level <select>'s own
      // options ("Gemeente", "Provincie", …) are also <option> elements.
      .filter((o) => o.closest('select') === screen.getByLabelText('Authority'));

    expect(options.length).toBeGreaterThan(0);
    for (const o of options) {
      expect(o.textContent).not.toMatch(/^Gemeente\s/);
    }
    expect(options.some((o) => o.textContent === 'Lelystad')).toBe(true);

    await userEvent.selectOptions(screen.getByLabelText('Level'), 'Provincie');
    const provincieOptions = screen
      .getAllByRole('option')
      .filter((o) => o.closest('select') === screen.getByLabelText('Authority'));
    for (const o of provincieOptions) {
      expect(o.textContent).not.toMatch(/^Provincie\s/);
    }
    expect(provincieOptions.some((o) => o.textContent === 'Zuid-Holland')).toBe(true);
  });
});

// ─── Selected authority survives a tab switch (README: same as selectedUrn) ─
//
// ActiviteitenTab remounts every time the user switches back to it, and its
// mount effect used to unconditionally clear authorityOin and reload the
// unfiltered date-based list — wiping the user's authority choice on every
// round trip through Quality Profile. authorityOin is lifted into
// DsoExplorer (like selectedUrn), so it is spared the same way now: on
// remount, an authority that is still selected has its filtered list
// restored instead.

describe('DsoExplorer — Activities tab: authority survives a tab switch', () => {
  test('switching Activities → Quality Profile → Activities preserves the selected authority and its filtered list', async () => {
    getActiviteitenByOin.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    await openTab(/Activities/);
    await screen.findByText('Valid on');
    await selectAuthority('Gemeente', 'Lelystad');
    await screen.findByText('Kapvergunning');
    getActiviteitenByOin.mockClear();

    await userEvent.click(screen.getByRole('button', { name: /Quality Profile/ }));
    await screen.findByText('No activity selected');

    await userEvent.click(screen.getByRole('button', { name: 'Activities' }));

    // The Authority select still reflects Lelystad (not reset to the
    // placeholder), and its filtered list was restored — not the
    // unfiltered date-based list the old mount effect fell back to.
    await vi.waitFor(() =>
      expect((screen.getByLabelText('Authority') as HTMLSelectElement).value).not.toBe('')
    );
    expect(await screen.findByText('Kapvergunning')).toBeTruthy();
    expect(getActiviteitenByOin).toHaveBeenCalled();
  });

  test('changing Level after that round trip still clears the authority', async () => {
    getActiviteitenByOin.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    await openTab(/Activities/);
    await screen.findByText('Valid on');
    await selectAuthority('Gemeente', 'Lelystad');
    await screen.findByText('Kapvergunning');

    await userEvent.click(screen.getByRole('button', { name: /Quality Profile/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Activities' }));
    await screen.findByText('Kapvergunning');

    await userEvent.selectOptions(screen.getByLabelText('Level'), 'Provincie');

    const authoritySelect = screen.getByLabelText('Authority') as HTMLSelectElement;
    expect(authoritySelect.value).toBe('');
    expect(screen.queryByText('Kapvergunning')).toBeNull();
  });

  // Regression test for the blank-select bug: `level` used to be local to
  // ActiviteitenTab, so it reset to 'gemeente' on every remount while the
  // lifted `authorityOin` did not. Picking a non-gemeente authority (like
  // the round-trip test above does with Gemeente/Lelystad — the default
  // level — would never have caught this) and switching tabs used to leave
  // the Authority select showing a value that wasn't among its own
  // (now-gemeente) options, i.e. rendered blank, while the list below still
  // showed the provincie's activities.
  test('switching tabs and back preserves a non-default Level, and the Authority select value is among its rendered options', async () => {
    getActiviteitenByOin.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Zuid-Hollandse activiteit' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    await openTab(/Activities/);
    await screen.findByText('Valid on');
    await selectAuthority('Provincie', 'Zuid-Holland');
    await screen.findByText('Zuid-Hollandse activiteit');
    getActiviteitenByOin.mockClear();

    await userEvent.click(screen.getByRole('button', { name: /Quality Profile/ }));
    await screen.findByText('No activity selected');

    await userEvent.click(screen.getByRole('button', { name: 'Activities' }));

    // The Level select still shows provincie, not the gemeente default.
    const levelSelect = screen.getByLabelText('Level') as HTMLSelectElement;
    await vi.waitFor(() => expect(levelSelect.value).toBe('provincie'));

    // The Authority select's value must correspond to one of its own
    // rendered options — not merely be non-empty — since a stale value that
    // matches no option is exactly what rendered blank before the fix.
    const authoritySelect = screen.getByLabelText('Authority') as HTMLSelectElement;
    const optionValues = Array.from(authoritySelect.options).map((o) => o.value);
    expect(authoritySelect.value).not.toBe('');
    expect(optionValues).toContain(authoritySelect.value);
    expect(screen.getByRole('option', { name: 'Zuid-Holland' })).toBeTruthy();

    // And the filtered list is still Zuid-Holland's, not reloaded unfiltered.
    expect(await screen.findByText('Zuid-Hollandse activiteit')).toBeTruthy();
    expect(getActiviteitenByOin).toHaveBeenCalled();
  });

  test('changing Level clears the authority, the results and the open activity selection', async () => {
    getActiviteitenByOin.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    getActiviteitDetail.mockResolvedValue({
      urn: 'a1',
      omschrijving: 'Kapvergunning',
      verfijnbaar: false,
    });
    await openTab(/Activities/);
    await screen.findByText('Valid on');
    await selectAuthority('Gemeente', 'Lelystad');
    await userEvent.click(await screen.findByText('Kapvergunning'));
    await screen.findByText('Activity detail');

    await userEvent.selectOptions(screen.getByLabelText('Level'), 'Provincie');

    const authoritySelect = screen.getByLabelText('Authority') as HTMLSelectElement;
    expect(authoritySelect.value).toBe('');
    expect(screen.queryByText('Activity detail')).toBeNull();
    expect(screen.queryByText('Kapvergunning')).toBeNull();
  });
});

describe('DsoExplorer — authorityLabel for a non-preset (register-only) authority', () => {
  test('an authority the register carries an OIN for, but which was never one of the old chips, is labelled by its register name', async () => {
    fetchToepasbareRegels.mockResolvedValue({
      items: [{ identifier: 9, begindatum: '2024-02-01', sttrVersie: 2 }],
    });
    getActiviteitDetail.mockResolvedValue({
      urn: 'urn:a:zh',
      omschrijving: 'Zuid-Hollandse activiteit',
      verfijnbaar: false,
      bestuursorgaan: {
        oin: '00000001002306608000',
        bestuurslaag: 'provincie',
        organisatieType: 'PV',
        organisatieCode: '28',
      },
      regelBeheerObjecten: [{ typering: 'conclusie', functioneleStructuurRef: 'fs-1' }],
    });
    getActiviteiten.mockResolvedValue(emptyResult());
    await openTab(/Activities/);
    await screen.findByText('Valid on');
    await userEvent.type(
      screen.getByPlaceholderText('Paste URN to inspect directly…'),
      'urn:a:zh{Enter}'
    );

    const publish = await screen.findByRole('link', { name: /Publish via CPSV Editor/ });
    expect(publish.getAttribute('href')).toContain('authority=Zuid-Holland');
  });
});

function minimalDossier(overrides: Record<string, unknown> = {}) {
  return {
    urn: 'a1',
    omschrijving: 'Kapvergunning',
    bestuursorgaan: null,
    legalSource: {
      available: true,
      regelingIdentificatie: null,
      regelingTitel: null,
      juridischeRegels: [],
    },
    annotation: {
      identificatie: null,
      naam: null,
      groep: null,
      symboolcode: null,
      bovenliggendeActiviteitRef: null,
    },
    rtrLocaties: [],
    childActivityUrns: [],
    decisionCriteria: null,
    submissionRequirements: null,
    provenance: {
      env: 'pre',
      datum: null,
      regelingIdentificatie: null,
      fetchedAt: '2026-09-22T00:00:00.000Z',
      failures: [],
    },
    qualityProfile: {
      urn: 'a1',
      activityIdentity: 'semantic',
      legalTraceability: { rules: 0, withWId: 0, withArticleText: 0 },
      crossLayerConsistency: { sharedObjects: [] },
      ruleSets: { conclusie: null, indieningsvereisten: null },
    },
    ...overrides,
  };
}

describe('DsoExplorer — Quality Profile tab', () => {
  async function selectActivity() {
    getActiviteiten.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    getActiviteitDetail.mockResolvedValue({
      urn: 'a1',
      omschrijving: 'Kapvergunning',
      verfijnbaar: true,
    });
    getActiviteitDossier.mockResolvedValue(minimalDossier());
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');
    await userEvent.click(screen.getByRole('button', { name: /Activities/ }));
    await userEvent.click(await screen.findByText('Kapvergunning'));
    await screen.findByText('Activity detail');
  }

  test('the tab button renders and switches tabs when clicked', async () => {
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');

    await userEvent.click(screen.getByRole('button', { name: /Quality Profile/ }));

    expect(await screen.findByText('No activity selected')).toBeTruthy();
  });

  test('with no selection, shows the empty state, and Go to Activities switches to the Activities tab', async () => {
    searchBegrippen.mockResolvedValue(emptyResult());
    getActiviteiten.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');

    await userEvent.click(screen.getByRole('button', { name: /Quality Profile/ }));
    await screen.findByText('No activity selected');
    expect(
      screen.getByText('Select an activity in the Activities tab — its quality profile opens here.')
    ).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Go to Activities' }));

    expect(await screen.findByText('Valid on')).toBeTruthy();
  });

  test('selection survives a tab switch', async () => {
    await selectActivity();

    await userEvent.click(screen.getByRole('button', { name: /Quality Profile/ }));
    expect(await screen.findByText('Kapvergunning')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Activities' }));

    expect(await screen.findByText('Activity detail')).toBeTruthy();
  });

  test('the selection-hint pill appears on the tab button elsewhere, and not while Quality Profile itself is active', async () => {
    await selectActivity();

    const qualityTabButton = screen.getByRole('button', { name: /Quality Profile/ });
    expect(within(qualityTabButton).getByText('Kapvergunning')).toBeTruthy();

    await userEvent.click(qualityTabButton);

    expect(within(qualityTabButton).queryByText('Kapvergunning')).toBeNull();
  });

  test('changing Authority still clears the selection', async () => {
    getActiviteitenByOin.mockResolvedValue(emptyResult());
    await selectActivity();

    await selectAuthority('Gemeente', 'Lelystad');

    await vi.waitFor(() => expect(screen.queryByText('Activity detail')).toBeNull());
  });
});

// ─── Activities detail panel: Quality profile teaser (README §2) ───────────
//
// The dossier call is expensive (it fans out across three upstream APIs
// including Ozon), so per design_handoff_dso_quality_profile/README.md §2
// and the "Interactions and behaviour" section, selecting an activity must
// never trigger it — the teaser reads the cache only, via the synchronous
// getCachedActiviteitDossier, and otherwise offers a "Load quality profile"
// link. getCachedActiviteitDossier is mocked directly here (rather than
// relying on dsoService's real in-memory cache, which getActiviteitDossier's
// own mock never populates) so each test controls exactly what is "cached".

/** counts of items by naming class, built for the teaser's stacked bar/sum. */
describe('DsoExplorer — opened by a link', () => {
  const urn = 'nl.imow-gm0995.activiteit.HoutopstandVellen';

  test('opens the Quality Profile of the activity, for the date and environment of the link', async () => {
    getActiviteitDossier.mockResolvedValue(minimalDossier());
    getActiviteitenByOin.mockResolvedValue(emptyResult());
    const link = parseDsoDeepLink(`?view=dso&tab=quality&datum=02-12-2026&urn=${urn}`);
    render(<DsoExplorer env="prod" link={link} />);

    await waitFor(() => expect(getActiviteitDossier).toHaveBeenCalled());
    const call = getActiviteitDossier.mock.calls[0];
    expect(call).toEqual(expect.arrayContaining([urn, '02-12-2026', 'prod']));
    expect(searchBegrippen).not.toHaveBeenCalled();

    // Activities shows where the link came from: the same gemeente and date.
    getActiviteitDetail.mockResolvedValue({ urn, omschrijving: 'Boom kappen' });
    await userEvent.click(screen.getByRole('button', { name: /^Activities/ }));
    const level = screen.getByLabelText('Level') as HTMLSelectElement;
    const authority = screen.getByLabelText('Authority') as HTMLSelectElement;
    expect(level.value).toBe('gemeente');
    expect(authority.selectedOptions[0].textContent).toBe('Lelystad');
    expect(getActiviteitenByOin).toHaveBeenCalledWith(authority.value, 'prod', '02-12-2026');
    expect(screen.getByDisplayValue('2026-12-02')).toBeTruthy();
  });

  test('a link with nothing usable in it opens the DSO Explorer as usual', async () => {
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer link={parseDsoDeepLink('?view=dso')} />);
    expect(await screen.findByPlaceholderText('Search concepts…')).toBeTruthy();
  });
});

function decisionItems(semanticCount: number, opaqueCount: number) {
  return [
    ...Array.from({ length: semanticCount }, (_, i) => ({ name: `d-sem-${i}`, class: 'semantic' })),
    ...Array.from({ length: opaqueCount }, (_, i) => ({
      name: `d-opq-${i}`,
      class: 'opaque-dangling',
    })),
  ];
}

function inputItems(semanticCount: number, opaqueCount: number) {
  return [
    ...Array.from({ length: semanticCount }, (_, i) => ({
      name: `i-sem-${i}`,
      class: 'semantic',
      question: 'Q?',
    })),
    ...Array.from({ length: opaqueCount }, (_, i) => ({
      name: `i-opq-${i}`,
      class: 'opaque-dangling',
      question: null,
    })),
  ];
}

// The gm0995 (Lelystad) reference dossier's figures — same ones asserted in
// QualityProfileTab.test.tsx's own Scorecard tests: Conclusie 3/7 decisions,
// 0/5 inputs semantic; Indieningsvereisten 1/21 decisions, 0/10 inputs
// semantic. Summed across both rule sets (this teaser is the one place that
// happens): decisions 3+1=4 semantic of 7+21=28; inputs 0+0=0 semantic of
// 5+10=15.
function gm0995TeaserRuleSets() {
  return {
    conclusie: {
      decisionNaming: { total: 7, semantic: 3, opaque: 4, items: decisionItems(3, 4) },
      inputNaming: { total: 5, semantic: 0, opaque: 5, items: inputItems(0, 5) },
      labelCoverage: { inputs: 5, withQuestion: 5 },
      refResolvability: { total: 1, resolved: 1, dangling: 0 },
    },
    indieningsvereisten: {
      decisionNaming: { total: 21, semantic: 1, opaque: 20, items: decisionItems(1, 20) },
      inputNaming: { total: 10, semantic: 0, opaque: 10, items: inputItems(0, 10) },
      labelCoverage: { inputs: 10, withQuestion: 7 },
      refResolvability: { total: 0, resolved: 0, dangling: 0 },
    },
  };
}

function gm0995TeaserDossier() {
  return minimalDossier({
    urn: 'a1',
    qualityProfile: {
      urn: 'a1',
      activityIdentity: 'semantic',
      legalTraceability: { rules: 10, withWId: 10, withArticleText: 10 },
      crossLayerConsistency: { sharedObjects: [] },
      ruleSets: gm0995TeaserRuleSets(),
    },
  });
}

describe('DsoExplorer — Activities detail panel: Quality profile teaser', () => {
  async function selectActivity() {
    getActiviteiten.mockResolvedValue({
      items: [{ urn: 'a1', omschrijving: 'Kapvergunning' }],
      page: { number: 1, size: 10 },
      hasNext: false,
    });
    getActiviteitDetail.mockResolvedValue({
      urn: 'a1',
      omschrijving: 'Kapvergunning',
      verfijnbaar: true,
    });
    searchBegrippen.mockResolvedValue(emptyResult());
    render(<DsoExplorer />);
    await screen.findByPlaceholderText('Search concepts…');
    await userEvent.click(screen.getByRole('button', { name: /Activities/ }));
    await userEvent.click(await screen.findByText('Kapvergunning'));
    await screen.findByText('Activity detail');
  }

  test('selecting an activity does not call getActiviteitDossier, and offers "Load quality profile" instead', async () => {
    await selectActivity();

    await screen.findByText('Quality profile');
    expect(screen.getByRole('button', { name: 'Load quality profile' })).toBeTruthy();
    expect(getActiviteitDossier).not.toHaveBeenCalled();
  });

  test('a cached dossier renders the teaser with figures summed across both rule sets', async () => {
    getCachedActiviteitDossier.mockReturnValue(gm0995TeaserDossier());
    await selectActivity();

    expect(await screen.findByText('4/28 semantic')).toBeTruthy(); // Decision naming
    expect(screen.getByText('0/15 semantic')).toBeTruthy(); // Input naming
    expect(screen.getByText('Decision naming')).toBeTruthy();
    expect(screen.getByText('Input naming')).toBeTruthy();
    // Cached, so still no fetch.
    expect(getActiviteitDossier).not.toHaveBeenCalled();
  });

  test('"Open in Quality Profile ›" switches to the Quality Profile tab for the same activity', async () => {
    getCachedActiviteitDossier.mockReturnValue(gm0995TeaserDossier());
    getActiviteitDossier.mockResolvedValue(gm0995TeaserDossier());
    await selectActivity();
    await screen.findByText('4/28 semantic');

    await userEvent.click(screen.getByRole('button', { name: /Open in Quality Profile/ }));

    // Unique to the Quality Profile tab's context toolbar.
    expect(await screen.findByText('Compare with')).toBeTruthy();
  });

  test('clicking "Load quality profile" fetches once and then renders the teaser', async () => {
    getActiviteitDossier.mockResolvedValue(gm0995TeaserDossier());
    await selectActivity();
    await screen.findByText('Quality profile');

    await userEvent.click(screen.getByRole('button', { name: 'Load quality profile' }));

    expect(await screen.findByText('4/28 semantic')).toBeTruthy();
    expect(getActiviteitDossier).toHaveBeenCalledTimes(1);
  });
});
