/* eslint-disable @typescript-eslint/no-explicit-any */
import './BpmnModeler.css';
import './bpmn-js.css';
import '@bpmn-io/properties-panel/dist/assets/properties-panel.css';

import BpmnModeler from 'bpmn-js/lib/Modeler';
import {
  BpmnPropertiesPanelModule,
  BpmnPropertiesProviderModule,
  CamundaPlatformPropertiesProviderModule,
} from 'bpmn-js-properties-panel';
import camundaModdleDescriptor from 'camunda-bpmn-moddle/resources/camunda.json';
import { Download, Lock, Rocket, Save, X } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom/client';

import { BpmnService } from '@/src/services/bpmnService';

import { getConfig } from '../../config';
import { useLockedAction } from '../../hooks/useAuth';
import { authHeaders } from '../../services/auth';
import { getDeployTarget } from '../../services/deployTargetService';
import { DocumentService } from '../../services/documentService';
import { FormService } from '../../services/formService';
import { DocumentTemplate } from '../../types/document.types';
import { authProblemMessage } from '../../utils/authProblem';
import { collectBundleRefs, findProcessId, resolveSubProcesses } from '../../utils/deployBundle';
import { parseDocumentRefs } from '../../utils/documentRefs';
import { EMPTY_PHASE_VIEW, PhaseView, phaseViewFromXml } from '../../utils/phases/assignPhases';
import { checkPhases, PhaseFinding } from '../../utils/phases/phaseChecks';
import {
  firstProcess,
  isCountedNode,
  markerTargets,
  processOf,
  registerPhaseCommand,
  resolveProcessTarget,
} from '../../utils/phases/phaseCommands';
import { phaseCodeLabel, Scheme } from '../../utils/phases/phaseSet';
import { getProblemDetail } from '../../utils/problem';
import DmnTemplateSelector from './DmnTemplateSelector';
import DocumentTemplateSelector from './DocumentTemplateSelector';
import FormTemplateSelector from './FormTemplateSelector';
import PhaseMarkerSelector from './PhaseMarkerSelector';
import ProcessPhasesEditor from './ProcessPhasesEditor';
import ronlModdleDescriptor from './ronlModdleDescriptor.json';

const apiBase = () => getConfig().backendUrl;

/** One colour per phase, by its position in the set (#242). */
const PHASE_COLOURS = [
  '#0f766e',
  '#7c3aed',
  '#b45309',
  '#2563eb',
  '#be123c',
  '#4d7c0f',
  '#0369a1',
  '#a21caf',
];

/** Phase names and codes are user text, and overlays take raw HTML. */
const escapeHtml = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string
  );

interface BpmnCanvasProps {
  xml: string;
  endpoint: string;
  /**
   * The active process's own id. Used only to clear a stale save-failure
   * banner when the selection changes (#156) — `saveResult` otherwise
   * survives switching to an unrelated process and sits over its diagram.
   * Not required: omitted, the banner simply never auto-clears on its own,
   * same as before this prop existed.
   */
  processId?: string | null;
  /** True when the parent has pending footer (metadata) edits — enables the Save button. */
  hasFooterChanges?: boolean;
  /** Called when the canvas dirty state changes, so the parent can guard navigation. */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * May resolve `false` when the save reached the canvas but couldn't be
   * persisted — the caller shows a failure banner in that case. A `void`
   * return (or resolving `true`/`undefined`) is treated as success.
   */
  onSave: (xml: string) => void | boolean | Promise<void | boolean>;
  onElementSelect: (element: unknown) => void;
  onClose: () => void;
}

/** User's board-ownership choice in the deploy modal. boardOwner is mandatory. */
type BoardChoice = 'auto' | 'infra-board' | 'caseworker';

/**
 * Candidate-group → board mapping, mirrored from the backend's deploy-time
 * derivation. boardOwner is mandatory, so on 'auto' the UI resolves the board
 * here and sends that concrete value (used for both the Operaton tag and the
 * persisted LDE record). Keep in sync with operaton.service.ts BOARD_BY_GROUP.
 */
const BOARD_BY_GROUP: { match: RegExp; board: string }[] = [
  { match: /^(infra-projectteam|infra-medewerker|rip-[\w-]+)$/i, board: 'infra-board' },
  { match: /^(caseworker|case-workers|hr-medewerker)$/i, board: 'caseworker' },
];

/** Derive the owning board from candidate groups in a BPMN, or null if unknown. */
const deriveBoardOwnerFromXml = (xml: string): string | null => {
  const groups = new Set<string>();
  for (const m of xml.matchAll(/candidateGroups\s*=\s*["']([^"']+)["']/g)) {
    for (const g of m[1].split(',')) groups.add(g.trim());
  }
  let found: string | null = null;
  for (const g of groups) {
    for (const { match, board } of BOARD_BY_GROUP) {
      if (match.test(g)) {
        if (board === 'infra-board') return 'infra-board';
        found = board;
      }
    }
  }
  return found;
};

/** Extract the organization tag from a BPMN's ronl:organization attribute, or null if unset. */
const extractOrganizationFromXml = (xml: string): string | null => {
  return xml.match(/ronl:organization="([^"]+)"/)?.[1] ?? null;
};

