import {
  AlertCircle,
  BadgeCheck,
  BookOpen,
  Code2,
  Database,
  Download,
  FileOutput,
  GitBranch,
  Landmark,
  LayoutTemplate,
  Loader2,
  Lock,
  Play,
  Plus,
  RefreshCw,
  ScrollText,
  Settings,
  Share2,
  ShieldCheck,
  Trash2,
  Workflow,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';

import BpmnModeler from './components/BpmnModeler/BpmnModeler';
import ChainBuilder from './components/ChainBuilder/ChainBuilder';
import Changelog from './components/Changelog';
import SignInMenu from './components/common/SignInMenu';
import DmnValidator from './components/DmnValidator';
import DocumentComposer from './components/DocumentComposer/DocumentComposer';
import DsoExplorer from './components/DsoExplorer/DsoExplorer';
import FormEditor from './components/FormEditor/FormEditor';
import GraphView from './components/GraphView';
import ResultsTable from './components/ResultsTable';
import RopaEditor from './components/RopaEditor/RopaEditor';
import ShaclValidator from './components/ShaclValidator';
import { getConfig } from './config';
import { useLockedAction } from './hooks/useAuth';
import { getReadTarget, NO_READ_TARGET_NOTICE } from './readTarget';
import { authHeaders } from './services/auth';
import { executeSparqlQuery } from './services/sparqlService';
import { SparqlResponse, ViewMode } from './types';
import { authProblemMessage } from './utils/authProblem';
import {
  ALL_QUERIES,
  defaultSelectedEndpoint,
  presetEndpoints,
  SAMPLE_QUERIES,
} from './utils/constants';
import { parseDsoDeepLink } from './utils/dsoDeepLink';

const VIEWMODE_STORAGE_KEY = 'linkedDataExplorer_activeView';

const App: React.FC = () => {
  // A link to the DSO Explorer, which wins over the stored view and environment.
  const [dsoLink, setDsoLink] = useState(() => parseDsoDeepLink(window.location.search));

  // Load saved viewMode from localStorage, default to QUERY
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    if (dsoLink) return ViewMode.DSO;
    const saved = localStorage.getItem(VIEWMODE_STORAGE_KEY);
    if (saved && Object.values(ViewMode).includes(saved as ViewMode)) {
      return saved as ViewMode;
    }
    return ViewMode.QUERY;
  });

  const [savedEndpoints, setSavedEndpoints] = useState(() =>
    presetEndpoints(import.meta.env.DEV, getReadTarget())
  );
  const [endpoint, setEndpoint] = useState(() => defaultSelectedEndpoint(getReadTarget()));
  const [query, setQuery] = useState(SAMPLE_QUERIES[0].sparql);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshLock = useLockedAction('refresh the cache');
  const [sparqlResult, setSparqlResult] = useState<SparqlResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [dsoEnv, setDsoEnv] = useState<'pre' | 'prod'>(() => {
    return dsoLink?.env ?? ((localStorage.getItem('lde_dso_env') as 'pre' | 'prod') || 'pre');
  });
  const [newEndpointName, setNewEndpointName] = useState('');
  const [newEndpointUrl, setNewEndpointUrl] = useState('');
  const [selectedLibraryQuery, setSelectedLibraryQuery] = useState<string | null>(null);

  const API_BASE_URL = getConfig().backendUrl;

  // By now DsoExplorer has been mounted with the link. Drop it, so that neither a
  // reload nor coming back to the DSO Explorer applies it again.
  useEffect(() => {
    if (!dsoLink) return;
    const { pathname, hash } = window.location;
    window.history.replaceState(window.history.state, '', pathname + hash);
    setDsoLink(null);
  }, [dsoLink]);

  // Save viewMode to localStorage whenever it changes
  useEffect(() => {
    localStorage.setItem(VIEWMODE_STORAGE_KEY, viewMode);
  }, [viewMode]);

  useEffect(() => {
    localStorage.setItem('lde_dso_env', dsoEnv);
  }, [dsoEnv]);

  // Changelog, DMN Validator and SHACL Validator are full-width: the 450px
  // Settings overlay would cover them, so Settings is not available there.
  // Close it on the way in, so it does not stay "open" out of sight and
  // reappear on its own when the user moves on (#76).
  const settingsUnavailable =
    viewMode === ViewMode.CHANGELOG ||
    viewMode === ViewMode.VALIDATE ||
    viewMode === ViewMode.SHACL;

  useEffect(() => {
    if (settingsUnavailable) setShowSettings(false);
  }, [settingsUnavailable]);

  const handleRunQuery = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await executeSparqlQuery(endpoint, query);
      setSparqlResult(data);

      if (query.toLowerCase().includes('?s ?p ?o')) {
        setViewMode(ViewMode.VISUALIZE);
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'An unknown error occurred';
      setError(errorMessage);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSampleClick = (sampleQuery: string) => {
    // Find the actual query object
    const queryObj = ALL_QUERIES.find((q) => q.name === sampleQuery || q.sparql === sampleQuery);

    if (queryObj) {
      setQuery(queryObj.sparql);
      setSelectedLibraryQuery(queryObj.name); // NEW: Track selected query by name
      // ✅ Don't auto-switch views - let user stay where they are
    }
  };

  const handleQueryChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setQuery(e.target.value);
    setSelectedLibraryQuery(null); // Clear selection when manually editing
  };

  const handleAddEndpoint = () => {
    if (newEndpointName && newEndpointUrl) {
      setSavedEndpoints([...savedEndpoints, { name: newEndpointName, url: newEndpointUrl }]);
      setNewEndpointName('');
      setNewEndpointUrl('');
    }
  };

  const handleDeleteEndpoint = (index: number) => {
    const newEndpoints = [...savedEndpoints];
    newEndpoints.splice(index, 1);
    setSavedEndpoints(newEndpoints);
  };

  const handleResetDefaults = () => {
    if (confirm('Reset endpoints to default system presets?')) {
      const target = getReadTarget();
      setSavedEndpoints(presetEndpoints(import.meta.env.DEV, target));
      setEndpoint(defaultSelectedEndpoint(target));
    }
  };

  /**
   * Handle cache refresh for the Orchestration view.
   *
   * The backend maintains a 5-minute TTL cache of DMN lists keyed by endpoint URL.
   * This handler:
   *   1. Calls DELETE /v1/cache/clear?endpoint=... to invalidate the cache entry.
   *   2. Briefly sets the endpoint to an empty string, then restores it after 10 ms.
   *      ChainBuilder detects the endpoint prop change and re-fetches the DMN list,
   *      which will now hit the backend fresh (cache was just cleared).
   *      The 10 ms delay is enough for React to commit the empty-endpoint render and
   *      trigger the useEffect inside ChainBuilder that watches the endpoint prop.
   */
  const handleRefreshCache = async () => {
    if (viewMode !== ViewMode.ORCHESTRATION) return;

    setIsRefreshing(true);
    setError(null);

    try {
      const clearUrl = `${API_BASE_URL}/v1/cache/clear?endpoint=${encodeURIComponent(endpoint)}`;
      const clearResponse = await fetch(clearUrl, {
        method: 'DELETE',
        headers: await authHeaders(),
      });

      if (!clearResponse.ok) {
        throw new Error(
          authProblemMessage(clearResponse.status, 'refresh the cache') ?? 'Failed to clear cache'
        );
      }

      // Toggle endpoint to empty string and back to force ChainBuilder to re-fetch.
      const currentEndpoint = endpoint;
      setEndpoint('');
      setTimeout(() => setEndpoint(currentEndpoint), 10);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refresh cache');
    } finally {
      setIsRefreshing(false);
    }
  };

  const getLibraryQueries = () => {
    // For now, always show SAMPLE_QUERIES
    // DMN queries are accessed via "Discover DMNs" button
    return ALL_QUERIES;
  };

  /**
   * Export SPARQL results to CSV
   */
  const handleExportCSV = () => {
    if (!sparqlResult || !sparqlResult.results.bindings.length) {
      return;
    }

    try {
      // Get all unique variable names from results
      const variables = sparqlResult.head.vars;

      // Create CSV header
      const csvRows: string[] = [];
      csvRows.push(variables.join(','));

      // Add data rows
      sparqlResult.results.bindings.forEach((binding) => {
        const row = variables.map((variable) => {
          const value = binding[variable]?.value || '';
          // Escape quotes and wrap in quotes if contains comma or newline
          const escaped = value.replace(/"/g, '""');
          return /[,\n"]/.test(escaped) ? `"${escaped}"` : escaped;
        });
        csvRows.push(row.join(','));
      });

      // Create blob and download
      const csvContent = csvRows.join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `sparql-results-${new Date().toISOString().split('T')[0]}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Failed to export CSV:', error);
      setError(
        'Failed to export CSV: ' + (error instanceof Error ? error.message : 'Unknown error')
      );
    }
  };

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden text-slate-900">
      {/* Sidebar Navigation */}
      <nav className="w-16 md:w-20 bg-slate-900 flex flex-col items-center py-6 gap-6 z-20 flex-shrink-0">
        <div className="w-10 h-10 bg-blue-600 rounded-lg flex items-center justify-center text-white font-bold shadow-lg shadow-blue-900/50">
          <Database size={20} />
        </div>

        {/* min-h-0 is load-bearing, not decoration. A flex child defaults to
            min-height:auto and so refuses to shrink below its content, which
            makes overflow-y-auto a no-op: on a short window the icons overflow
            the rail instead of scrolling, pushing Changelog — and the Settings
            button below this div — past the bottom edge with no way to reach
            them. Settings stays outside this element deliberately, so it
            remains pinned while only the icon list scrolls. */}
        <div className="flex-1 min-h-0 w-full flex flex-col items-center gap-4 mt-4 overflow-y-auto rail-scroll">
          <button
            onClick={() => setViewMode(ViewMode.QUERY)}
            className={`p-3 rounded-xl transition-all ${viewMode === ViewMode.QUERY ? 'bg-white text-slate-900 shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
            title="SPARQL Editor"
          >
            <Code2 size={24} />
          </button>

          <button
            onClick={() => setViewMode(ViewMode.ORCHESTRATION)}
            className={`p-3 rounded-xl transition-all ${viewMode === ViewMode.ORCHESTRATION ? 'bg-white text-slate-900 shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
            title="DMN Orchestration"
          >
            <GitBranch size={24} />
          </button>

          <button
            onClick={() => setViewMode(ViewMode.BPMN)}
            className={`p-3 rounded-xl transition-all ${viewMode === ViewMode.BPMN ? 'bg-white text-slate-900 shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
            title="BPMN Modeler"
          >
            <Workflow size={24} />
          </button>

          <button
            onClick={() => setViewMode(ViewMode.FORM)}
            className={`p-3 rounded-xl transition-all ${viewMode === ViewMode.FORM ? 'bg-white text-slate-900 shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
            title="Form Editor"
          >
            <LayoutTemplate size={24} />
          </button>

          <button
            onClick={() => setViewMode(ViewMode.DOCUMENT)}
            className={`p-3 rounded-xl transition-all ${viewMode === ViewMode.DOCUMENT ? 'bg-white text-slate-900 shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
            title="Document Composer"
          >
            <FileOutput size={24} />
          </button>

          <button
            onClick={() => setViewMode(ViewMode.ROPA)}
            className={`p-3 rounded-xl transition-all ${viewMode === ViewMode.ROPA ? 'bg-white text-slate-900 shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
            title="RoPA Records"
          >
            <ScrollText size={24} />
          </button>

          <button
            onClick={() => setViewMode(ViewMode.DSO)}
            className={`p-3 rounded-xl transition-all ${viewMode === ViewMode.DSO ? 'bg-white text-slate-900 shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
            title="DSO Explorer"
          >
            <Landmark size={24} />
          </button>

          <button
            onClick={() => setViewMode(ViewMode.VALIDATE)}
            className={`p-3 rounded-xl transition-all ${viewMode === ViewMode.VALIDATE ? 'bg-white text-slate-900 shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
            title="DMN Validator"
          >
            <ShieldCheck size={24} />
          </button>

          <button
            onClick={() => setViewMode(ViewMode.SHACL)}
            className={`p-3 rounded-xl transition-all ${viewMode === ViewMode.SHACL ? 'bg-white text-slate-900 shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
            title="SHACL Validator"
          >
            <BadgeCheck size={24} />
          </button>

          <button
            onClick={() => setViewMode(ViewMode.VISUALIZE)}
            className={`p-3 rounded-xl transition-all ${viewMode === ViewMode.VISUALIZE ? 'bg-white text-slate-900 shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
            title="Graph Visualization"
          >
            <Share2 size={24} />
          </button>

          <button
            onClick={() => setViewMode(ViewMode.CHANGELOG)}
            className={`p-3 rounded-xl transition-all ${viewMode === ViewMode.CHANGELOG ? 'bg-white text-slate-900 shadow-md' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
            title="Changelog"
          >
            <BookOpen size={24} />
          </button>
        </div>

        <button
          onClick={() => setShowSettings(!showSettings)}
          disabled={settingsUnavailable}
          className={`p-3 rounded-xl transition-all ${
            settingsUnavailable
              ? 'text-slate-600 cursor-not-allowed'
              : showSettings
                ? 'text-blue-400'
                : 'text-slate-400 hover:text-white'
          }`}
          title={settingsUnavailable ? 'Settings are not available on this view' : 'Settings'}
        >
          <Settings size={24} />
        </button>
      </nav>

      {/* Main UI Area */}
      <main className="flex-1 flex flex-col min-w-0">
        {/* Header with App Info & Endpoint Selection */}
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-3 mr-auto">
            <h1 className="text-xl font-bold text-slate-800 tracking-tight">
              Linked Data Explorer
            </h1>
            <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 text-xs font-medium border border-blue-200">
              Regels Overheid
            </span>
          </div>

          {viewMode !== ViewMode.CHANGELOG &&
            viewMode !== ViewMode.FORM &&
            viewMode !== ViewMode.DOCUMENT &&
            viewMode !== ViewMode.VALIDATE &&
            viewMode !== ViewMode.SHACL &&
            viewMode !== ViewMode.ROPA &&
            viewMode !== ViewMode.DSO && (
              <div className="flex items-center gap-3">
                <div className="hidden lg:flex items-center bg-slate-100 rounded-md px-3 py-1.5 border border-slate-200 relative group">
                  <span className="text-xs text-slate-500 mr-2 font-semibold uppercase tracking-tight">
                    Endpoint
                  </span>
                  <input
                    type="text"
                    list="endpoint-options"
                    value={endpoint}
                    onChange={(e) => setEndpoint(e.target.value)}
                    placeholder="Select or type endpoint URL"
                    title={getReadTarget() ? undefined : NO_READ_TARGET_NOTICE}
                    className="bg-transparent text-sm text-slate-700 focus:outline-none w-80 font-mono truncate"
                  />
                  <datalist id="endpoint-options">
                    {savedEndpoints.map((ep, idx) => (
                      <option key={idx} value={ep.url}>
                        {ep.name}
                      </option>
                    ))}
                  </datalist>
                </div>

                {/* Refresh Cache Button (Orchestration View Only) */}
                {viewMode === ViewMode.ORCHESTRATION && (
                  <>
                    {refreshLock.hint && (
                      <span className="text-xs text-slate-500">{refreshLock.hint}</span>
                    )}
                    <button
                      onClick={handleRefreshCache}
                      disabled={isRefreshing || refreshLock.locked}
                      className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium text-sm border transition-all
                    ${
                      isRefreshing || refreshLock.locked
                        ? 'bg-slate-100 border-slate-300 text-slate-400 cursor-not-allowed'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50 hover:border-slate-400 shadow-sm hover:shadow'
                    }
                  `}
                      title="Refresh DMN cache (clears 5-minute cache)"
                    >
                      {refreshLock.locked ? (
                        <Lock size={16} aria-hidden="true" />
                      ) : (
                        <RefreshCw size={16} className={isRefreshing ? 'animate-spin' : ''} />
                      )}
                      {isRefreshing ? 'Refreshing...' : 'Refresh Cache'}
                    </button>
                  </>
                )}

                <button
                  onClick={handleRunQuery}
                  disabled={isLoading}
                  className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium text-sm text-white shadow-sm transition-all
                  ${isLoading ? 'bg-blue-400 cursor-not-allowed' : 'bg-blue-600 hover:bg-blue-700 hover:shadow-md active:transform active:scale-95'}
                `}
                >
                  {isLoading ? (
                    <Loader2 className="animate-spin" size={16} />
                  ) : (
                    <Play size={16} fill="currentColor" />
                  )}
                  Run Query
                </button>
              </div>
            )}
          {/* #163: sign-in, needed only for actions that change shared state */}
          <div className="ml-4 flex-shrink-0">
            <SignInMenu />
          </div>
        </header>

        {/* Workspace Panels */}
        <div className="flex-1 flex overflow-hidden relative">
          {/* Error Overlay — a direct child of the workspace container rather than
              of the Right Panel, which is hidden in Orchestration, BPMN, Form,
              Document, ROPA, DSO and both validator views. handleRefreshCache can
              only be triggered from Orchestration, so its failures used to set the
              error state correctly and then have nowhere to render. */}
          {error && (
            <div className="absolute top-4 left-4 right-4 z-50 bg-red-50 text-red-700 px-4 py-3 rounded-lg border border-red-200 shadow-lg flex items-start gap-3 animate-fade-in-down motion-reduce:animate-none">
              <AlertCircle className="flex-shrink-0 mt-0.5" size={18} />
              <div className="text-sm whitespace-pre-wrap font-medium flex-1">{error}</div>
              <button
                onClick={() => setError(null)}
                className="ml-auto text-red-400 hover:text-red-700 text-xl font-bold leading-none"
                aria-label="Dismiss error"
              >
                &times;
              </button>
            </div>
          )}

          {/* Changelog View (Full Width) */}
          {viewMode === ViewMode.CHANGELOG && (
            <div className="flex-1 overflow-hidden">
              <Changelog />
            </div>
          )}

          {/* Orchestration View - Chain Builder */}
          {viewMode === ViewMode.ORCHESTRATION && (
            <div className="flex-1 overflow-hidden">
              <ChainBuilder endpoint={endpoint} />
            </div>
          )}

          {/* BPMN Modeler View */}
          {viewMode === ViewMode.BPMN && (
            <div className="flex-1 overflow-hidden">
              <BpmnModeler endpoint={endpoint} />
            </div>
          )}

          {/* Form Editor View */}
          {viewMode === ViewMode.FORM && (
            <div className="flex-1 overflow-hidden">
              <FormEditor />
            </div>
          )}

          {/* Document Composer View */}
          {viewMode === ViewMode.DOCUMENT && (
            <div className="flex-1 overflow-hidden">
              <DocumentComposer endpoint={endpoint} />
            </div>
          )}

          {viewMode === ViewMode.ROPA && (
            <div className="flex-1 overflow-hidden">
              <RopaEditor />
            </div>
          )}

          {viewMode === ViewMode.DSO && (
            <div className="flex-1 overflow-hidden">
              <DsoExplorer env={dsoEnv} link={dsoLink} />
            </div>
          )}

          {/* DMN Validator is always mounted (hidden via CSS rather than unmounted) so that
              files dropped onto its drop-zone are not lost when the user briefly navigates
              away to another view. All other views are conditionally rendered (unmounted
              when inactive) because they do not have local drag-and-drop state to preserve. */}
          <div
            className={`flex-1 overflow-hidden flex flex-col ${viewMode === ViewMode.VALIDATE ? '' : 'hidden'}`}
          >
            <DmnValidator apiBaseUrl={API_BASE_URL} />
          </div>

          {/* SHACL Validator — always mounted (hidden via CSS) for the same drag-and-drop
              state-preservation reason as the DMN Validator above. */}
          <div
            className={`flex-1 overflow-hidden flex flex-col ${viewMode === ViewMode.SHACL ? '' : 'hidden'}`}
          >
            <ShaclValidator apiBaseUrl={API_BASE_URL} />
          </div>

          {/* Settings Panel Overlay */}
          {showSettings && !settingsUnavailable && (
            <div className="absolute top-0 left-0 z-30 w-[450px] h-full bg-white border-r border-slate-200 shadow-2xl p-5 animate-slide-in-left motion-reduce:animate-none flex flex-col">
              <div className="flex justify-between items-center mb-4 border-b border-slate-100 pb-2">
                <h3 className="font-semibold text-slate-700 flex items-center gap-2">
                  <Settings size={18} /> Configuration
                </h3>
                <button
                  onClick={() => setShowSettings(false)}
                  className="text-slate-400 hover:text-slate-600 text-2xl leading-none"
                  aria-label="Close settings"
                >
                  &times;
                </button>
              </div>

              <div className="space-y-4 overflow-y-auto pr-1">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1 uppercase tracking-wider">
                    Active Endpoint URL
                  </label>
                  <input
                    type="text"
                    value={endpoint}
                    onChange={(e) => setEndpoint(e.target.value)}
                    className="w-full border border-slate-300 rounded px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none font-mono text-slate-600"
                  />

                  {/* Connection type indicator */}
                  <div className="flex items-center justify-between mt-1">
                    <p className="text-[10px] text-slate-400">
                      Changes are reset on browser refresh.
                    </p>
                    {/* Every query goes through the backend (#161): sparqlService.ts sends
                        it to POST /v1/triplydb/query, so connect-src can name one origin. */}
                    <div className="flex items-center gap-1.5 px-2 py-1 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                      <svg
                        className="w-3 h-3"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                        />
                      </svg>
                      <span>Proxied via Backend</span>
                    </div>
                  </div>
                </div>

                <hr className="border-slate-100" />

                <div>
                  <div className="flex justify-between items-center mb-2">
                    <label className="text-xs font-medium text-slate-500 uppercase tracking-wider">
                      Session Endpoints
                    </label>
                    <button
                      onClick={handleResetDefaults}
                      className="text-[10px] text-blue-500 hover:underline"
                    >
                      Reset Defaults
                    </button>
                  </div>

                  {!getReadTarget() && (
                    <p role="note" className="text-xs text-amber-700 mb-2">
                      {NO_READ_TARGET_NOTICE}
                    </p>
                  )}
                  <div className="space-y-2 mb-3 max-h-[300px] overflow-y-auto pr-1">
                    {savedEndpoints.map((ep, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between group p-2 rounded hover:bg-slate-50 border border-transparent hover:border-slate-200 transition-all"
                      >
                        <div
                          className="flex-1 min-w-0 cursor-pointer"
                          onClick={() => {
                            setEndpoint(ep.url);
                          }}
                        >
                          <div className="text-sm font-medium text-slate-700 truncate">
                            {ep.name}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate font-mono">
                            {ep.url}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {endpoint === ep.url && (
                            <span className="text-[10px] bg-green-100 text-green-700 px-1.5 py-0.5 rounded">
                              Active
                            </span>
                          )}
                          <button
                            onClick={() => handleDeleteEndpoint(idx)}
                            className="text-slate-300 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                            title="Remove Endpoint"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Add New Endpoint Form */}
                  <div className="bg-slate-50 p-3 rounded border border-slate-200 shadow-inner">
                    <div className="text-xs font-medium text-slate-500 mb-2">
                      Add New TripleDB/Jena Endpoint
                    </div>
                    <input
                      type="text"
                      placeholder="Display Name (e.g. Local TripleDB)"
                      value={newEndpointName}
                      onChange={(e) => setNewEndpointName(e.target.value)}
                      className="w-full mb-2 border border-slate-300 rounded px-2 py-1.5 text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="SPARQL Endpoint URL"
                        value={newEndpointUrl}
                        onChange={(e) => setNewEndpointUrl(e.target.value)}
                        className="flex-1 border border-slate-300 rounded px-2 py-1.5 text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none font-mono"
                      />
                      <button
                        onClick={handleAddEndpoint}
                        disabled={!newEndpointName || !newEndpointUrl}
                        className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded text-xs font-medium disabled:opacity-50 transition-colors shadow-sm"
                      >
                        <Plus size={16} />
                      </button>
                    </div>
                  </div>
                </div>

                <hr className="border-slate-100" />

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-2 uppercase tracking-wider">
                    DSO Environment
                  </label>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setDsoEnv('pre')}
                      className={`flex-1 py-2 text-xs font-medium rounded-lg border transition-colors ${
                        dsoEnv === 'pre'
                          ? 'bg-amber-100 text-amber-800 border-amber-300'
                          : 'bg-white text-slate-600 border-slate-300 hover:border-slate-400'
                      }`}
                    >
                      Pre-production
                    </button>
                    <button
                      onClick={() => setDsoEnv('prod')}
                      className={`flex-1 py-2 text-xs font-medium rounded-lg border transition-colors ${
                        dsoEnv === 'prod'
                          ? 'bg-green-100 text-green-800 border-green-300'
                          : 'bg-white text-slate-600 border-slate-300 hover:border-slate-400'
                      }`}
                    >
                      Production
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1">
                    Independent of the LDE environment. Persisted across sessions.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Left Editor Pane */}
          {viewMode !== ViewMode.VISUALIZE &&
            viewMode !== ViewMode.CHANGELOG &&
            viewMode !== ViewMode.ORCHESTRATION &&
            viewMode !== ViewMode.BPMN &&
            viewMode !== ViewMode.FORM &&
            viewMode !== ViewMode.DOCUMENT &&
            viewMode !== ViewMode.ROPA &&
            viewMode !== ViewMode.DSO &&
            viewMode !== ViewMode.VALIDATE &&
            viewMode !== ViewMode.SHACL && (
              <div className="w-1/2 md:w-[450px] lg:w-[500px] border-r border-slate-200 bg-white flex flex-col h-full shadow-sm z-10">
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="flex items-center justify-between px-4 py-2 bg-slate-50 border-b border-slate-200">
                    <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                      SPARQL Query Editor
                    </span>
                    <div className="flex gap-2">
                      <button
                        className="p-1 text-slate-400 hover:text-blue-600 transition-colors"
                        title="Copy to Clipboard"
                        onClick={() => navigator.clipboard.writeText(query)}
                      >
                        <Code2 size={16} />
                      </button>
                    </div>
                  </div>
                  <textarea
                    value={query}
                    onChange={handleQueryChange} // Changed from inline handler
                    className="flex-1 w-full p-4 font-mono text-sm text-slate-800 bg-white focus:outline-none resize-none leading-relaxed overflow-auto code-scroll"
                    spellCheck={false}
                    aria-label="SPARQL Query"
                  />
                </div>

                <div className="h-1/3 border-t border-slate-200 flex flex-col bg-slate-50 overflow-hidden">
                  <div className="px-4 py-2 border-b border-slate-200 flex justify-between items-center flex-shrink-0">
                    <span className="text-xs font-bold text-slate-500 uppercase">Library</span>
                  </div>
                  <div className="overflow-y-auto flex-1 p-2 space-y-1 custom-scrollbar">
                    {getLibraryQueries().map((q, idx) => (
                      <button
                        key={idx}
                        onClick={() => handleSampleClick(q.name)}
                        className={`w-full text-left px-3 py-2 text-sm rounded-md border transition-all truncate shadow-sm
                          ${
                            selectedLibraryQuery === q.name
                              ? 'bg-blue-100 text-blue-700 border-blue-200 font-medium shadow'
                              : 'text-slate-600 hover:bg-white hover:text-blue-600 border-transparent hover:border-slate-200 hover:shadow'
                          }
                        `}
                      >
                        {q.name}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

          {/* Right Panel */}
          {viewMode !== ViewMode.CHANGELOG &&
            viewMode !== ViewMode.ORCHESTRATION &&
            viewMode !== ViewMode.BPMN &&
            viewMode !== ViewMode.FORM &&
            viewMode !== ViewMode.DOCUMENT &&
            viewMode !== ViewMode.ROPA &&
            viewMode !== ViewMode.DSO &&
            viewMode !== ViewMode.VALIDATE &&
            viewMode !== ViewMode.SHACL && (
              <div className="flex-1 bg-slate-50 relative flex flex-col min-w-0 overflow-hidden">
                {viewMode === ViewMode.VISUALIZE ? (
                  <div className="flex-1 p-4 h-full overflow-hidden">
                    <GraphView data={sparqlResult} />
                  </div>
                ) : (
                  <div className="flex-1 flex flex-col h-full overflow-hidden">
                    <div className="px-6 py-3 border-b border-slate-200 bg-white flex justify-between items-center flex-shrink-0 shadow-sm">
                      <h3 className="text-sm font-semibold text-slate-700">
                        Results View
                        {sparqlResult && (
                          <span className="ml-2 px-2 py-0.5 bg-slate-100 text-slate-500 rounded-full text-xs font-normal border border-slate-200">
                            {sparqlResult.results.bindings.length} records
                          </span>
                        )}
                      </h3>
                      {sparqlResult && (
                        <button
                          onClick={handleExportCSV}
                          className="text-slate-600 hover:text-blue-600 flex items-center gap-1 text-xs transition-colors hover:bg-slate-50 px-2 py-1 rounded"
                        >
                          <Download size={14} /> Export CSV
                        </button>
                      )}
                    </div>
                    <div className="flex-1 overflow-auto bg-white custom-scrollbar">
                      {isLoading ? (
                        <div className="h-full flex flex-col items-center justify-center text-slate-400">
                          <Loader2 className="animate-spin mb-2" size={32} />
                          <p className="text-sm animate-pulse">Running SPARQL query...</p>
                        </div>
                      ) : (
                        <ResultsTable data={sparqlResult} endpoint={endpoint} />
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
        </div>
      </main>
    </div>
  );
};

export default App;
