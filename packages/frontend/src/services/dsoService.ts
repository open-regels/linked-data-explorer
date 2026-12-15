// packages/frontend/src/services/dsoService.ts

import { getConfig } from '../config';

const apiBase = () => getConfig().backendUrl;

export interface DsoBegrip {
  uri: string;
  naam: string;
  term?: string;
  definitie?: string | null;
  uitleg?: string | null;
  trefwoorden?: string[];
  conceptschema?: string;
  begindatumGeldigheid?: string;
  einddatumGeldigheid?: string | null;
}

export interface DsoActiviteit {
  urn: string;
  omschrijving?: string;
  beginDatum?: string;
  eindDatum?: string | null;
  _links?: {
    bovenliggendeActiviteit?: { href: string } | null;
  };
}

export interface DsoRegelbeheerobject {
  urn?: string;
  omschrijving?: string;
  // RTR API returns capitalized ("Conclusie"); accept both forms.
  typering:
    | 'conclusie'
    | 'indieningsvereisten'
    | 'maatregelen'
    | 'Conclusie'
    | 'Indieningsvereisten'
    | 'Maatregelen';
  functioneleStructuurRef?: string;
}

export interface DsoActiviteitDetail extends DsoActiviteit {
  verfijnbaar?: boolean;
  bestuursorgaan?: {
    oin: string;
    bestuurslaag: string;
    organisatieType: string;
    organisatieCode: string;
  };
  regelBeheerObjecten?: DsoRegelbeheerobject[];
  locaties?: { identificatie: string; beginDatum?: string }[];
  _links?: {
    self?: { href: string };
    bovenliggendeActiviteit?: { href: string } | null;
    onderliggendeActiviteiten?: { href: string }[];
  };
}

/** Extract the activiteit URN from a HAL href like ...activiteiten/{urn}?datum=... */
export function urnFromHref(href: string): string {
  const match = href.match(/activiteiten\/([^?]+)/);
  return match ? decodeURIComponent(match[1]) : href;
}

export interface DsoPage {
  number: number;
  size: number;
}

export interface BegrippenResult {
  items: DsoBegrip[];
  page: DsoPage;
  hasNext: boolean;
}

export interface ActiviteitenResult {
  items: DsoActiviteit[];
  page: DsoPage;
  hasNext: boolean;
}

export type DsoEnv = 'pre' | 'prod';

