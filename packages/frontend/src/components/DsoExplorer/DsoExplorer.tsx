// packages/frontend/src/components/DsoExplorer/DsoExplorer.tsx

import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Gauge,
  Loader2,
  Search,
  TreePine,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import { getConfig } from '../../config';
import {
  authoritiesByLevel,
  AuthorityLevel,
  findAuthorityByOin,
  shortName,
} from '../../data/dsoAuthorities';
import {
  ActiviteitenResult,
  BegrippenResult,
  dmnDownloadUrl,
  DsoActiviteit,
  DsoActiviteitDetail,
  DsoBegrip,
  DsoDossier,
  DsoEnv,
  DsoRegelbeheerobject,
  DsoToepasbareRegel,
  DsoWerkzaamheidVersie,
  fetchFormScaffold,
  fetchToepasbareRegels,
  getActiviteitDetail,
  getActiviteitDossier,
  getActiviteiten,
  getActiviteitenByOin,
  getCachedActiviteitDossier,
  getWerkzaamheidDetail,
  IdClass,
  searchBegrippen,
  sttrDownloadUrl,
  suggereerWerkzaamheden,
  ToepasbareRegelsResult,
  urnFromHref,
  WerkzaamhedenZoekResult,
  zoekWerkzaamheden,
} from '../../services/dsoService';
import { FormService } from '../../services/formService';
import { FormSchema } from '../../types';
import type { DsoDeepLink, DsoTab } from '../../utils/dsoDeepLink';
import QualityProfileTab from './QualityProfileTab';
import { Section } from './shared';
import { NAMING_META, NAMING_ORDER, TONE_TEXT, toneForRatio, TYPERING_META } from './tokens';

// ── Concepts tab ────────────────────────────────────────────────────────────

const BegripCard: React.FC<{ begrip: DsoBegrip }> = ({ begrip }) => (
  <div className="bg-white border border-slate-200 rounded-lg p-4 hover:border-slate-300 transition-colors">
    <div className="flex items-start justify-between gap-2">
      <h3 className="font-semibold text-slate-800 text-sm">{begrip.naam}</h3>
      {begrip.begindatumGeldigheid && (
        <span className="text-[10px] text-slate-400 shrink-0 mt-0.5">
          {begrip.begindatumGeldigheid}
        </span>
      )}
    </div>
    {begrip.definitie && (
      <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{begrip.definitie}</p>
    )}
    {begrip.uitleg && !begrip.definitie && (
      <p className="text-xs text-slate-500 mt-1.5 leading-relaxed italic">{begrip.uitleg}</p>
    )}
    {begrip.trefwoorden && begrip.trefwoorden.length > 0 && (
      <div className="flex flex-wrap gap-1 mt-2">
        {begrip.trefwoorden.slice(0, 5).map((t) => (
          <span key={t} className="px-1.5 py-0.5 bg-slate-100 text-slate-500 text-[10px] rounded">
            {t}
          </span>
        ))}
      </div>
    )}
    <p className="text-[10px] text-slate-300 font-mono mt-2 truncate" title={begrip.uri}>
      {begrip.uri}
    </p>
  </div>
);