const BpmnCanvas: React.FC<BpmnCanvasProps> = ({
  xml,
  endpoint,
  processId,
  hasFooterChanges = false,
  onDirtyChange,
  onSave,
  onElementSelect,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const propertiesPanelRef = useRef<HTMLDivElement>(null);
  const modelerRef = useRef<BpmnModeler | null>(null);
  const [hasChanges, setHasChanges] = useState(false);
  const [saveResult, setSaveResult] = useState<{ success: boolean; message: string } | null>(null);
  const [showDeployModal, setShowDeployModal] = useState(false);
  const deployLock = useLockedAction('deploy');
  const [isDeploying, setIsDeploying] = useState(false);
  // `warning` is the deploy that worked while its bundle did not get recorded
  // (#155): a success for Operaton, but not something to show a green tick
  // next to, since the process will not appear anywhere until it is redone.
  const [deployResult, setDeployResult] = useState<{
    success: boolean;
    warning?: boolean;
    message: string;
  } | null>(null);

  // Resources preview — populated when modal opens
  const [deployResources, setDeployResources] = useState<{
    processKey: string;
    bpmnFiles: string[];
    formFiles: string[];
    documentFiles: string[];
    unmatchedForms: string[];
    unmatchedDocuments: string[];
    // Set when the deploy modal opens; declared here so they are read typed,
    // not through `as any`, which would hide a rename (#300).
    ropaRefMissing?: boolean;
    languageMismatch?: boolean;
    languageList?: string[];
    phaseFindings?: PhaseFinding[];
  }>({
    processKey: '',
    bpmnFiles: [],
    formFiles: [],
    documentFiles: [],
    unmatchedForms: [],
    unmatchedDocuments: [],
  });

  // Board-ownership picker (deploy modal). `boardChoice` is the user's selection;
  // `boardAuto` is the auto-detected suggestion shown alongside the Auto option.
  const [boardChoice, setBoardChoice] = useState<BoardChoice>('auto');
  const [boardAuto, setBoardAuto] = useState<string | null>(null);
  const [deployOrganization, setDeployOrganization] = useState<string | null>(null);
  // The Operaton the backend actually deploys to (#165), shown in the modal
  // instead of a frontend build setting. null while loading or on failure —
  // the modal falls back to generic wording in both cases.
  const [deployTargetUrl, setDeployTargetUrl] = useState<string | null>(null);

  const [selectedElement, setSelectedElement] = useState<any>(null);

  // Every node's phase, recomputed from the saved XML after each change (#242).
  const [phaseView, setPhaseView] = useState<PhaseView>(EMPTY_PHASE_VIEW);
  // Awb has no attribute of its own (RBA recognises it by its markers), so a
  // fresh "Awb phases" choice lives here until the first marker exists.
  const [schemeIntent, setSchemeIntent] = useState<Scheme | 'none' | undefined>(undefined);
  const phaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const phasePanelRef = useRef<{
    key: string;
    container: HTMLElement;
    root: ReactDOM.Root;
  } | null>(null);

  const unmountPhasePanel = () => {
    const panel = phasePanelRef.current;
    phasePanelRef.current = null;
    if (!panel) return;
    panel.container.remove();
    // Deferred: unmounting a root synchronously while React commits another warns.
    setTimeout(() => panel.root.unmount());
  };

  // Keep latest onElementSelect in a ref so handleElementSelect can stay stable
  // across renders. Without this, an inline arrow at the parent (e.g. onElementSelect={() => {}})
  // would change identity every render and re-trigger the modeler-init effect below,
  // resetting the canvas on every keystroke that re-renders the parent.
  const onElementSelectRef = useRef(onElementSelect);
  useEffect(() => {
    onElementSelectRef.current = onElementSelect;
  }, [onElementSelect]);

  const handleElementSelect = useCallback((element: unknown) => {
    setSelectedElement(element);
    onElementSelectRef.current(element);
  }, []);

  // Clears a stale save-failure banner when the selected process changes
  // (#156) — keyed on `processId`, not `xml`, since `xml` also changes after
  // every save (success or failure) within the SAME process, which would
  // otherwise clear the banner the instant it appeared.
  useEffect(() => {
    setSaveResult(null);
  }, [processId]);

  useEffect(() => {
    if (!containerRef.current || !propertiesPanelRef.current) return;

    // Initialize modeler with properties panel modules
    const modeler = new BpmnModeler({
      container: containerRef.current,
      additionalModules: [
        BpmnPropertiesPanelModule,
        BpmnPropertiesProviderModule,
        CamundaPlatformPropertiesProviderModule,
      ],
      moddleExtensions: {
        camunda: camundaModdleDescriptor,
        ronl: ronlModdleDescriptor,
      },
    } as unknown);

    modelerRef.current = modeler;
    registerPhaseCommand(modeler.get('commandStack'), modeler.get('modeling'));

    // Attach properties panel
    const propertiesPanel = modeler.get('propertiesPanel') as any;
    propertiesPanel.attachTo(propertiesPanelRef.current);

    // Import XML after modeler is ready
    const importDiagram = async () => {
      try {
        await modeler.importXML(xml);
        const canvas = modeler.get('canvas') as any;
        canvas.zoom('fit-viewport');
        refreshDmnOverlays();
        schedulePhaseRefresh();
      } catch (err) {
        console.error('Failed to import BPMN:', err);
      }
    };

    const timer = setTimeout(() => {
      importDiagram();
    }, 100);

    // Listen for changes
    const eventBus = modeler.get('eventBus') as any;
    const handleChange = () => {
      setHasChanges(true);
      onDirtyChange?.(true);
      refreshDmnOverlays();
      schedulePhaseRefresh();
    };
    eventBus.on('commandStack.changed', handleChange);

    // Listen for element selection
    eventBus.on('selection.changed', (event: { newSelection: unknown[] }) => {
      const element = event.newSelection[0];
      handleElementSelect(element || null);
    });

    // Add custom mouse wheel zoom handler
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const canvas = modelerRef.current?.get('canvas') as any;
      if (!canvas) return;
      const currentZoom = canvas.zoom();
      const delta = e.deltaY > 0 ? -0.1 : 0.1;
      const newZoom = Math.max(0.2, Math.min(4, currentZoom + delta));
      canvas.zoom(newZoom);
    };

    const container = containerRef.current;
    container.addEventListener('wheel', handleWheel, { passive: false });

    // Cleanup
    return () => {
      clearTimeout(timer);
      if (phaseTimer.current) clearTimeout(phaseTimer.current);
      container.removeEventListener('wheel', handleWheel);
      eventBus.off('commandStack.changed', handleChange);
      propertiesPanel.detach();
      modeler.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [xml, onDirtyChange]);

  // Render DMN Template Selector when BusinessRuleTask is selected
  useEffect(() => {
    if (!selectedElement || !modelerRef.current) return;

    const elementType = selectedElement.type;

    // Clean up any existing React roots in the properties panel
    const cleanupReactRoots = () => {
      const existingContainers = document.querySelectorAll(
        '[id^="dmn-template-custom-"], [id^="form-template-custom-"]'
      );
      existingContainers.forEach((container) => {
        if (container.parentElement) {
          container.parentElement.removeChild(container);
        }
      });
      document.querySelectorAll('[id^="document-template-custom-"]').forEach((el) => {
        try {
          ReactDOM.createRoot(el).unmount();
        } catch {
          /* empty */
        }
        el.remove();
      });
    };

    if (elementType === 'bpmn:BusinessRuleTask') {
      // Clean up first
      cleanupReactRoots();

      // Create a container for the DMN selector in the properties panel
      const propertiesPanel = document.querySelector('.bio-properties-panel-scroll-container');

      if (!propertiesPanel) return;

      const selectorContainer = document.createElement('div');
      selectorContainer.id = `dmn-template-custom-${selectedElement.id}`;
      propertiesPanel.appendChild(selectorContainer);

      const modeling = modelerRef.current.get('modeling');
      const businessObject = selectedElement.businessObject;
      const currentDecisionRef = businessObject.get('camunda:decisionRef');

      // Render React component into the properties panel
      const root = ReactDOM.createRoot(selectorContainer);
      root.render(
        <DmnTemplateSelector
          endpoint={endpoint}
          element={selectedElement}
          modeling={modeling}
          selectedDecisionRef={currentDecisionRef}
        />
      );
    } else if (elementType === 'bpmn:UserTask' || elementType === 'bpmn:StartEvent') {
      cleanupReactRoots();

      const propertiesPanel = document.querySelector('.bio-properties-panel-scroll-container');
      if (!propertiesPanel) return;

      // ── Form selector ──
      const selectorContainer = document.createElement('div');
      selectorContainer.id = `form-template-custom-${selectedElement.id}`;
      propertiesPanel.appendChild(selectorContainer);

      const modeling = modelerRef.current.get('modeling');
      const businessObject = selectedElement.businessObject;
      const currentFormRef = businessObject.get('camunda:formRef');

      const root = ReactDOM.createRoot(selectorContainer);
      root.render(
        <FormTemplateSelector
          element={selectedElement}
          modeling={modeling}
          selectedFormRef={currentFormRef}
          selectedFormRefBinding={businessObject.get('camunda:formRefBinding')}
        />
      );

      // ── Document selector (UserTask only — not StartEvent) ──
      if (elementType === 'bpmn:UserTask') {
        const docSelectorContainer = document.createElement('div');
        docSelectorContainer.id = `document-template-custom-${selectedElement.id}`;
        propertiesPanel.appendChild(docSelectorContainer);

        const currentDocumentRef = businessObject.get('ronl:documentRef');

        const docRoot = ReactDOM.createRoot(docSelectorContainer);
        docRoot.render(
          <DocumentTemplateSelector
            element={selectedElement}
            modeling={modeling}
            selectedDocumentRef={currentDocumentRef}
          />
        );
      }
    } else {
      cleanupReactRoots();
    }

    // Cleanup when element changes
    return () => {
      cleanupReactRoots();
    };
  }, [selectedElement, endpoint]);

  // The phase panel (#242): the process editor for the process itself, the
  // picker for a node. Its root lives across edits and only re-renders with
  // the new phase view, so typing in it survives the recompute after each
  // change; it is re-mounted only when the selection or the process changes.
  // Declared after the selector effect, so it sits below the other selectors.
  useEffect(() => {
    const modeler = modelerRef.current;
    if (!modeler) return;
    const elementRegistry = modeler.get('elementRegistry') as any;
    const commandStack = modeler.get('commandStack');
    const rootElement = (modeler.get('canvas') as any).getRootElement();
    const rbaProcess = firstProcess(rootElement);

    let content: { key: string; node: React.ReactNode } | null = null;
    const processTarget = resolveProcessTarget(selectedElement, rootElement, elementRegistry);
    if (processTarget) {
      const participants = elementRegistry.filter((e: any) => e.type === 'bpmn:Participant');
      content = {
        key: `process-${processTarget.element.id ?? 'root'}`,
        node: (
          <ProcessPhasesEditor
            target={processTarget}
            nodes={markerTargets(elementRegistry, processTarget.moddleElement)}
            commandStack={commandStack}
            view={phaseView}
            schemeIntent={schemeIntent}
            onSchemeIntent={(scheme) => {
              setSchemeIntent(scheme);
              schedulePhaseRefresh();
            }}
            readByRba={!rbaProcess || processTarget.moddleElement === rbaProcess}
            note={
              !selectedElement && participants.length > 1
                ? "Editing the first participant's process, the one RBA reads."
                : undefined
            }
          />
        ),
      };
    } else if (
      selectedElement &&
      (isCountedNode(selectedElement) ||
        selectedElement.parent?.type === 'bpmn:SubProcess' ||
        selectedElement.businessObject?.$instanceOf?.('bpmn:FlowNode'))
    ) {
      // Also for a node RBA ignores (inside a subprocess, or a kind such as a
      // plain task): the picker then says why it offers no phases.
      const owner = processOf(selectedElement);
      content = {
        key: `node-${selectedElement.id}`,
        node: (
          <PhaseMarkerSelector
            element={selectedElement}
            commandStack={commandStack}
            view={phaseView}
            schemeIntent={schemeIntent}
            readByRba={!rbaProcess || !owner || owner === rbaProcess}
          />
        ),
      };
    }

    if (!content) {
      unmountPhasePanel();
      return;
    }
    let panel = phasePanelRef.current;
    if (!panel || panel.key !== content.key || !panel.container.isConnected) {
      unmountPhasePanel();
      const scroll = document.querySelector('.bio-properties-panel-scroll-container');
      if (!scroll) return;
      const container = document.createElement('div');
      container.id = `phase-panel-custom-${content.key}`;
      scroll.appendChild(container);
      panel = { key: content.key, container, root: ReactDOM.createRoot(container) };
      phasePanelRef.current = panel;
    }
    panel.root.render(content.node);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedElement, phaseView, schemeIntent]);

  useEffect(() => () => unmountPhasePanel(), []);

  /**
   * Recomputes every node's phase from the saved XML (#242) — the same input
   * RBA reads, so the canvas cannot drift from the stepper. Debounced: a burst
   * of edits costs one saveXML. A failed save or parse keeps the last view.
   */
  const schedulePhaseRefresh = () => {
    if (phaseTimer.current) clearTimeout(phaseTimer.current);
    phaseTimer.current = setTimeout(async () => {
      const modeler = modelerRef.current;
      if (!modeler) return;
      try {
        const { xml: current } = await modeler.saveXML({ format: false });
        if (!current) return;
        const view = phaseViewFromXml(current);
        setPhaseView(view);
        // Once the XML shows a scheme, it no longer needs the session intent.
        if (view.scheme !== 'none') setSchemeIntent(undefined);
        refreshPhaseOverlays(view);
      } catch (err) {
        console.warn('[BpmnCanvas] phase refresh skipped:', err);
      }
    }, 150);
  };

  /** Solid badge where a node starts a phase, outlined where it inherits one. */
  const refreshPhaseOverlays = (view: PhaseView) => {
    if (!modelerRef.current) return;
    const overlays = modelerRef.current.get('overlays') as any;
    const elementRegistry = modelerRef.current.get('elementRegistry') as any;
    overlays.remove({ type: 'phase-marker' });
    const set = view.set;
    if (!set || view.byNode.size === 0) return;
    elementRegistry.forEach((element: any) => {
      const assignment = view.byNode.get(element.id);
      if (!assignment) return;
      const index = set.phases.findIndex((p) => p.code === assignment.code);
      const phase = set.phases[index];
      const colour = PHASE_COLOURS[index % PHASE_COLOURS.length];
      const label = phaseCodeLabel(set, assignment.code);
      // The same text whether the node starts the phase or inherits it; only
      // solid versus outlined tells them apart. (A bare position number misled:
      // Awb phase 4+5 is one entry, so position 6 is Fase 7.)
      const text = set.scheme === 'awb' ? label : `${index + 1} · ${assignment.code}`;
      const kind = assignment.inherited ? 'phase-badge--inherited' : 'phase-badge--start';
      const title = escapeHtml(`${label} · ${phase?.name ?? ''}`);
      overlays.add(element.id, 'phase-marker', {
        position: { top: -10, left: -6 },
        html: `<div class="phase-badge ${kind}" style="--phase-colour:${colour}" title="${title}">${escapeHtml(text)}</div>`,
      });
    });
  };

  /**
   * Refresh DMN linked badges on all BusinessRuleTasks
   */
  const refreshDmnOverlays = () => {
    if (!modelerRef.current) return;

    const overlays = modelerRef.current.get('overlays') as any;
    const elementRegistry = modelerRef.current.get('elementRegistry') as any;

    overlays.remove({ type: 'dmn-linked' });
    overlays.remove({ type: 'form-linked' });
    overlays.remove({ type: 'document-linked' });

    elementRegistry.forEach((element: any) => {
      if (element.type === 'bpmn:BusinessRuleTask') {
        const decisionRef = element.businessObject.get('camunda:decisionRef');
        if (!decisionRef) return;
        const badgeWidth = 130;
        const leftOffset = Math.round((element.width - badgeWidth) / 2);
        overlays.add(element.id, 'dmn-linked', {
          position: { bottom: 8, left: leftOffset },
          html: `<div class="dmn-linked-badge" title="${decisionRef}">📋 ${decisionRef}</div>`,
        });
      }

      if (element.type === 'bpmn:UserTask') {
        const formRef = element.businessObject.get('camunda:formRef');
        if (!formRef) return;
        const badgeWidth = 130;
        const leftOffset = Math.round((element.width - badgeWidth) / 2);
        overlays.add(element.id, 'form-linked', {
          position: { bottom: 8, left: leftOffset },
          html: `<div class="form-linked-badge" title="${formRef}">📝 ${formRef}</div>`,
        });
      }

      if (element.type === 'bpmn:StartEvent') {
        const formRef = element.businessObject.get('camunda:formRef');
        if (!formRef) return;
        const badgeWidth = 110;
        const leftOffset = Math.round((element.width - badgeWidth) / 2);
        overlays.add(element.id, 'form-linked', {
          position: { bottom: -22, left: leftOffset },
          html: `<div class="form-linked-badge form-linked-badge--start" title="${formRef}">📝 ${formRef}</div>`,
        });
      }

      if (element.type === 'bpmn:UserTask') {
        // A task may carry several documents (see utils/documentRefs.ts). One
        // is named on the badge; more than one would not fit, so the badge
        // counts them and the title lists them.
        const documentRefs = parseDocumentRefs(element.businessObject.get('ronl:documentRef'));
        if (documentRefs.length === 0) return;
        const badgeWidth = 130;
        const leftOffset = Math.round((element.width - badgeWidth) / 2);
        const label =
          documentRefs.length === 1 ? documentRefs[0] : `${documentRefs.length} documents`;
        overlays.add(element.id, 'document-linked', {
          position: { bottom: -36, left: leftOffset }, // below the form badge
          html: `<div class="document-linked-badge" title="${documentRefs.join(', ')}">📄 ${label}</div>`,
        });
      }
    });
  };

  const handleSave = async () => {
    if (!modelerRef.current) return;
    try {
      const { xml: savedXml } = await modelerRef.current.saveXML({ format: true });
      const saved = await onSave(savedXml);
      setHasChanges(false);
      onDirtyChange?.(false);
      // `onSave` only ever returns `false` when it can distinguish a real
      // storage failure (BpmnModeler's handleSaveProcess awaits
      // BpmnService.saveProcess); anything else — void, true, undefined —
      // is treated as success so callers that don't report an outcome keep
      // behaving exactly as before.
      setSaveResult(
        saved === false
          ? {
              success: false,
              message:
                'Saved to the canvas, but could not be stored — the change will be lost on reload.',
            }
          : null
      );
    } catch (err) {
      console.error('Failed to save BPMN:', err);
      setSaveResult({
        success: false,
        message: err instanceof Error ? err.message : 'Failed to save the process.',
      });
    }
  };

  const handleExport = async () => {
    if (!modelerRef.current) return;
    try {
      const { xml: exportXml } = await modelerRef.current.saveXML({ format: true });
      const blob = new Blob([exportXml], { type: 'application/xml' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `process_${Date.now()}.bpmn`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Failed to export BPMN:', err);
    }
  };

  const handleOpenDeployModal = async () => {
    if (!modelerRef.current) return;
    const { xml } = await modelerRef.current.saveXML({ format: true });

    const processKey = findProcessId(xml) ?? 'process';

    const subProcessXmls = resolveSubProcesses(xml, BpmnService.getProcesses());
    const { formRefs: allFormRefs, documentRefs: allDocumentRefs } = collectBundleRefs(
      xml,
      subProcessXmls
    );

    const allForms = FormService.getForms();
    const matchedForms = allFormRefs.filter((ref) =>
      allForms.some((f) => (f.schema as Record<string, unknown>).id === ref)
    );
    const unmatchedForms = allFormRefs.filter(
      (ref) => !allForms.some((f) => (f.schema as Record<string, unknown>).id === ref)
    );

    const ropaRefMissing = !xml.includes('ronl:ropaRef=');

    const allDocumentTemplates = DocumentService.getTemplates();
    const matchedDocuments = allDocumentRefs.filter((ref) =>
      allDocumentTemplates.some((d) => d.id === ref)
    );
    // A referenced template that is not in local storage was previously dropped
    // from the payload without a word, so the deployment shipped without its
    // .document resource and the signing panel silently degraded to a plain
    // form at runtime. Surfaced and blocked here instead.
    const unmatchedDocuments = allDocumentRefs.filter(
      (ref) => !allDocumentTemplates.some((d) => d.id === ref)
    );

    // ─── Language consistency check ─────────────────────────────────────
    // Collect all distinct non-null language codes across the bundle.
    // DMNs are excluded by design (language-agnostic; stable English keys).
    const extractBpmnLanguage = (bpmnXml: string): string | undefined =>
      bpmnXml.match(/ronl:language="([^"]+)"/)?.[1];

    const languageSet = new Set<string>();
    const shellLang = extractBpmnLanguage(xml);
    if (shellLang) languageSet.add(shellLang);
    for (const sp of subProcessXmls) {
      const spLang = extractBpmnLanguage(sp.xml);
      if (spLang) languageSet.add(spLang);
    }
    for (const ref of matchedForms) {
      const f = allForms.find((x) => (x.schema as Record<string, unknown>).id === ref);
      if (f?.language) languageSet.add(f.language);
    }
    for (const ref of matchedDocuments) {
      const d = allDocumentTemplates.find((t) => t.id === ref);
      if (d?.language) languageSet.add(d.language);
    }
    const languageMismatch = languageSet.size > 1;
    const languageList = [...languageSet].sort();
    const phaseFindings = checkPhases(xml);
    // ────────────────────────────────────────────────────────────────────

    setDeployResources({
      processKey,
      bpmnFiles: [`${processKey}.bpmn`, ...subProcessXmls.map((sp) => sp.filename)],
      formFiles: matchedForms.map((ref) => `${ref}.form`),
      documentFiles: matchedDocuments.map((ref) => `${ref}.document`),
      unmatchedForms,
      unmatchedDocuments,
      ropaRefMissing,
      languageMismatch,
      languageList,
      phaseFindings,
    });
    // Pre-fill the board-ownership picker with the auto-detected board.
    setBoardAuto(deriveBoardOwnerFromXml(xml));
    setBoardChoice('auto');
    setDeployOrganization(extractOrganizationFromXml(xml));
    setDeployResult(null);
    setShowDeployModal(true);
    // Cached for the session (#165) — cheap to call on every open.
    getDeployTarget().then(setDeployTargetUrl);
  };

  const handleDeploy = async () => {
    if (!modelerRef.current) return;

    // boardOwner is mandatory. On 'auto' we send the auto-detected board so the
    // Operaton tag and the persisted LDE record carry the same concrete value.
    const boardOwner = boardChoice === 'auto' ? boardAuto : boardChoice;
    if (!boardOwner) {
      setDeployResult({
        success: false,
        message: 'Select a board — boardOwner is required before deploying.',
      });
      return;
    }

    if (!deployOrganization) {
      setDeployResult({
        success: false,
        message: 'Set an organization in the sidebar — organization is required before deploying.',
      });
      return;
    }

    setIsDeploying(true);

    try {
      const { xml } = await modelerRef.current.saveXML({ format: true });

      const subProcessXmls = resolveSubProcesses(xml, BpmnService.getProcesses());
      const { formRefs, documentRefs } = collectBundleRefs(xml, subProcessXmls);

      const allForms = FormService.getForms();
      const forms: { id: string; schema: Record<string, unknown> }[] = [];
      for (const ref of formRefs) {
        const match = allForms.find((f) => (f.schema as Record<string, unknown>).id === ref);
        if (match) forms.push({ id: ref, schema: match.schema });
      }

      const allDocumentTemplates = DocumentService.getTemplates();
      const documents: { id: string; template: DocumentTemplate }[] = [];
      for (const ref of documentRefs) {
        const match = allDocumentTemplates.find((d) => d.id === ref);
        if (match) documents.push({ id: ref, template: match });
      }

      const processKey = findProcessId(xml) ?? `process-${Date.now()}`;

      const response = await fetch(`${apiBase()}/api/dmns/process/deploy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({
          bpmnXml: xml,
          deploymentName: processKey,
          forms,
          documents,
          subProcesses: subProcessXmls,
          boardOwner,
          organization: deployOrganization,
        }),
      });

      const signInProblem = authProblemMessage(response.status, 'deploy');
      if (signInProblem) {
        setDeployResult({ success: false, message: signInProblem });
        return;
      }

      const data = await response.json();

      if (data.success) {
        // The backend now records the bundle itself, server-side, in the same
        // request as the Operaton deploy (#155) — there is no second write for
        // the browser to make, and so no local-storage identifier to look one
        // up by. `bundleRecorded` says whether that write actually landed; the
        // deploy itself already happened either way, so it stays a success.
        const recorded = Boolean(data.data.bundleRecorded);
        const message = recorded
          ? `Deployment ID: ${data.data.deploymentId}`
          : `Deployment ID: ${data.data.deploymentId} — the process was not recorded ` +
            `(${data.data.bundleRecordingError ?? 'unknown reason'}). It will not appear on ` +
            'the dashboard or the public site until it is saved and deployed again.';
        setDeployResult({ success: true, warning: !recorded, message });
      } else {
        setDeployResult({ success: false, message: getProblemDetail(data, 'Deployment failed') });
      }
    } catch (err) {
      setDeployResult({
        success: false,
        message: err instanceof Error ? err.message : 'Deployment failed',
      });
    } finally {
      setIsDeploying(false);
    }
  };

  const handleZoomIn = () => {
    const canvas = modelerRef.current?.get('canvas') as any;
    if (!canvas) return;
    canvas.zoom(Math.min(4, canvas.zoom() + 0.1));
  };

  const handleZoomOut = () => {
    const canvas = modelerRef.current?.get('canvas') as any;
    if (!canvas) return;
    canvas.zoom(Math.max(0.2, canvas.zoom() - 0.1));
  };

  const handleZoomReset = () => {
    const canvas = modelerRef.current?.get('canvas') as any;
    if (!canvas) return;
    canvas.zoom('fit-viewport');
  };

  // Resolved board the deploy will use (mandatory). null when 'auto' detects none
  // and the user hasn't picked one — deploy is blocked until then.
  const resolvedBoard = boardChoice === 'auto' ? boardAuto : boardChoice;

  return (
    <div className="flex-1 flex flex-col">
      {/* Toolbar */}
      <div className="h-14 bg-white border-b border-slate-200 flex items-center justify-between px-4">
        <div className="flex items-center gap-2">
          <button
            onClick={handleSave}
            disabled={!hasChanges && !hasFooterChanges}
            className={`
              flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors
              ${
                hasChanges || hasFooterChanges
                  ? 'bg-blue-600 text-white hover:bg-blue-700'
                  : 'bg-slate-100 text-slate-400 cursor-not-allowed'
              }
            `}
          >
            <Save size={16} />
            Save
          </button>

          {saveResult && !saveResult.success && (
            <span className="text-xs px-3 py-1.5 rounded-lg bg-red-50 text-red-700">
              ✗ {saveResult.message}
            </span>
          )}

          <button
            onClick={handleExport}
            className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors"
          >
            <Download size={16} />
            Export
          </button>
          <button
            onClick={handleOpenDeployModal}
            disabled={deployLock.locked}
            title={deployLock.hint ?? undefined}
            className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-blue-600"
          >
            {deployLock.locked ? <Lock size={16} aria-hidden="true" /> : <Rocket size={16} />}
            Deploy
          </button>
          {deployLock.hint && <span className="text-xs text-slate-500">{deployLock.hint}</span>}

          {deployResult && (
            <span
              className={`text-xs px-3 py-1.5 rounded-lg ${
                !deployResult.success
                  ? 'bg-red-50 text-red-700'
                  : deployResult.warning
                    ? 'bg-amber-50 text-amber-800'
                    : 'bg-green-50 text-green-700'
              }`}
            >
              {!deployResult.success ? '✗' : deployResult.warning ? '⚠' : '✓'}{' '}
              {deployResult.message}
            </span>
          )}
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 transition-colors"
          >
            Close
          </button>
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-1 border border-slate-300 rounded-lg overflow-hidden">
          <button
            onClick={handleZoomOut}
            className="px-3 py-1.5 text-slate-700 hover:bg-slate-50 transition-colors"
            title="Zoom Out"
          >
            −
          </button>
          <button
            onClick={handleZoomReset}
            className="px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 transition-colors border-x border-slate-300"
            title="Fit to Viewport"
          >
            Fit
          </button>
          <button
            onClick={handleZoomIn}
            className="px-3 py-1.5 text-slate-700 hover:bg-slate-50 transition-colors"
            title="Zoom In"
          >
            +
          </button>
        </div>
      </div>

      {/* Canvas and Properties Panel Container */}
      <div className="flex-1 flex overflow-hidden">
        {/* Canvas */}
        <div ref={containerRef} className="flex-1 bpmn-container" />

        {/* Properties Panel */}
        <div ref={propertiesPanelRef} className="bpmn-properties-panel" />
      </div>

      {showDeployModal && (
        /*
          z-[1100], not the z-50 the other dialogs use: this is the only one that
          opens over a bpmn-js canvas, and bpmn-js ships its own stacking with
          three digits. diagram-js.css puts .djs-context-pad at 100, .djs-popup
          at 200 and .djs-hover-tooltip at 1000; properties-panel.css puts its
          tooltip and its FEEL editor popup at 1001, both position:fixed. At
          z-50 the dialog opened under all of them — with a task selected its
          context pad sat on top of the modal and stayed clickable through the
          backdrop. 1100 clears the highest, and nothing in this app's own CSS
          sets z-index at all, so there is no other ceiling to respect.
        */
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[1100] p-4">
          {/*
            The resource list grows with the bundle — a RIP phase deploys 19-28
            files — so the dialog is capped at the viewport and split into three:
            a pinned header, a scrolling body, and a pinned footer. Without the
            cap the dialog grew past the screen and pushed Deploy/Cancel out of
            reach. min-h-0 is what actually lets the middle shrink; a flex child
            defaults to min-height:auto and would refuse to scroll without it.
          */}
          <div
            data-testid="deploy-modal"
            className="bg-white rounded-lg max-w-md w-full shadow-xl flex flex-col max-h-full"
          >
            {/* Header — pinned */}
            <div className="flex items-center justify-between px-6 pt-6 pb-4 flex-shrink-0">
              <h3 className="text-lg font-semibold">Deploy to Operaton</h3>
              <button
                onClick={() => {
                  setShowDeployModal(false);
                  setDeployResult(null);
                }}
                className="text-slate-400 hover:text-slate-600"
              >
                <X size={20} />
              </button>
            </div>

            {/* Body — the only part that scrolls */}
            <div data-testid="deploy-modal-body" className="flex-1 min-h-0 overflow-y-auto px-6">
              {/* Board ownership — deploy-time boardOwner tag */}
              <div className="mb-4 p-3 rounded-lg border-2 bg-slate-50 border-slate-200">
                <div className="flex items-center justify-between mb-2">
                  <div className="font-semibold text-sm text-slate-800">🏷️ Board ownership</div>
                  {boardAuto ? (
                    <span className="text-xs text-slate-500">
                      auto-detected: <span className="font-mono text-slate-700">{boardAuto}</span>
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">no board auto-detected</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'auto', label: boardAuto ? `Auto (${boardAuto})` : 'Auto (none)' },
                      { id: 'infra-board', label: 'Infra-board' },
                      { id: 'caseworker', label: 'Caseworker' },
                    ] as { id: BoardChoice; label: string }[]
                  ).map((opt) => {
                    const active = boardChoice === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBoardChoice(opt.id)}
                        disabled={isDeploying || deployResult?.success === true}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors disabled:opacity-50 ${
                          active
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 text-xs text-slate-500">
                  {boardChoice === 'auto' ? (
                    boardAuto ? (
                      <>
                        Auto-detected <span className="font-mono">{boardAuto}</span> from the
                        candidate groups.
                      </>
                    ) : (
                      'No board could be auto-detected — pick one to continue.'
                    )
                  ) : (
                    <>
                      Tagging as <span className="font-mono">{boardChoice}</span> — overrides
                      auto-detection.
                    </>
                  )}
                </div>
                {!resolvedBoard && (
                  <div className="mt-2 p-2 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-800">
                    ⚠️ A board owner is required. Select{' '}
                    <span className="font-mono">Infra-board</span> or{' '}
                    <span className="font-mono">Caseworker</span> before deploying.
                  </div>
                )}
              </div>

              {/* Organization — deploy-time tenant-id tag */}
              <div className="mb-4 p-3 rounded-lg border-2 bg-slate-50 border-slate-200">
                <div className="flex items-center justify-between mb-2">
                  <div className="font-semibold text-sm text-slate-800">🏢 Organization</div>
                  {deployOrganization ? (
                    <span className="text-xs font-mono text-slate-700">{deployOrganization}</span>
                  ) : (
                    <span className="text-xs text-slate-400">not set</span>
                  )}
                </div>
                {!deployOrganization && (
                  <div className="mt-2 p-2 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-800">
                    ⚠️ An organization is required. Set one in the sidebar&apos;s Organization field
                    before deploying.
                  </div>
                )}
              </div>

              {/* Resources preview */}
              <div className="mb-4 p-3 rounded-lg border-2 bg-blue-50 border-blue-200">
                <div className="font-semibold text-sm text-blue-800 mb-2">
                  🚀 Resources to deploy
                </div>
                <ul className="space-y-1">
                  {deployResources.bpmnFiles.map((f) => (
                    <li key={f} className="flex items-center gap-2 text-sm text-slate-700">
                      <span className="text-blue-500">📄</span> {f}
                    </li>
                  ))}
                  {deployResources.formFiles.map((f) => (
                    <li key={f} className="flex items-center gap-2 text-sm text-slate-700">
                      <span className="text-green-500">📝</span> {f}
                    </li>
                  ))}
                  {deployResources.documentFiles.map((f) => (
                    <li key={f} className="flex items-center gap-2 text-sm text-slate-700">
                      <span className="text-purple-500">📄</span> {f}
                    </li>
                  ))}
                </ul>
                {(deployResources.unmatchedForms.length > 0 ||
                  deployResources.unmatchedDocuments.length > 0) && (
                  <div className="mb-3 mt-3 p-3 rounded-lg bg-red-50 border border-red-300 text-xs text-red-800">
                    <div className="font-semibold mb-1">
                      ⛔ Referenced resources are missing from local storage
                    </div>
                    <ul className="mb-2 space-y-0.5">
                      {deployResources.unmatchedForms.map((ref) => (
                        <li key={`uf-${ref}`} className="font-mono">
                          {ref}.form
                        </li>
                      ))}
                      {deployResources.unmatchedDocuments.map((ref) => (
                        <li key={`ud-${ref}`} className="font-mono">
                          {ref}.document
                        </li>
                      ))}
                    </ul>
                    Deploying without them produces a bundle the engine cannot resolve at runtime.
                    Import them in the Form editor or Document composer first.
                  </div>
                )}
                {deployResources.ropaRefMissing && (
                  <div className="mb-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                    ⚠️ No <code className="font-mono">ronl:ropaRef</code> found on the process
                    element. Link a RoPA record in the BPMN properties panel before deploying to
                    production.
                  </div>
                )}
                {deployResources.languageMismatch && (
                  <div className="mb-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                    ⚠️ Bundle mixes languages:{' '}
                    <span className="font-mono">
                      {(deployResources.languageList ?? []).join(', ')}
                    </span>
                    . A deployed bundle should be a single language. Untag or retag the mismatched
                    artefact(s) before deploying.
                  </div>
                )}
                {deployResources.phaseFindings?.map((f) => (
                  <div
                    key={f.code}
                    className={`mb-3 p-3 rounded-lg text-xs ${
                      f.severity === 'error'
                        ? 'bg-red-50 border border-red-200 text-red-800'
                        : 'bg-amber-50 border border-amber-200 text-amber-800'
                    }`}
                  >
                    {f.severity === 'error' ? '✗ ' : '⚠️ '}
                    {f.message}
                  </div>
                ))}
                <div className="mt-2 text-xs text-slate-500">
                  {deployResources.bpmnFiles.length +
                    deployResources.formFiles.length +
                    deployResources.documentFiles.length}{' '}
                  resource(s) · process key:{' '}
                  <span className="font-mono">{deployResources.processKey}</span>
                </div>
              </div>

              {/* Operaton target — deploys always go to the backend's own
                  configured Operaton (#142); there is nothing left to pick.
                  Named from the backend itself (#165), not a frontend build
                  setting, so it can never drift from where deploys actually
                  go. Matches the modal's other status/help lines (e.g. the
                  board auto-detection note above): mt-2 text-xs text-slate-500. */}
              <div className="mb-4 mt-2 text-xs text-slate-500">
                Deploys to {deployTargetUrl ?? "the backend's configured Operaton"}.
              </div>
            </div>

            {/* Footer — pinned. The result banner rides with the buttons so the
                deployment id stays readable next to Close. */}
            <div className="flex-shrink-0 px-6 pb-6 pt-4 border-t border-slate-200">
              {/* Result banner */}
              {deployResult && (
                <div
                  className={`mb-4 p-3 rounded-lg text-sm ${
                    !deployResult.success
                      ? 'bg-red-50 text-red-700 border border-red-200'
                      : deployResult.warning
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : 'bg-green-50 text-green-700 border border-green-200'
                  }`}
                >
                  {!deployResult.success ? '✗ ' : deployResult.warning ? '⚠ ' : '✓ '}
                  {deployResult.message}
                </div>
              )}

              {/* Actions */}
              <div className="flex gap-2">
                <button
                  onClick={handleDeploy}
                  disabled={
                    isDeploying ||
                    deployResult?.success === true ||
                    !resolvedBoard ||
                    !deployOrganization ||
                    deployResources.unmatchedForms.length > 0 ||
                    deployResources.unmatchedDocuments.length > 0 ||
                    deployResources.phaseFindings?.some((f) => f.severity === 'error') === true
                  }
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors font-medium"
                >
                  {isDeploying ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      Deploying…
                    </>
                  ) : (
                    <>
                      <Rocket size={16} />
                      {deployResult?.success ? 'Deployed' : 'Deploy'}
                    </>
                  )}
                </button>
                <button
                  onClick={() => {
                    setShowDeployModal(false);
                    setDeployResult(null);
                  }}
                  className="px-4 py-2 border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
                >
                  {deployResult?.success ? 'Close' : 'Cancel'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default BpmnCanvas;