async function get<T>(path: string, env: DsoEnv = 'pre'): Promise<T> {
  const res = await fetch(`${apiBase()}${path}`, {
    headers: { 'X-Dso-Env': env },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const envelope = (await res.json()) as { success: boolean; data: T };
  if (!envelope.success) throw new Error('DSO request failed');
  return envelope.data;
}

export async function searchBegrippen(
  zoekTerm: string,
  page = 1,
  env: DsoEnv = 'pre'
): Promise<BegrippenResult> {
  const params = new URLSearchParams({ page: String(page), pageSize: '20' });
  if (zoekTerm.trim()) params.set('zoekTerm', zoekTerm.trim());
  const raw = await get<Record<string, unknown>>(`/v1/dso/begrippen?${params}`, env);
  const embedded = (raw as { _embedded?: { begrippen?: DsoBegrip[] } })._embedded;
  const pageInfo = (raw as { page?: DsoPage }).page ?? { number: page, size: 10 };
  const links = (raw as { _links?: { next?: { href?: string | null } } })._links;
  return {
    items: embedded?.begrippen ?? [],
    page: pageInfo,
    hasNext: !!links?.next?.href,
  };
}

export async function getActiviteitenByOin(
  oin: string,
  env: DsoEnv = 'pre',
  datum?: string
): Promise<ActiviteitenResult> {
  const res = await fetch(`${apiBase()}/v1/dso/activiteiten/oin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Dso-Env': env },
    body: JSON.stringify({ oin, datum }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const envelope = (await res.json()) as { success: boolean; data: Record<string, unknown> };
  if (!envelope.success) throw new Error('DSO OIN request failed');
  return parseActiviteitenResult(envelope.data);
}

export async function zoekActiviteiten(
  opts: {
    datum?: string;
    lat?: number;
    lon?: number;
    page?: number;
    pageSize?: number;
  },
  env: DsoEnv = 'pre'
): Promise<ActiviteitenResult> {
  const res = await fetch(`${apiBase()}/v1/dso/activiteiten/zoek`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Dso-Env': env },
    body: JSON.stringify(opts),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const envelope = (await res.json()) as { success: boolean; data: Record<string, unknown> };
  if (!envelope.success) throw new Error('DSO search failed');
  const raw = envelope.data;
  const embedded = (raw as { _embedded?: { activiteiten?: DsoActiviteit[] } })._embedded;
  const pageInfo = (raw as { page?: DsoPage }).page ?? {
    number: opts.page ?? 1,
    size: opts.pageSize ?? 20,
  };
  const links = (raw as { _links?: { next?: { href?: string | null } } })._links;
  return {
    items: embedded?.activiteiten ?? [],
    page: pageInfo,
    hasNext: !!links?.next?.href,
  };
}

// ---------------------------------------------------------------------------
// Zoekinterface — werkzaamheden
// ---------------------------------------------------------------------------

export interface DsoWerkzaamheid {
  urn: string;
  functioneleStructuurRef?: string;
  omschrijving?: string;
  trefwoorden?: string[];
}

export interface DsoWerkzaamheidVersie {
  urn: string;
  omschrijving: string;
  beginDatum: string;
  eindDatum?: string | null;
  trefwoorden?: string[];
  logischeRelaties?: { urn: string; omschrijving?: string }[];
}

export interface WerkzaamhedenZoekResult {
  items: DsoWerkzaamheid[];
  hasNext: boolean;
  page: DsoPage;
}

export async function zoekWerkzaamheden(
  zoekterm: string,
  page = 1,
  env: DsoEnv = 'pre'
): Promise<WerkzaamhedenZoekResult> {
  const res = await fetch(`${apiBase()}/v1/dso/werkzaamheden/zoek`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Dso-Env': env },
    body: JSON.stringify({ zoekterm: zoekterm.trim() || undefined, page, pageSize: 20 }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const envelope = (await res.json()) as { success: boolean; data: Record<string, unknown> };
  if (!envelope.success) throw new Error('DSO search failed');
  const raw = envelope.data;
  const embedded = (raw as { _embedded?: { werkzaamheden?: DsoWerkzaamheid[] } })._embedded;
  const pageInfo = (raw as { page?: DsoPage }).page ?? { number: page, size: 20 };
  const links = (raw as { _links?: { next?: { href?: string | null } } })._links;
  return {
    items: embedded?.werkzaamheden ?? [],
    page: pageInfo,
    hasNext: !!links?.next?.href,
  };
}

export async function suggereerWerkzaamheden(
  zoekterm: string,
  env: DsoEnv = 'pre'
): Promise<string[]> {
  const res = await fetch(`${apiBase()}/v1/dso/werkzaamheden/suggereer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Dso-Env': env },
    body: JSON.stringify({ zoekterm }),
  });
  if (!res.ok) return [];
  const envelope = (await res.json()) as { success: boolean; data: unknown };
  // Suggestions response is a flat array of strings
  if (!envelope.success) return [];
  return Array.isArray(envelope.data) ? (envelope.data as string[]) : [];
}

export async function getWerkzaamheidDetail(
  urn: string,
  env: DsoEnv = 'pre'
): Promise<DsoWerkzaamheidVersie[]> {
  const res = await fetch(`${apiBase()}/v1/dso/werkzaamheden/${encodeURIComponent(urn)}`, {
    headers: { 'X-Dso-Env': env },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const envelope = (await res.json()) as { success: boolean; data: Record<string, unknown> };
  if (!envelope.success) throw new Error('DSO request failed');
  const raw = envelope.data;
  const embedded = (
    raw as {
      _embedded?: { werkzaamheidversies?: DsoWerkzaamheidVersie[] };
    }
  )._embedded;
  return embedded?.werkzaamheidversies ?? [];
}

export async function getActiviteitDetail(
  urn: string,
  datum?: string,
  env: DsoEnv = 'pre'
): Promise<DsoActiviteitDetail> {
  const params = new URLSearchParams();
  if (datum) params.set('datum', datum);
  return get<DsoActiviteitDetail>(`/v1/dso/activiteiten/${encodeURIComponent(urn)}?${params}`, env);
}

function parseActiviteitenResult(raw: Record<string, unknown>): ActiviteitenResult {
  const embedded = (raw as { _embedded?: { activiteiten?: DsoActiviteit[] } })._embedded;
  const pageInfo = (raw as { page?: DsoPage }).page ?? { number: 1, size: 20 };
  const links = (raw as { _links?: { next?: { href?: string | null } } })._links;
  return {
    items: embedded?.activiteiten ?? [],
    page: pageInfo,
    hasNext: !!links?.next?.href,
  };
}

export async function getActiviteiten(
  datum?: string,
  page = 1,
  env: DsoEnv = 'pre'
): Promise<ActiviteitenResult> {
  const params = new URLSearchParams({ page: String(page), pageSize: '20' });
  if (datum) params.set('datum', datum);
  const raw = await get<Record<string, unknown>>(`/v1/dso/activiteiten?${params}`, env);
  return parseActiviteitenResult(raw);
}

// ---------------------------------------------------------------------------
// Uitvoeren Gegevens API — Toepasbare Regels
// ---------------------------------------------------------------------------

export interface DsoToepasbareRegel {
  identifier: number;
  functioneleStructuurRef?: string;
  begindatum?: string;
  sttrVersie?: number;
  oin?: string;
  _links?: Record<string, { href: string }>;
}

export interface ToepasbareRegelsResult {
  items: DsoToepasbareRegel[];
}

function parseToepasbareRegelsResult(raw: Record<string, unknown>): ToepasbareRegelsResult {
  // HAL envelope: _embedded.toepasbareRegelsList or similar; fall back to array at root
  const embedded = (raw as { _embedded?: Record<string, unknown> })._embedded;
  const list: unknown =
    embedded?.toepasbareRegelsList ?? embedded?.toepasbareRegels ?? (Array.isArray(raw) ? raw : []);
  return { items: Array.isArray(list) ? (list as DsoToepasbareRegel[]) : [] };
}

export async function fetchToepasbareRegels(
  functioneleStructuurRef: string,
  env: DsoEnv = 'pre'
): Promise<ToepasbareRegelsResult> {
  const params = new URLSearchParams({ functioneleStructuurRef });
  const raw = await get<Record<string, unknown>>(`/v1/dso/toepasbare-regels?${params}`, env);
  return parseToepasbareRegelsResult(raw);
}

/** Returns a URL to download the raw STTR XML for a given toepasbare-regel identifier. */
export function sttrDownloadUrl(identifier: number, env: DsoEnv): string {
  return `${apiBase()}/v1/dso/toepasbare-regels/${identifier}/sttr${env === 'prod' ? '?env=prod' : ''}`;
}

/** Returns a URL to download the extracted DMN for a given toepasbare-regel identifier. */
export function dmnDownloadUrl(identifier: number, env: DsoEnv): string {
  return `${apiBase()}/v1/dso/toepasbare-regels/${identifier}/dmn${env === 'prod' ? '?env=prod' : ''}`;
}

export interface FormScaffold {
  schemaVersion: number;
  id: string;
  components: unknown[];
  type: string;
}

export async function fetchFormScaffold(
  identifier: number,
  formId: string,
  env: DsoEnv = 'pre'
): Promise<FormScaffold> {
  const params = new URLSearchParams({ formId });
  return get<FormScaffold>(`/v1/dso/toepasbare-regels/${identifier}/form-scaffold?${params}`, env);
}

// ---------------------------------------------------------------------------
// Dossier — Quality Profile
// ---------------------------------------------------------------------------
//
// Frontend copies of the backend `Dossier` and `QualityProfile` shapes
// (packages/backend/src/services/dossier.service.ts and quality.service.ts).
// Mirrored field-for-field, including nullability.

export interface ResolvedLocatie {
  identificatie: string;
  naam: string | null;
}

export interface JuridischeRegelEntry {
  identificatie: string;
  kwalificatie: string | null;
  idealisatie: string | null;
  regeltekstRef: string;
  wId: string | null;
  locaties: ResolvedLocatie[];
  articleText: string | null;
}

export interface LegalSource {
  available: boolean;
  regelingIdentificatie: string | null;
  regelingTitel: string | null;
  juridischeRegels: JuridischeRegelEntry[];
}

export interface Annotation {
  identificatie: string | null;
  naam: string | null;
  groep: string | null;
  symboolcode: string | null;
  bovenliggendeActiviteitRef: string | null;
}

export interface RuleSet {
  typering: 'Conclusie' | 'Indieningsvereisten';
  identifier: number;
  sttrVersie: number | null;
  begindatum: string | null;
  toestemming: string | null;
  functioneleStructuurRef: string;
  viewerUrl: string;
  dmn: string | null;
}

export interface Provenance {
  env: DsoEnv;
  datum: string | null;
  regelingIdentificatie: string | null;
  fetchedAt: string;
  failures: { step: string; detail: string }[];
}

export interface Dossier {
  urn: string;
  omschrijving: string | null;
  bestuursorgaan: { code: string; oin: string | null } | null;
  legalSource: LegalSource;
  annotation: Annotation;
  rtrLocaties: string[];
  decisionCriteria: RuleSet | null;
  submissionRequirements: RuleSet | null;
  /**
   * URNs of this activity's own children (RTR `_links.onderliggendeActiviteiten`),
   * in RTR order. Empty when there are none. See
   * packages/backend/src/services/dossier.service.ts's `Dossier` for why
   * this is free — it is already on the step-1 RTR response.
   */
  childActivityUrns: string[];
  provenance: Provenance;
}

export type IdClass = 'semantic' | 'opaque-resolvable' | 'opaque-dangling';

export interface NamingSplit {
  total: number;
  semantic: number;
  opaque: number;
}

export interface DecisionNamingItem {
  name: string;
  class: IdClass;
}

export interface InputNamingItem {
  name: string;
  class: IdClass;
  /** The input's own `vraagTekst`, resolved through its `uitvoeringsregelRef`; `null` if unresolved. */
  question: string | null;
}

export interface DecisionNamingSplit extends NamingSplit {
  items: DecisionNamingItem[];
}

export interface InputNamingSplit extends NamingSplit {
  items: InputNamingItem[];
}

/**
 * The per-DMN measurements for ONE rule set. `null` when the rule set itself
 * is absent, or its DMN could not be extracted — never zero counts, which
 * would say "measured and found nothing" for a rule set never measured.
 */
export interface RuleSetQuality {
  decisionNaming: DecisionNamingSplit;
  inputNaming: InputNamingSplit;
  labelCoverage: { inputs: number; withQuestion: number };
  refResolvability: { total: number; resolved: number; dangling: number };
}

export interface QualityProfile {
  urn: string;
  activityIdentity: IdClass;
  legalTraceability: { rules: number; withWId: number; withArticleText: number };
  crossLayerConsistency: { sharedObjects: string[] };
  ruleSets: {
    conclusie: RuleSetQuality | null;
    indieningsvereisten: RuleSetQuality | null;
  };
}

/** What `GET /v1/dso/activiteiten/:urn/dossier` returns: the Dossier plus its quality profile. */
export interface DsoDossier extends Dossier {
  qualityProfile: QualityProfile;
}

/**
 * Keyed `env|datum|urn`, with `datum` collapsed to `''` when absent so an
 * undefined datum can never collide with — or be mistaken for — a real one.
 *
 * The dossier call fans out across the RTR, two Ozon calls and Uitvoeren
 * Gegevens, so this cache exists purely to make tab switching instant; the
 * backend already caches the upstream calls themselves. No TTL: a stale
 * entry is cleared explicitly, via `clearActiviteitDossierCache`.
 */
const dossierCache = new Map<string, Promise<DsoDossier>>();

/**
 * Mirrors `dossierCache`, but holds the resolved value rather than the
 * in-flight promise — so a caller that must never trigger the (expensive,
 * Ozon-fanning-out) dossier fetch itself can still read an already-cached
 * result synchronously. See `getCachedActiviteitDossier`.
 */
const dossierResolvedCache = new Map<string, DsoDossier>();

function dossierCacheKey(env: DsoEnv, datum: string | undefined, urn: string): string {
  return `${env}|${datum ?? ''}|${urn}`;
}

/** Clears the in-memory dossier cache. For tests, and for a future refresh affordance. */
export function clearActiviteitDossierCache(): void {
  dossierCache.clear();
  dossierResolvedCache.clear();
}

/**
 * Synchronous "is it cached?" read of the dossier cache — never fetches.
 *
 * For UI that must not trigger `getActiviteitDossier`'s call just by
 * rendering (e.g. the Activities detail panel's Quality profile teaser,
 * which would otherwise fan out across three upstream APIs including Ozon
 * merely because the user selected an activity). Returns `undefined` until
 * something else — the Quality Profile tab, or an explicit "Load quality
 * profile" click — has actually fetched and resolved this exact
 * env/datum/urn.
 */
export function getCachedActiviteitDossier(
  urn: string,
  env: DsoEnv = 'pre',
  datum?: string
): DsoDossier | undefined {
  return dossierResolvedCache.get(dossierCacheKey(env, datum, urn));
}

export async function getActiviteitDossier(
  urn: string,
  env: DsoEnv = 'pre',
  datum?: string,
  authority?: string
): Promise<DsoDossier> {
  const key = dossierCacheKey(env, datum, urn);
  const cached = dossierCache.get(key);
  if (cached) return cached;

  const params = new URLSearchParams();
  if (datum) params.set('datum', datum);
  if (authority) params.set('authority', authority);

  const promise = get<DsoDossier>(
    `/v1/dso/activiteiten/${encodeURIComponent(urn)}/dossier?${params}`,
    env
  );
  dossierCache.set(key, promise);
  promise
    .then((d) => {
      dossierResolvedCache.set(key, d);
    })
    .catch(() => {
      // A failed fetch must not poison the cache — drop it so the next call retries.
      dossierCache.delete(key);
    });
  return promise;
}