const BegrippenTab: React.FC<{ env: DsoEnv }> = ({ env }) => {
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [result, setResult] = useState<BegrippenResult | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(
    async (term: string, p: number) => {
      setLoading(true);
      setError(null);
      try {
        setResult(await searchBegrippen(term, p, env));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        setLoading(false);
      }
    },
    [env]
  );

  // Load on mount with empty term to show something immediately
  useEffect(() => {
    setQuery('');
    setSubmitted('');
    setPage(1);
    load('', 1);
  }, [load]);

  const handleSearch = () => {
    setPage(1);
    setSubmitted(query);
    load(query, 1);
  };

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleSearch();
  };

  const goPage = (p: number) => {
    setPage(p);
    load(submitted, p);
  };

  return (
    <div className="flex flex-col h-full">
      {/* Search bar */}
      <div className="p-4 border-b border-slate-200 bg-white flex gap-2">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKey}
            placeholder="Search concepts…"
            className="w-full pl-8 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
          />
        </div>
        <button
          onClick={handleSearch}
          disabled={loading}
          className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
        >
          Search
        </button>
      </div>

      {/* Results */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {loading && (
          <div className="flex items-center justify-center py-12 text-slate-400">
            <Loader2 size={20} className="animate-spin mr-2" />
            <span className="text-sm">Loading…</span>
          </div>
        )}
        {error && !loading && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
            {error}
          </div>
        )}
        {!loading && !error && result && result.items.length === 0 && (
          <p className="text-center text-slate-400 text-sm py-12">No concepts found.</p>
        )}
        {!loading && !error && result?.items.map((b) => <BegripCard key={b.uri} begrip={b} />)}
      </div>

      {/* Pagination */}
      {result && (result.items.length > 0 || page > 1) && (
        <div className="p-3 border-t border-slate-200 bg-white flex items-center justify-between">
          <span className="text-xs text-slate-500">Page {page}</span>
          <div className="flex gap-1">
            <button
              onClick={() => goPage(page - 1)}
              disabled={page <= 1 || loading}
              className="p-1.5 rounded border border-slate-200 disabled:opacity-40 hover:bg-slate-50 transition-colors"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              onClick={() => goPage(page + 1)}
              disabled={!result.hasNext || loading}
              className="p-1.5 rounded border border-slate-200 disabled:opacity-40 hover:bg-slate-50 transition-colors"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

// ── Werkzaamheden tab ────────────────────────────────────────────────────────

const WerkzaamheidDetailPanel: React.FC<{
  urn: string;
  env: DsoEnv;
  onClose: () => void;
}> = ({ urn, env, onClose }) => {
  const [versies, setVersies] = useState<DsoWerkzaamheidVersie[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    getWerkzaamheidDetail(urn, env)
      .then(setVersies)
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load'))
      .finally(() => setLoading(false));
  }, [urn, env]);

  // Show most recent version first
  const current = versies.find((v) => !v.eindDatum) ?? versies[0];

  return (
    <div className="flex flex-col h-full border-l border-slate-200 bg-white w-1/3 flex-shrink-0">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50 flex-shrink-0">
        <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
          Werkzaamheid detail
        </span>
        <button onClick={onClose} className="text-slate-400 hover:text-slate-700 transition-colors">
          <ChevronRight size={16} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {loading && (
          <div className="flex items-center justify-center py-16 text-slate-400">
            <Loader2 size={18} className="animate-spin mr-2" />
            <span className="text-sm">Loading…</span>
          </div>
        )}
        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-red-700">
            {error}
          </div>
        )}
        {current && (
          <>
            <Section title="Werkzaamheid">
              <p className="text-sm font-semibold text-slate-800 break-words">
                {current.omschrijving}
              </p>
              <p className="text-[10px] text-slate-400 font-mono mt-1 break-all">{current.urn}</p>
            </Section>

            <Section title="Validity">
              <div className="flex gap-3 text-xs text-slate-600">
                <span>
                  From: <strong>{current.beginDatum}</strong>
                </span>
                <span>
                  Until: <strong>{current.eindDatum ?? '∞'}</strong>
                </span>
              </div>
            </Section>

            {current.trefwoorden && current.trefwoorden.length > 0 && (
              <Section title="Keywords">
                <div className="flex flex-wrap gap-1">
                  {current.trefwoorden.map((t) => (
                    <span
                      key={t}
                      className="px-2 py-0.5 bg-slate-100 text-slate-600 text-xs rounded"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              </Section>
            )}

            {current.logischeRelaties && current.logischeRelaties.length > 0 && (
              <Section title={`Related werkzaamheden (${current.logischeRelaties.length})`}>
                <ul className="space-y-1">
                  {current.logischeRelaties.map((r) => (
                    <li key={r.urn} className="text-xs text-slate-600 break-all">
                      {r.omschrijving ?? r.urn}
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {versies.length > 1 && (
              <Section title={`Version history (${versies.length})`}>
                <ul className="space-y-2">
                  {versies.map((v, i) => (
                    <li key={i} className="text-xs text-slate-600">
                      <span className="font-medium">{v.beginDatum}</span>
                      {v.eindDatum && <span className="text-slate-400"> → {v.eindDatum}</span>}
                      {!v.eindDatum && (
                        <span className="ml-1.5 px-1.5 py-0.5 bg-green-100 text-green-700 text-[10px] rounded">
                          current
                        </span>
                      )}
                      <p className="text-slate-500 mt-0.5">{v.omschrijving}</p>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </>
        )}
      </div>
    </div>
  );
};

const WerkzaamhedenTab: React.FC<{ env: DsoEnv }> = ({ env }) => {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<WerkzaamhedenZoekResult | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedUrn, setSelectedUrn] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const suggestTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(
    async (term: string, p: number) => {
      setLoading(true);
      setError(null);
      try {
        setResult(await zoekWerkzaamheden(term, p, env));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        setLoading(false);
      }
    },
    [env]
  );

  useEffect(() => {
    setSelectedUrn(null);
    setResult(null);
    setQuery('');
    load('', 1);
  }, [load]);

  const handleQueryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setQuery(val);
    setShowSuggestions(false);
    if (suggestTimer.current) clearTimeout(suggestTimer.current);
    if (val.trim().length >= 2) {
      suggestTimer.current = setTimeout(async () => {
        const s = await suggereerWerkzaamheden(val.trim(), env);
        setSuggestions(s);
        setShowSuggestions(s.length > 0);
      }, 300);
    }
  };

  const handleSearch = () => {
    setShowSuggestions(false);
    setPage(1);
    setSelectedUrn(null);
    load(query, 1);
  };

  const handleSuggestion = (s: string) => {
    setQuery(s);
    setShowSuggestions(false);
    setPage(1);
    setSelectedUrn(null);
    load(s, 1);
  };

  const goPage = (p: number) => {
    setPage(p);
    setSelectedUrn(null);
    load(query, p);
  };

  return (
    <div className="flex flex-col h-full">
      {/* Search bar */}
      <div className="p-3 border-b border-slate-200 bg-white flex-shrink-0 relative">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              ref={inputRef}
              value={query}
              onChange={handleQueryChange}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSearch();
                if (e.key === 'Escape') setShowSuggestions(false);
              }}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
              placeholder="Search werkzaamheden…"
              className="w-full pl-8 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
            {showSuggestions && (
              <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg z-20 max-h-48 overflow-y-auto">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    onMouseDown={() => handleSuggestion(s)}
                    className="w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 transition-colors"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            onClick={handleSearch}
            disabled={loading}
            className="px-4 py-1.5 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            Search
          </button>
        </div>
      </div>

      {/* Master-detail body */}
      <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 overflow-y-auto p-3 space-y-2 min-w-0">
          {loading && (
            <div className="flex items-center justify-center py-12 text-slate-400">
              <Loader2 size={20} className="animate-spin mr-2" />
              <span className="text-sm">Loading…</span>
            </div>
          )}
          {error && !loading && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
              {error}
            </div>
          )}
          {!loading && !error && result && result.items.length === 0 && (
            <p className="text-center text-slate-400 text-sm py-12">No werkzaamheden found.</p>
          )}
          {!loading &&
            !error &&
            result?.items.map((w) => (
              <button
                key={w.urn}
                onClick={() => setSelectedUrn(w.urn === selectedUrn ? null : w.urn)}
                className={`w-full text-left bg-white border rounded-lg p-3 transition-colors ${
                  selectedUrn === w.urn
                    ? 'border-blue-400 ring-1 ring-blue-400'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <p className="text-sm font-medium text-slate-800">{w.omschrijving ?? w.urn}</p>
                {w.functioneleStructuurRef && (
                  <p className="text-[10px] text-slate-400 font-mono mt-1 truncate">
                    ref: {w.functioneleStructuurRef}
                  </p>
                )}
                <p className="text-[10px] text-slate-300 font-mono mt-0.5 truncate" title={w.urn}>
                  {w.urn}
                </p>
              </button>
            ))}
        </div>

        {selectedUrn && (
          <WerkzaamheidDetailPanel
            urn={selectedUrn}
            env={env}
            onClose={() => setSelectedUrn(null)}
          />
        )}
      </div>

      {/* Pagination */}
      {result && (result.items.length > 0 || page > 1) && (
        <div className="p-3 border-t border-slate-200 bg-white flex items-center justify-between flex-shrink-0">
          <span className="text-xs text-slate-500">Page {page}</span>
          <div className="flex gap-1">
            <button
              onClick={() => goPage(page - 1)}
              disabled={page <= 1 || loading}
              className="p-1.5 rounded border border-slate-200 disabled:opacity-40 hover:bg-slate-50 transition-colors"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              onClick={() => goPage(page + 1)}
              disabled={!result.hasNext || loading}
              className="p-1.5 rounded border border-slate-200 disabled:opacity-40 hover:bg-slate-50 transition-colors"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

// ── Activities tab ───────────────────────────────────────────────────────────

// Authority levels, in the order the Level dropdown offers them.
const AUTHORITY_LEVELS: { value: AuthorityLevel; label: string }[] = [
  { value: 'gemeente', label: 'Gemeente' },
  { value: 'provincie', label: 'Provincie' },
  { value: 'waterschap', label: 'Waterschap' },
  { value: 'rijk', label: 'Rijk' },
];

/**
 * Resolve a readable authority name for an activity's bestuursorgaan.
 * Falls back to the bare code (organisatieType + organisatieCode) when the
 * authority is not one of the ones the register carries an OIN for.
 */
function authorityLabel(bestuursorgaan?: {
  oin: string;
  organisatieType: string;
  organisatieCode: string;
}): string | undefined {
  if (!bestuursorgaan) return undefined;
  const authority = findAuthorityByOin(bestuursorgaan.oin);
  return authority
    ? shortName(authority)
    : `${bestuursorgaan.organisatieType}${bestuursorgaan.organisatieCode}`;
}

// ── DSO → DMN publish handoff (CPSV Editor) ──────────────────────────────────
// LDE extracts a DMN from the conclusie STTR but has no local DMN store: the DMN
// picker reads from TriplyDB via SPARQL. The CPSV Editor already deploys DMNs to
// Operaton and publishes their RDF to that same TriplyDB graph, so we hand the
// extracted DMN off to it rather than duplicating that pipeline here. Its URL is
// the setting cpsvEditorUrl, read when a link is built.

/**
 * Build the CPSV Editor deep-link for publishing a DSO-extracted DMN.
 *
 * Contract (consumed by the CPSV Editor, separate codebase):
 *   <cpsvEditorUrl>/?dsoImport=dmn&dmnId=<id>&env=<pre|prod>&...metadata
 *
 * Only identifiers + DSO metadata travel in the URL. The CPSV Editor fetches the
 * DMN XML itself from the shared LDE backend
 * (GET /v1/dso/toepasbare-regels/{dmnId}/dmn?env=<env>), so the large DMN payload
 * never goes through the query string.
 */
function buildCpsvEditorImportUrl(params: {
  dmnId: number;
  env: DsoEnv;
  activityName?: string;
  authority?: string;
  activityUrn?: string;
  functioneleStructuurRef?: string;
}): string {
  const q = new URLSearchParams({
    dsoImport: 'dmn',
    dmnId: String(params.dmnId),
    env: params.env,
  });
  if (params.activityName) q.set('activityName', params.activityName);
  if (params.authority) q.set('authority', params.authority);
  if (params.activityUrn) q.set('activityUrn', params.activityUrn);
  if (params.functioneleStructuurRef) q.set('fsRef', params.functioneleStructuurRef);
  return `${getConfig().cpsvEditorUrl.replace(/\/$/, '')}/?${q.toString()}`;
}

// ── Applicable Rules (STTR) ──────────────────────────────────────────────────

const ApplicableRuleRow: React.FC<{
  regel: DsoRegelbeheerobject;
  env: DsoEnv;
  activityName?: string;
  organization?: string;
  activityUrn?: string;
}> = ({ regel, env, activityName, organization, activityUrn }) => {
  const [result, setResult] = useState<ToepasbareRegelsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scaffoldLoading, setScaffoldLoading] = useState(false);
  const [scaffoldError, setScaffoldError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  useEffect(() => {
    if (!regel.functioneleStructuurRef) return;
    setLoading(true);
    setError(null);
    fetchToepasbareRegels(regel.functioneleStructuurRef, env)
      .then(setResult)
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load'))
      .finally(() => setLoading(false));
  }, [regel.functioneleStructuurRef, env]);

  const meta = TYPERING_META[regel.typering] ?? {
    label: regel.typering,
    color: 'bg-slate-100 text-slate-600 border-slate-200',
  };

  const handleDownloadScaffold = async (item: DsoToepasbareRegel) => {
    setScaffoldLoading(true);
    setScaffoldError(null);
    try {
      const scaffold = await fetchFormScaffold(item.identifier, `form-${item.identifier}`, env);
      const blob = new Blob([JSON.stringify(scaffold, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `form-scaffold-${item.identifier}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setScaffoldError(e instanceof Error ? e.message : 'Scaffold generation failed');
    } finally {
      setScaffoldLoading(false);
    }
  };

  // Import the generated scaffold straight into the LDE form store so it shows
  // up in the Form Editor. Mirrors FormEditor.handleImportForm: the DSO scaffold
  // is already a form-js schema, we just stamp the execution-platform metadata
  // the editor and Operaton deploy expect (the scaffold omits it).
  const handleImportScaffold = async (item: DsoToepasbareRegel) => {
    setImporting(true);
    setImportError(null);
    try {
      const scaffold = await fetchFormScaffold(item.identifier, `form-${item.identifier}`, env);
      const id = `form_dso_${item.identifier}`;
      const now = new Date().toISOString();
      const newForm: FormSchema = {
        id,
        name: activityName
          ? `${activityName} — Submission requirements`
          : `DSO form ${item.identifier}`,
        schema: {
          ...scaffold,
          id,
          executionPlatform: 'Camunda Platform',
          executionPlatformVersion: '7.21.0',
        },
        createdAt: now,
        updatedAt: now,
        status: 'dso',
        language: 'nl',
        organization,
      };
      FormService.saveForm(newForm);
      setImported(true);
    } catch (e) {
      setImportError(e instanceof Error ? e.message : 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="border border-slate-200 rounded-lg p-3 space-y-2 bg-slate-50">
      <span
        className={`inline-block px-1.5 py-0.5 text-[10px] font-medium rounded border ${meta.color}`}
      >
        {meta.label}
      </span>

      {loading && (
        <div className="flex items-center gap-1 text-xs text-slate-400">
          <Loader2 size={11} className="animate-spin" />
          Loading…
        </div>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}

      {result?.items.map((item, idx) => (
        <div key={item.identifier ?? item.functioneleStructuurRef ?? idx} className="space-y-2">
          <div className="text-xs text-slate-600 space-y-0.5">
            {item.begindatum && (
              <p>
                <span className="text-slate-400">Valid from: </span>
                {item.begindatum}
              </p>
            )}
            {item.sttrVersie !== undefined && (
              <p>
                <span className="text-slate-400">STTR version: </span>
                {item.sttrVersie}
              </p>
            )}
            <p className="text-[10px] text-slate-300 font-mono">id: {item.identifier}</p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <a
              href={sttrDownloadUrl(item.identifier, env)}
              download={`sttr-${item.identifier}.xml`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2 py-1 text-[10px] bg-white border border-slate-200 text-slate-600 rounded hover:bg-slate-50 transition-colors"
            >
              ↓ STTR
            </a>
            {regel.typering.toLowerCase() === 'conclusie' && (
              <>
                <a
                  href={dmnDownloadUrl(item.identifier, env)}
                  download={`decision-${item.identifier}.dmn`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2 py-1 text-[10px] bg-purple-50 border border-purple-200 text-purple-700 rounded hover:bg-purple-100 transition-colors"
                >
                  ↓ Extract DMN
                </a>
                <a
                  href={buildCpsvEditorImportUrl({
                    dmnId: item.identifier,
                    env,
                    activityName,
                    authority: organization,
                    activityUrn,
                    functioneleStructuurRef: regel.functioneleStructuurRef,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2 py-1 text-[10px] inline-flex items-center gap-1 bg-purple-600 border border-purple-600 text-white rounded hover:bg-purple-700 transition-colors"
                  title="Open in the CPSV Editor to deploy this DMN to Operaton and publish it to TriplyDB, where the LDE DMN picker can consume it"
                >
                  <ExternalLink size={11} /> Publish via CPSV Editor
                </a>
              </>
            )}
            {regel.typering.toLowerCase() === 'indieningsvereisten' && (
              <>
                <button
                  onClick={() => handleDownloadScaffold(item)}
                  disabled={scaffoldLoading}
                  className="px-2 py-1 text-[10px] bg-blue-50 border border-blue-200 text-blue-700 rounded hover:bg-blue-100 disabled:opacity-50 transition-colors"
                >
                  {scaffoldLoading ? '…' : '↓ Form scaffold'}
                </button>
                <button
                  onClick={() => handleImportScaffold(item)}
                  disabled={importing || imported}
                  className="px-2 py-1 text-[10px] inline-flex items-center gap-1 bg-blue-600 border border-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 transition-colors"
                  title="Save as a new form in the LDE Form Editor"
                >
                  {imported ? (
                    <>
                      <Check size={11} /> Imported
                    </>
                  ) : importing ? (
                    '…'
                  ) : (
                    <>
                      <Download size={11} /> Import into LDE
                    </>
                  )}
                </button>
              </>
            )}
          </div>
          {scaffoldError && <p className="text-[10px] text-red-600">{scaffoldError}</p>}
          {importError && <p className="text-[10px] text-red-600">{importError}</p>}
          {imported && (
            <p className="text-[10px] text-green-600">Saved to Form Editor as a draft.</p>
          )}
        </div>
      ))}

      {!loading && !error && result?.items.length === 0 && (
        <p className="text-xs text-slate-400 italic">No toepasbare regels found.</p>
      )}
    </div>
  );
};

const ApplicableRulesSection: React.FC<{
  regelBeheerObjecten: DsoRegelbeheerobject[];
  env: DsoEnv;
  activityName?: string;
  organization?: string;
  activityUrn?: string;
}> = ({ regelBeheerObjecten, env, activityName, organization, activityUrn }) => {
  const candidates = regelBeheerObjecten.filter(
    (r) =>
      r.functioneleStructuurRef &&
      (r.typering.toLowerCase() === 'conclusie' ||
        r.typering.toLowerCase() === 'indieningsvereisten')
  );
  if (candidates.length === 0) return null;

  return (
    <Section title={`Applicable rules (${candidates.length})`}>
      <div className="space-y-2">
        {candidates.map((r) => (
          <ApplicableRuleRow
            key={r.functioneleStructuurRef ?? r.typering}
            regel={r}
            env={env}
            activityName={activityName}
            organization={organization}
            activityUrn={activityUrn}
          />
        ))}
      </div>
    </Section>
  );
};

// ── Quality profile teaser (README §2) ──────────────────────────────────────
//
// A preview of the Quality Profile tab's figures, inside the Activities
// detail panel. Unlike the tab itself, this ONE place sums both rule sets'
// items into a single figure per row — it is a teaser, not a score, and the
// tab it links to still never blends Conclusie and Indieningsvereisten.

type TeaserDim = 'decisionNaming' | 'inputNaming';
const TEASER_ROWS: { key: TeaserDim; label: string }[] = [
  { key: 'decisionNaming', label: 'Decision naming' },
  { key: 'inputNaming', label: 'Input naming' },
];

/** Both rule sets' naming items for one dimension, combined — see the note above. */
function combinedNamingItems(
  ruleSets: DsoDossier['qualityProfile']['ruleSets'],
  dim: TeaserDim
): { class: IdClass }[] {
  const items: { class: IdClass }[] = [];
  for (const rsq of [ruleSets.conclusie, ruleSets.indieningsvereisten]) {
    if (rsq) items.push(...rsq[dim].items);
  }
  return items;
}

const TeaserRow: React.FC<{ label: string; items: { class: IdClass }[] }> = ({ label, items }) => {
  const total = items.length;
  const semantic = items.filter((i) => i.class === 'semantic').length;
  const ratio = total ? semantic / total : null;
  const tone = toneForRatio(ratio);
  return (
    <div className="grid grid-cols-[120px_1fr_auto] gap-2.5 items-center text-xs">
      <span className="text-slate-400">{label}</span>
      <div className="h-1.5 rounded-full bg-slate-200 overflow-hidden flex">
        {total > 0 &&
          NAMING_ORDER.map((cls) => {
            const count = items.filter((i) => i.class === cls).length;
            if (count === 0) return null;
            return (
              <div
                key={cls}
                className={NAMING_META[cls].bar}
                style={{ width: `${(count / total) * 100}%` }}
              />
            );
          })}
      </div>
      <span className={`font-medium ${TONE_TEXT[tone]}`}>
        {semantic}/{total} semantic
      </span>
    </div>
  );
};

const QualityProfileTeaser: React.FC<{ dossier: DsoDossier; onOpenQualityProfile: () => void }> = ({
  dossier,
  onOpenQualityProfile,
}) => (
  <div className="border border-slate-200 rounded-lg p-3 bg-slate-50 space-y-2">
    {TEASER_ROWS.map(({ key, label }) => (
      <TeaserRow
        key={key}
        label={label}
        items={combinedNamingItems(dossier.qualityProfile.ruleSets, key)}
      />
    ))}
    <button
      onClick={onOpenQualityProfile}
      className="text-xs text-blue-600 hover:underline inline-flex items-center gap-0.5"
    >
      Open in Quality Profile <ChevronRight size={12} />
    </button>
  </div>
);

/**
 * The "Quality profile" section of the Activities detail panel (README §2).
 *
 * Reads the dossier cache only — never calls `getActiviteitDossier` just
 * because an activity was selected, since that call fans out across three
 * upstream APIs including Ozon. If nothing is cached yet (the Quality
 * Profile tab was never opened for this activity), this offers a "Load
 * quality profile" affordance instead; only clicking it fetches.
 */
const QualityProfileSection: React.FC<{
  urn: string;
  datum?: string;
  env: DsoEnv;
  authorityCode?: string;
  onOpenQualityProfile: () => void;
}> = ({ urn, datum, env, authorityCode, onOpenQualityProfile }) => {
  const [dossier, setDossier] = useState<DsoDossier | undefined>(() =>
    getCachedActiviteitDossier(urn, env, datum)
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A new activity (or a different env/datum) may already have its own
  // cached dossier — re-check the cache rather than carrying over the
  // previous activity's state or an in-flight load's result.
  useEffect(() => {
    setDossier(getCachedActiviteitDossier(urn, env, datum));
    setLoading(false);
    setError(null);
  }, [urn, env, datum]);

  const handleLoad = () => {
    setLoading(true);
    setError(null);
    getActiviteitDossier(urn, env, datum, authorityCode)
      .then(setDossier)
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load'))
      .finally(() => setLoading(false));
  };

  return (
    <Section title="Quality profile">
      {dossier ? (
        <QualityProfileTeaser dossier={dossier} onOpenQualityProfile={onOpenQualityProfile} />
      ) : loading ? (
        <p className="text-xs text-slate-400 flex items-center gap-1.5">
          <Loader2 size={12} className="animate-spin" /> Loading…
        </p>
      ) : (
        <div className="space-y-1">
          <button onClick={handleLoad} className="text-xs text-blue-600 hover:underline">
            Load quality profile
          </button>
          {error && <p className="text-[10px] text-red-600">{error}</p>}
        </div>
      )}
    </Section>
  );
};

// Child-activity names cost one upstream request each (the RTR returns bare
// hrefs, no `omschrijving`) — see issue #196. Fetching every child at once
// means an activity with N children fires N simultaneous requests just to
// render one detail panel. This pool caps how many of those requests are in
// flight together.
//
// 5 is the middle of the 4-6 range the issue suggests: enough that a panel
// with a handful of children still fills in near-instantly, low enough that
// a 23-child activity (the example in #196) goes out in five short waves
// instead of one burst.
const CHILD_NAME_POOL_SIZE = 5;

/**
 * Resolves child-activity names with at most `poolSize` requests in flight
 * at once, calling `onResolved` as each one settles so the caller can fill
 * the panel in progressively rather than waiting on the slowest child.
 *
 * Keeps `Promise.allSettled` semantics: a failing child is swallowed here
 * and simply never calls `onResolved` for that URN, so it never affects the
 * others. `isCancelled` is checked before every new request is started and
 * again before every state update, so a torn-down caller (unmount, or a
 * change of urn/datum/env) stops both queuing further work and writing
 * results for work already in flight.
 */
function resolveChildNamesWithPool(
  childUrns: string[],
  datum: string | undefined,
  env: DsoEnv,
  poolSize: number,
  isCancelled: () => boolean,
  onResolved: (childUrn: string, name: string | null) => void
): void {
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < childUrns.length) {
      if (isCancelled()) return;
      const childUrn = childUrns[nextIndex];
      nextIndex += 1;
      try {
        const child = await getActiviteitDetail(childUrn, datum, env);
        if (isCancelled()) return;
        onResolved(childUrn, child.omschrijving ?? null);
      } catch {
        // One failing child must never stop the others from resolving —
        // matches the previous Promise.allSettled behaviour.
      }
    }
  }

  const workerCount = Math.min(poolSize, childUrns.length);
  for (let i = 0; i < workerCount; i++) {
    void worker();
  }
}

const ActivityDetailPanel: React.FC<{
  urn: string;
  datum?: string;
  env: DsoEnv;
  authorityOin?: string;
  onClose: () => void;
  onNavigate: (urn: string) => void;
  onLoaded?: (name: string) => void;
  onOpenQualityProfile: () => void;
}> = ({ urn, datum, env, authorityOin, onClose, onNavigate, onLoaded, onOpenQualityProfile }) => {
  const [detail, setDetail] = useState<DsoActiviteitDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [childNames, setChildNames] = useState<Record<string, string>>({});

  // The dossier route's `authority` query param is a bevoegd-gezag CODE
  // (e.g. "gm0995"), never an OIN — see the identical resolution in
  // QualityProfileTab. `authorityOin` is the Activities tab's Authority
  // <select> value, keyed by OIN.
  const authorityCode = authorityOin ? findAuthorityByOin(authorityOin)?.code : undefined;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDetail(null);
    setChildNames({});
    getActiviteitDetail(urn, datum, env)
      .then((d) => {
        if (cancelled) return;
        setDetail(d as DsoActiviteitDetail);
        onLoaded?.(d.omschrijving ?? d.urn);
        // Fetch child names with a bounded pool after the parent loads —
        // see resolveChildNamesWithPool and issue #196.
        const children = d._links?.onderliggendeActiviteiten ?? [];
        if (children.length > 0) {
          const childUrns = children.map((c) => urnFromHref(c.href));
          resolveChildNamesWithPool(
            childUrns,
            datum,
            env,
            CHILD_NAME_POOL_SIZE,
            () => cancelled,
            (childUrn, name) => {
              if (cancelled || !name) return;
              setChildNames((prev) => ({ ...prev, [childUrn]: name }));
            }
          );
        }
      })
      .catch((e) => {
        if (cancelled) return;
        const msg = e instanceof Error ? e.message : 'Failed to load';
        setError(
          msg.includes('404')
            ? `This activity is not available in the ${env === 'prod' ? 'production' : 'pre-production'} DSO environment.`
            : msg
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [urn, datum, env, onLoaded]);

  return (
    <div className="flex flex-col h-full border-l border-slate-200 bg-white w-1/3 flex-shrink-0">
      {/* Panel header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50 flex-shrink-0">
        <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
          Activity detail
        </span>
        <button
          onClick={onClose}
          className="text-slate-400 hover:text-slate-700 transition-colors"
          title="Close"
        >
          <ChevronRight size={16} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {loading && (
          <div className="flex items-center justify-center py-16 text-slate-400">
            <Loader2 size={18} className="animate-spin mr-2" />
            <span className="text-sm">Loading…</span>
          </div>
        )}
        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-red-700">
            {error}
          </div>
        )}
        {detail && (
          <>
            {/* Description + URN */}
            <Section title="Activity">
              <p className="text-sm font-semibold text-slate-800 break-words">
                {detail.omschrijving ?? (
                  <span className="text-slate-400 italic">No description</span>
                )}
              </p>
              <p className="text-[10px] text-slate-400 font-mono mt-1 break-all">{detail.urn}</p>
            </Section>

            {/* Authority */}
            {detail.bestuursorgaan && (
              <Section title="Authority">
                <div className="text-xs text-slate-600 space-y-0.5">
                  <p>
                    <span className="text-slate-400">Type:</span>{' '}
                    {detail.bestuursorgaan.bestuurslaag} ({detail.bestuursorgaan.organisatieType})
                  </p>
                  <p>
                    <span className="text-slate-400">Code:</span>{' '}
                    {detail.bestuursorgaan.organisatieCode}
                  </p>
                  <p className="font-mono text-[10px] text-slate-400 break-all">
                    OIN: {detail.bestuursorgaan.oin}
                  </p>
                </div>
              </Section>
            )}

            {/* Parent — extracted from HAL link */}
            {detail._links?.bovenliggendeActiviteit?.href && (
              <Section title="Parent activity">
                <button
                  onClick={() =>
                    onNavigate(urnFromHref(detail._links!.bovenliggendeActiviteit!.href))
                  }
                  className="text-xs text-blue-600 hover:underline text-left break-all font-mono"
                >
                  {urnFromHref(detail._links.bovenliggendeActiviteit.href)}
                </button>
              </Section>
            )}

            {/* Validity */}
            <Section title="Validity">
              <div className="flex gap-3 text-xs text-slate-600">
                <span>
                  From: <strong>{detail.beginDatum ?? '—'}</strong>
                </span>
                <span>
                  Until: <strong>{detail.eindDatum ?? '∞'}</strong>
                </span>
              </div>
            </Section>

            {/* Refinable */}
            <Section title="Properties">
              <p className="text-xs text-slate-600">
                Refinable: <strong>{detail.verfijnbaar ? 'Yes' : 'No'}</strong>
              </p>
            </Section>

            {/* Quality profile teaser (README §2) */}
            <QualityProfileSection
              urn={detail.urn}
              datum={datum}
              env={env}
              authorityCode={authorityCode}
              onOpenQualityProfile={onOpenQualityProfile}
            />

            {/* Rule objects */}
            {detail.regelBeheerObjecten && detail.regelBeheerObjecten.length > 0 ? (
              <Section title="Rule types present">
                <div className="flex flex-wrap gap-1.5">
                  {Array.from(new Set(detail.regelBeheerObjecten.map((r) => r.typering))).map(
                    (type) => {
                      const meta = TYPERING_META[type] ?? {
                        label: type,
                        color: 'bg-slate-100 text-slate-600 border-slate-200',
                      };
                      return (
                        <span
                          key={type}
                          className={`px-2 py-1 text-xs font-medium rounded border ${meta.color}`}
                        >
                          {meta.label}
                        </span>
                      );
                    }
                  )}
                </div>
              </Section>
            ) : (
              <Section title="Rule types present">
                <p className="text-xs text-slate-400 italic">None registered</p>
              </Section>
            )}

            {/* Applicable rules (STTR) */}
            {detail.regelBeheerObjecten && detail.regelBeheerObjecten.length > 0 && (
              <ApplicableRulesSection
                regelBeheerObjecten={detail.regelBeheerObjecten}
                env={env}
                activityName={detail.omschrijving ?? undefined}
                organization={authorityLabel(detail.bestuursorgaan)}
                activityUrn={detail.urn}
              />
            )}

            {/* Child activities */}
            {detail._links?.onderliggendeActiviteiten &&
              detail._links.onderliggendeActiviteiten.length > 0 && (
                <Section
                  title={`Child activities (${detail._links.onderliggendeActiviteiten.length})`}
                >
                  <ul className="space-y-1.5">
                    {detail._links.onderliggendeActiviteiten.map((c) => {
                      const childUrn = urnFromHref(c.href);
                      const name = childNames[childUrn];
                      return (
                        <li key={c.href}>
                          <button
                            onClick={() => onNavigate(childUrn)}
                            className="w-full text-left group"
                          >
                            {name ? (
                              <span className="text-xs text-blue-600 group-hover:underline font-medium">
                                {name}
                              </span>
                            ) : (
                              <span className="text-[10px] text-blue-400 group-hover:underline font-mono break-all">
                                {childUrn}
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </Section>
              )}

            {/* Locations */}
            {detail.locaties && detail.locaties.length > 0 && (
              <Section title={`Locations (${detail.locaties.length})`}>
                <ul className="space-y-1">
                  {detail.locaties.map((l) => (
                    <li
                      key={l.identificatie}
                      className="text-[10px] text-slate-500 font-mono break-all"
                    >
                      {l.identificatie}
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </>
        )}
      </div>
    </div>
  );
};

const ActiviteitRow: React.FC<{
  act: DsoActiviteit;
  selected: boolean;
  onClick: () => void;
}> = ({ act, selected, onClick }) => (
  <button
    onClick={onClick}
    className={`w-full text-left bg-white border rounded-lg p-3 transition-colors ${
      selected ? 'border-blue-400 ring-1 ring-blue-400' : 'border-slate-200 hover:border-slate-300'
    }`}
  >
    <p className="text-sm font-medium text-slate-800 break-all">{act.omschrijving ?? act.urn}</p>
    {act._links?.bovenliggendeActiviteit?.href && (
      <p className="text-[10px] text-slate-400 font-mono mt-1 truncate">
        ↳ {urnFromHref(act._links.bovenliggendeActiviteit.href)}
      </p>
    )}
    <p className="text-[10px] text-slate-300 font-mono mt-1 truncate" title={act.urn}>
      {act.urn}
    </p>
  </button>
);

const ActiviteitenTab: React.FC<{
  env: DsoEnv;
  // Selection is lifted into DsoExplorer so the Quality Profile tab can read
  // the same activity, validity date and authority without ActiviteitenTab
  // being mounted. Switching tabs must not clear this state. `level` is
  // lifted for a different reason: it never leaves this tab, but it drives
  // the Authority select's option list, and that select's `value` is the
  // lifted `authorityOin` — leaving `level` local meant it reset to
  // 'gemeente' on every remount while `authorityOin` didn't, so the select
  // could show a value that wasn't among its own options.
  selectedUrn: string | null;
  onSelectUrn: (urn: string | null) => void;
  selectedDatum: string | undefined;
  onSelectedDatumChange: (datum: string | undefined) => void;
  authorityOin: string;
  onAuthorityOinChange: (oin: string) => void;
  level: AuthorityLevel;
  onLevelChange: (level: AuthorityLevel) => void;
  onSelectedNameChange: (name: string | undefined) => void;
  onOpenQualityProfile: () => void;
}> = ({
  env,
  selectedUrn,
  onSelectUrn,
  selectedDatum,
  onSelectedDatumChange,
  authorityOin,
  onAuthorityOinChange,
  level,
  onLevelChange,
  onSelectedNameChange,
  onOpenQualityProfile,
}) => {
  const [datum, setDatum] = useState('');
  const [result, setResult] = useState<ActiviteitenResult | null>(null);
  const [oinMode, setOinMode] = useState(false);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [urnInput, setUrnInput] = useState('');
  // Client-side name filter — only meaningful when an authority is fixed,
  // since OIN mode loads the authority's full activity set in one call.
  const [nameFilter, setNameFilter] = useState('');

  const levelAuthorities = authoritiesByLevel(level);
  const selectedAuthority = authorityOin ? findAuthorityByOin(authorityOin) : undefined;

  const toDsoDate = (iso: string) => {
    if (!iso) return undefined;
    const [y, m, d] = iso.split('-');
    return `${d}-${m}-${y}`;
  };

  // Inverse of toDsoDate — used only to redisplay the "Valid on" field on
  // remount (see the mount effect below), since `selectedDatum` is lifted
  // and stored in DSO format (dd-mm-yyyy).
  const fromDsoDate = (dso: string | undefined) => {
    if (!dso) return '';
    const [d, m, y] = dso.split('-');
    return `${y}-${m}-${d}`;
  };

  const load = useCallback(
    async (d: string, p: number) => {
      setLoading(true);
      setError(null);
      setOinMode(false);
      setNameFilter('');
      try {
        const dsoDate = toDsoDate(d);
        const res = await getActiviteiten(dsoDate, p, env);
        setResult(res);
        onSelectedDatumChange(dsoDate);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        setLoading(false);
      }
    },
    [env, onSelectedDatumChange]
  );

  const loadByOin = useCallback(
    async (oin: string, dsoDate?: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await getActiviteitenByOin(oin, env, dsoDate);
        setResult(res);
        onSelectedDatumChange(dsoDate);
        setOinMode(true);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load');
      } finally {
        setLoading(false);
      }
    },
    [env, onSelectedDatumChange]
  );

  useEffect(() => {
    // Note: selectedUrn is intentionally left alone here. It is owned by
    // DsoExplorer now, and this effect re-runs every time this tab is
    // remounted (including on a tab switch back to Activities) — clearing
    // it here would defeat the point of lifting it. authorityOin and level
    // are spared the same way now: both are lifted into DsoExplorer, and
    // the user asked for their authority choice (and the level that
    // produced its option list) to survive a round trip through the
    // Quality Profile tab exactly like the selection does. Changing Level
    // or Authority still clears both (see handleLevelChange /
    // handleAuthorityChange) — this is only about the tab remounting with
    // no user action in between.
    if (authorityOin) {
      // An authority was already selected when this tab remounted —
      // restore ITS list (and the "Valid on" field that produced it)
      // instead of falling back to the unfiltered date-based list, which
      // would silently drop the filter the user had left in place.
      setDatum(fromDsoDate(selectedDatum));
      loadByOin(authorityOin, selectedDatum);
    } else {
      setOinMode(false);
      load('', 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const handleLoad = () => {
    setPage(1);
    onSelectUrn(null);
    if (authorityOin) {
      loadByOin(authorityOin, toDsoDate(datum));
    } else {
      setOinMode(false);
      load(datum, 1);
    }
  };

  const handleLevelChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newLevel = e.target.value as AuthorityLevel;
    onLevelChange(newLevel);
    onAuthorityOinChange('');
    onSelectUrn(null);
    setNameFilter('');
    setOinMode(false);
    setResult(null);
  };

  const handleAuthorityChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const oin = e.target.value;
    onAuthorityOinChange(oin);
    onSelectUrn(null);
    setNameFilter('');
    if (!oin) {
      setOinMode(false);
      setDatum('');
      load('', 1);
      return;
    }
    // Show yesterday in the Valid on field so the user sees what date filters the authority
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const yesterday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    setDatum(yesterday);
    loadByOin(oin, toDsoDate(yesterday));
  };

  const goPage = (p: number) => {
    setPage(p);
    onSelectUrn(null);
    load(datum, p);
  };

  // In OIN mode the full authority set is loaded, so filter by name client-side.
  const filteredItems =
    oinMode && nameFilter.trim()
      ? (result?.items ?? []).filter((a) =>
          (a.omschrijving ?? a.urn).toLowerCase().includes(nameFilter.trim().toLowerCase())
        )
      : (result?.items ?? []);

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <div className="border-b border-slate-200 bg-white flex-shrink-0">
        {/* Row 1: date + load */}
        <div className="px-3 pt-3 pb-2 flex gap-2 items-center border-b border-slate-100">
          <label className="text-xs text-slate-500 shrink-0">Valid on</label>
          <input
            type="date"
            value={datum}
            placeholder="Today"
            onChange={(e) => setDatum(e.target.value)}
            className="flex-1 px-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
          />
          <button
            onClick={handleLoad}
            disabled={loading}
            className="px-4 py-1.5 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            Load
          </button>
        </div>
        {/* Row 2: authority level + authority */}
        <div className="px-3 py-2 flex items-center gap-2 border-b border-slate-100">
          <label htmlFor="dso-authority-level" className="text-xs text-slate-400 shrink-0">
            Level
          </label>
          <select
            id="dso-authority-level"
            value={level}
            onChange={handleLevelChange}
            className="px-2.5 py-1 text-xs rounded-md border border-slate-300 bg-white text-slate-600 focus:ring-2 focus:ring-blue-500 focus:outline-none"
          >
            {AUTHORITY_LEVELS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
          <label htmlFor="dso-authority" className="text-xs text-slate-400 shrink-0">
            Authority
          </label>
          <select
            id="dso-authority"
            value={authorityOin}
            onChange={handleAuthorityChange}
            className="flex-1 min-w-0 px-2.5 py-1 text-xs rounded-md border border-slate-300 bg-white text-slate-600 focus:ring-2 focus:ring-blue-500 focus:outline-none"
          >
            <option value="">Choose an authority…</option>
            {levelAuthorities.map((a) => (
              <option key={a.oin} value={a.oin}>
                {shortName(a)}
              </option>
            ))}
          </select>
          {selectedAuthority && (
            <span className="text-[10px] text-slate-400 italic shrink-0">
              Showing {shortName(selectedAuthority)} activities only
            </span>
          )}
        </div>
        {/* Row 2b: name search — only when a location is fixed */}
        {oinMode && (
          <div className="px-3 py-2 flex gap-2 items-center border-b border-slate-100">
            <div className="relative flex-1">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                value={nameFilter}
                onChange={(e) => {
                  setNameFilter(e.target.value);
                  onSelectUrn(null);
                }}
                placeholder={`Filter ${selectedAuthority ? shortName(selectedAuthority) : 'location'} activities by name…`}
                className="w-full pl-8 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
            </div>
            {nameFilter && (
              <button
                onClick={() => setNameFilter('')}
                className="text-[10px] text-slate-400 hover:text-slate-600 underline transition-colors shrink-0"
              >
                Clear
              </button>
            )}
          </div>
        )}
        {/* Row 3: URN paste */}
        <div className="px-3 py-2 flex gap-2 items-center">
          <input
            value={urnInput}
            onChange={(e) => setUrnInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && urnInput.trim()) onSelectUrn(urnInput.trim());
            }}
            placeholder="Paste URN to inspect directly…"
            className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
          />
          <button
            onClick={() => {
              if (urnInput.trim()) onSelectUrn(urnInput.trim());
            }}
            disabled={!urnInput.trim()}
            className="px-3 py-1.5 bg-slate-700 text-white text-xs rounded-lg hover:bg-slate-800 disabled:opacity-40 transition-colors"
          >
            Inspect
          </button>
        </div>
      </div>

      {/* Master-detail body */}
      <div className="flex-1 flex overflow-hidden">
        {/* List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2 min-w-0">
          {loading && (
            <div className="flex items-center justify-center py-12 text-slate-400">
              <Loader2 size={20} className="animate-spin mr-2" />
              <span className="text-sm">Loading…</span>
            </div>
          )}
          {error && !loading && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
              {error}
            </div>
          )}
          {!loading && !error && result && filteredItems.length === 0 && (
            <p className="text-center text-slate-400 text-sm py-12">
              {oinMode && nameFilter.trim()
                ? `No activities matching “${nameFilter.trim()}”.`
                : oinMode
                  ? 'No activities found for this authority on the selected date.'
                  : 'No activities found.'}
            </p>
          )}
          {!loading &&
            !error &&
            filteredItems.map((a) => (
              <ActiviteitRow
                key={a.urn}
                act={a}
                selected={selectedUrn === a.urn}
                onClick={() => onSelectUrn(a.urn === selectedUrn ? null : a.urn)}
              />
            ))}
        </div>

        {/* Detail panel */}
        {selectedUrn && (
          <ActivityDetailPanel
            urn={selectedUrn}
            datum={selectedDatum}
            env={env}
            authorityOin={authorityOin}
            onClose={() => onSelectUrn(null)}
            onNavigate={(urn) => onSelectUrn(urn)}
            onLoaded={onSelectedNameChange}
            onOpenQualityProfile={onOpenQualityProfile}
          />
        )}
      </div>

      {/* Pagination */}
      {result && (result.items.length > 0 || page > 1) && (
        <div className="p-3 border-t border-slate-200 bg-white flex items-center justify-between flex-shrink-0">
          <span className="text-xs text-slate-500">
            {oinMode
              ? nameFilter.trim()
                ? `${filteredItems.length} of ${result.items.length} activities`
                : `${result.items.length} activities`
              : `Page ${page} · ${result.items.length} items`}
          </span>
          {/* OIN mode loads the full set in one call — no pagination */}
          {!oinMode && (
            <div className="flex gap-1">
              <button
                onClick={() => goPage(page - 1)}
                disabled={page <= 1 || loading}
                className="p-1.5 rounded border border-slate-200 disabled:opacity-40 hover:bg-slate-50 transition-colors"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                onClick={() => goPage(page + 1)}
                disabled={!result.hasNext || loading}
                className="p-1.5 rounded border border-slate-200 disabled:opacity-40 hover:bg-slate-50 transition-colors"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ── Panel shell ──────────────────────────────────────────────────────────────

interface DsoExplorerProps {
  env?: DsoEnv;
  /** Where to start. Only read on mount; `env` is App's to apply. */
  link?: DsoDeepLink | null;
}

const DsoExplorer: React.FC<DsoExplorerProps> = ({ env = 'pre', link }) => {
  const [tab, setTab] = useState<DsoTab>(link?.tab ?? 'begrippen');

  // Selection shared across tabs — see ActiviteitenTab's props. Lifted here so
  // the Quality Profile tab can read the activity selected in Activities
  // without either tab needing to know about the other.
  const [selectedUrn, setSelectedUrn] = useState<string | null>(link?.urn ?? null);
  const [selectedDatum, setSelectedDatum] = useState<string | undefined>(link?.datum);
  const [authorityOin, setAuthorityOin] = useState(link?.authority?.oin ?? '');
  const [selectedName, setSelectedName] = useState<string | undefined>(undefined);
  // Also lifted so it survives ActiviteitenTab remounting on a tab switch —
  // see the comment on ActiviteitenTab's props for why it must track
  // authorityOin rather than reset independently of it.
  const [level, setLevel] = useState<AuthorityLevel>(link?.authority?.level ?? 'gemeente');

  const handleSelectUrn = useCallback((urn: string | null) => {
    setSelectedUrn(urn);
    if (urn === null) setSelectedName(undefined);
  }, []);

  const tabCls = (t: DsoTab) =>
    `flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
      tab === t
        ? 'border-blue-600 text-blue-700'
        : 'border-transparent text-slate-500 hover:text-slate-700'
    }`;

  return (
    <div className="flex flex-col h-full bg-slate-50">
      {/* Header */}
      <div className="flex items-center gap-3 px-5 py-3 bg-white border-b border-slate-200">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded bg-blue-600 flex items-center justify-center">
            <span className="text-white text-[10px] font-bold">D</span>
          </div>
          <span className="font-semibold text-slate-800 text-sm">DSO Explorer</span>
        </div>
        <span
          className={`text-xs font-medium px-2 py-0.5 rounded ${
            env === 'prod' ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'
          }`}
        >
          {env === 'prod' ? 'production' : 'pre-production'}
        </span>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200 bg-white px-2">
        <button className={tabCls('begrippen')} onClick={() => setTab('begrippen')}>
          <BookOpen size={14} />
          Concepts
        </button>
        <button className={tabCls('werkzaamheden')} onClick={() => setTab('werkzaamheden')}>
          <Search size={14} />
          Works
        </button>
        <button className={tabCls('activiteiten')} onClick={() => setTab('activiteiten')}>
          <TreePine size={14} />
          Activities
        </button>
        <button className={tabCls('quality')} onClick={() => setTab('quality')}>
          <Gauge size={14} />
          Quality Profile
          {selectedUrn && tab !== 'quality' && (
            <span className="text-[10px] font-medium text-slate-500 bg-slate-100 rounded px-1.5 py-px max-w-[220px] truncate">
              {selectedName ?? selectedUrn}
            </span>
          )}
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-hidden">
        {tab === 'begrippen' && <BegrippenTab env={env} />}
        {tab === 'werkzaamheden' && <WerkzaamhedenTab env={env} />}
        {tab === 'activiteiten' && (
          <ActiviteitenTab
            env={env}
            selectedUrn={selectedUrn}
            onSelectUrn={handleSelectUrn}
            selectedDatum={selectedDatum}
            onSelectedDatumChange={setSelectedDatum}
            authorityOin={authorityOin}
            onAuthorityOinChange={setAuthorityOin}
            level={level}
            onLevelChange={setLevel}
            onSelectedNameChange={setSelectedName}
            onOpenQualityProfile={() => setTab('quality')}
          />
        )}
        {tab === 'quality' && (
          <QualityProfileTab
            selectedUrn={selectedUrn}
            selectedDatum={selectedDatum}
            authorityOin={authorityOin}
            env={env}
            onGoToActivities={() => setTab('activiteiten')}
            onSelectUrn={handleSelectUrn}
          />
        )}
      </div>
    </div>
  );
};

export default DsoExplorer;
