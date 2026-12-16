import { Workflow } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import { BpmnService, ProcessIdConflict } from '../../services/bpmnService';
import { BpmnProcess } from '../../types';
import { extractCallActivityTargets } from '../../utils/bpmnLinks';
import { ASYLUM_MIGRATION_EXAMPLE_XML, DEFAULT_BPMN_XML } from '../../utils/bpmnTemplates';
import { EXAMPLE_VERSIONS, getStoredVersion, setStoredVersion } from '../../utils/exampleVersions';
import { freshProcessId, isValidProcessId, renameProcessId } from '../../utils/processIdentity';
import { applyRonlAttr, readRonlAttr, type RonlAttr } from '../../utils/ronlAttributes';
import BpmnCanvas from './BpmnCanvas';
import ProcessList from './ProcessList';

interface BpmnModelerProps {
  endpoint: string;
}

/**
 * Same pattern shape as the backend's own extraction in dmn.routes.ts, so
 * the two agree (#156):
 * - `[\w-]+:` (not just a literal `bpmn:`) so any namespace prefix matches,
 *   e.g. `bpmn2:process` — the old `(?:bpmn:)?` left every other prefix
 *   unmatched, which mattered once every save started recomputing this id:
 *   a `bpmn2:`-prefixed process used to save as "unknown" instead of its
 *   real id.
 * - `\b` right after `process` so `processType` (or any other tag merely
 *   starting with the word "process") is never mistaken for the element.
 * - an actual whitespace character (`\s`), not just a word boundary,
 *   immediately before `id=` — a bare `\b` also matches right after the `:`
 *   in `xsi:id`, since `:` is a non-word character, so
 *   `<bpmn:process id="REAL" xsi:id="WRONG">` used to capture "WRONG".
 */
const extractBpmnProcessId = (xml: string): string => {
  const match = xml.match(/<(?:[\w-]+:)?process\b[^>]*\sid="([^"]*)"/);
  const id = match?.[1]?.trim();
  return id ? id : 'unknown';
};

/**
 * Inspects all standalone processes and reclassifies them as shell or subprocess
 * based on their BPMN XML. A process with callActivity elements becomes a shell;
 * a process whose bpmnProcessId is referenced by a shell's callActivity becomes
 * a subprocess. Returns true when at least one record was updated.
 */
const reclassifyProcessRoles = (all: BpmnProcess[]): boolean => {
  const standalones = all.filter((p) => p.processRole === 'standalone');
  if (standalones.length === 0) return false;

  let changed = false;
  const promotedShells: BpmnProcess[] = [];

  for (const p of standalones) {
    if (extractCallActivityTargets(p.xml).length > 0) {
      const updated: BpmnProcess = { ...p, processRole: 'shell' };
      BpmnService.saveProcess(updated);
      promotedShells.push(updated);
      changed = true;
    }
  }

  const allShells = [...all.filter((p) => p.processRole === 'shell'), ...promotedShells];
  const promotedIds = new Set(promotedShells.map((s) => s.id));

  for (const p of standalones) {
    if (promotedIds.has(p.id)) continue;
    const parent = allShells.find(
      (s) => p.bpmnProcessId && extractCallActivityTargets(s.xml).includes(p.bpmnProcessId)
    );
    if (parent?.bpmnProcessId) {
      BpmnService.saveProcess({
        ...p,
        processRole: 'subprocess',
        calledElement: parent.bpmnProcessId,
        // Record the specific parent record's own id, not just its
        // bpmnProcessId — two shell records can share a bpmnProcessId (an
        // e2e-fixtures copy of a seeded example intentionally keeps the same
        // production Operaton key), and calledElement alone can't tell them
        // apart. See BpmnProcess.shellId.
        shellId: parent.id,
      });
      changed = true;
    }
  }

  return changed;
};

type FooterDraft = {
  language?: BpmnProcess['language'];
  organization?: string;
  ropaRef?: string;
  dsoActiviteitUrn?: string;
};

const BpmnModeler: React.FC<BpmnModelerProps> = ({ endpoint }) => {
  const [processes, setProcesses] = useState<BpmnProcess[]>(BpmnService.getProcesses());
  const [activeProcessId, setActiveProcessIdState] = useState<string | null>(null);
  // The mount-time seeding effect resolves long after the first render, so it
  // cannot read activeProcessId from its closure (always null there). It reads
  // this ref instead, which every selection change updates synchronously.
  const activeProcessIdRef = useRef<string | null>(null);
  const setActiveProcessId = useCallback((id: string | null) => {
    activeProcessIdRef.current = id;
    setActiveProcessIdState(id);
  }, []);
  const [currentXml, setCurrentXml] = useState<string>(DEFAULT_BPMN_XML);
  const [draft, setDraft] = useState<FooterDraft>({});
  const [hasFooterChanges, setHasFooterChanges] = useState(false);
  const [hasCanvasChanges, setHasCanvasChanges] = useState(false);
  // Surfaces a create/import/rename write that reached the canvas but could
  // not be persisted (#156) — these used to fire without checking the
  // result at all, so a failure here was invisible until the process
  // vanished on the next reload. Every message below names the process it
  // concerns (#156 fix round 2) so it can be shown safely no matter what is
  // selected by the time the write's result comes back — there is
  // deliberately no "still on the same process" guard here: a create,
  // import or rename that fails after the user has already clicked another
  // card (a click that also fires an in-flight edit's blur, e.g.
  // ProcessList.tsx's rename input) is exactly the swallowed-failure shape
  // #156 removes, and would otherwise leave an unsaved local record with no
  // signal at all. Switching or closing (below) clears whatever banner
  // already existed at that point, but a result that arrives afterward
  // still sets a fresh one.
  const [processError, setProcessError] = useState<string | null>(null);

  const activeProcess = processes.find((p) => p.id === activeProcessId) || null;

  /** Read the effective value for a footer field: draft wins, then process field, then XML. */
  const readEffective = <K extends keyof FooterDraft>(
    key: K,
    xmlAttr: RonlAttr
  ): FooterDraft[K] | undefined => {
    if (key in draft) return draft[key];
    if (key === 'language' || key === 'organization') {
      const v = activeProcess?.[key as 'language' | 'organization'];
      if (v) return v as FooterDraft[K];
    }
    return readRonlAttr(currentXml, xmlAttr) as FooterDraft[K] | undefined;
  };

  /** True when the user has unsaved canvas edits or unsaved footer edits. */
  const hasUnsavedChanges = hasCanvasChanges || hasFooterChanges;

  /** Confirm with the user before discarding unsaved changes. Returns true to proceed. */
  const confirmDiscardIfDirty = (): boolean => {
    if (!hasUnsavedChanges) return true;
    return window.confirm(
      'You have unsaved changes on this process.\n\nDiscard them and continue?'
    );
  };

  const resetEditState = () => {
    setDraft({});
    setHasFooterChanges(false);
    setHasCanvasChanges(false);
  };

  /**
   * Seed / refresh versioned example processes on mount.
   * Re-fetches from public/examples/flevoland/ whenever EXAMPLE_VERSIONS
   * has been bumped above the version stored in localStorage.
   * Asylum Migration stays inline (WIP, not a reference deployment file).
   */
  useEffect(() => {
    const seed = async () => {
      const updated: BpmnProcess[] = [];

      // --- AWB Shell Process ---
      const awbId = 'example_awb_process';
      if (getStoredVersion(awbId) < EXAMPLE_VERSIONS[awbId]) {
        const xml = await fetch('/examples/flevoland/AwbShellProcess.bpmn').then((r) => r.text());
        const awbExample: BpmnProcess = {
          id: awbId,
          name: 'AWB Generic Process (Example)',
          description:
            'AWB General Administrative Law Act shell: 8-phase procedural process reusable across all Dutch government public services',
          xml,
          createdAt: '2026-02-10T14:30:00.000Z',
          updatedAt: new Date().toISOString(),
          linkedDmnTemplates: ['AwbCompletenessCheck', 'ArchivesActRetention'],
          readonly: false,
          status: 'example',
          bpmnProcessId: 'AwbShellProcess',
          processRole: 'shell',
          organization: 'flevoland',
        };
        BpmnService.saveProcess(awbExample);
        setStoredVersion(awbId, EXAMPLE_VERSIONS[awbId]);
        updated.push(awbExample);
      }

      // --- Tree Felling Subprocess ---
      const treeId = 'example_tree_felling';
      if (getStoredVersion(treeId) < EXAMPLE_VERSIONS[treeId]) {
        const xml = await fetch('/examples/flevoland/TreeFellingPermitSubProcess.bpmn').then((r) =>
          r.text()
        );
        const treeFellingExample: BpmnProcess = {
          id: treeId,
          name: 'Tree Felling Permit (Example)',
          description: 'Example BPMN process demonstrating DMN decision tasks with embedded forms',
          xml,
          createdAt: '2026-01-15T10:00:00.000Z',
          updatedAt: new Date().toISOString(),
          linkedDmnTemplates: ['TreeFellingDecision', 'ReplacementTreeDecision'],
          readonly: false,
          status: 'example',
          bpmnProcessId: 'TreeFellingPermitSubProcess',
          processRole: 'subprocess',
          organization: 'flevoland',
          calledElement: 'AwbShellProcess',
          shellId: awbId,
        };
        BpmnService.saveProcess(treeFellingExample);
        setStoredVersion(treeId, EXAMPLE_VERSIONS[treeId]);
        updated.push(treeFellingExample);
      }

      // --- AWB Zorgtoeslag Process (shell wired for zorgtoeslag provisional) ---
      const awbZorgId = 'example_awb_zorgtoeslag';
      if (getStoredVersion(awbZorgId) < EXAMPLE_VERSIONS[awbZorgId]) {
        const xml = await fetch('/examples/toeslagen/AwbZorgtoeslagProcess.bpmn').then((r) =>
          r.text()
        );
        const awbZorgExample: BpmnProcess = {
          id: awbZorgId,
          name: 'AWB Zorgtoeslag — Provisional Entitlement (Example)',
          description:
            'AWB shell process wired for the Zorgtoeslag provisional entitlement subprocess. Isolated bundle deployable independently from the Tree Felling Permit.',
          xml,
          createdAt: '2026-03-18T00:00:00.000Z',
          updatedAt: new Date().toISOString(),
          linkedDmnTemplates: [
            'AwbCompletenessCheck',
            'ArchivesActRetention',
            'resultaat_zorgtoeslag',
          ],
          readonly: false,
          status: 'example',
          bpmnProcessId: 'AwbZorgtoeslagProcess',
          processRole: 'shell',
          organization: 'toeslagen',
        };
        BpmnService.saveProcess(awbZorgExample);
        setStoredVersion(awbZorgId, EXAMPLE_VERSIONS[awbZorgId]);
        updated.push(awbZorgExample);
      }

      // --- Zorgtoeslag Provisional Subprocess ---
      const zorgProvisionalId = 'example_zorgtoeslag_provisional';
      if (getStoredVersion(zorgProvisionalId) < EXAMPLE_VERSIONS[zorgProvisionalId]) {
        const xml = await fetch('/examples/toeslagen/ZorgtoeslagProvisionalSubProcess.bpmn').then(
          (r) => r.text()
        );
        const zorgProvisionalExample: BpmnProcess = {
          id: zorgProvisionalId,
          name: 'Zorgtoeslag — Provisional Entitlement (Example)',
          description:
            'Zorgtoeslag provisional entitlement subprocess: validates application, retrieves income data, evaluates DMN entitlement, and routes to caseworker review. Called from the AWB Generic Process via a Call Activity (Phase 4+5).',
          xml,
          createdAt: '2026-03-17T00:00:00.000Z',
          updatedAt: new Date().toISOString(),
          linkedDmnTemplates: ['resultaat_zorgtoeslag'],
          readonly: false,
          status: 'example',
          bpmnProcessId: 'ZorgtoeslagProvisionalSubProcess',
          processRole: 'subprocess',
          organization: 'toeslagen',
          calledElement: 'AwbZorgtoeslagProcess',
          shellId: awbZorgId,
        };
        BpmnService.saveProcess(zorgProvisionalExample);
        setStoredVersion(zorgProvisionalId, EXAMPLE_VERSIONS[zorgProvisionalId]);
        updated.push(zorgProvisionalExample);
      }

      // --- Thuisbatterij Subsidie Process (shell wired for the subsidy decision) ---
      const tbAanvraagId = 'example_thuisbatterij_aanvraag';
      if (getStoredVersion(tbAanvraagId) < EXAMPLE_VERSIONS[tbAanvraagId]) {
        const xml = await fetch(
          '/examples/flevoland/ThuisbatterijSubsidieAanvraagProcess.bpmn'
        ).then((r) => r.text());
        const tbAanvraagExample: BpmnProcess = {
          id: tbAanvraagId,
          name: 'Subsidie Thuisbatterij Flevoland (Example)',
          description:
            'AWB shell process for the Provincie Flevoland thuisbatterij subsidy: admissibility check, decision subprocess, notification and archiving. Deployable independently from the Tree Felling Permit and Zorgtoeslag bundles.',
          xml,
          createdAt: '2026-06-10T00:00:00.000Z',
          updatedAt: new Date().toISOString(),
          linkedDmnTemplates: ['ThuisbatterijCompletenessCheck', 'ArchivesActRetention'],
          readonly: false,
          status: 'example',
          bpmnProcessId: 'ThuisbatterijSubsidieAanvraagProcess',
          processRole: 'shell',
          organization: 'flevoland',
        };
        BpmnService.saveProcess(tbAanvraagExample);
        setStoredVersion(tbAanvraagId, EXAMPLE_VERSIONS[tbAanvraagId]);
        updated.push(tbAanvraagExample);
      }

      // --- Thuisbatterij Decision Subprocess ---
      const tbDecisionId = 'example_thuisbatterij_decision';
      if (getStoredVersion(tbDecisionId) < EXAMPLE_VERSIONS[tbDecisionId]) {
        const xml = await fetch(
          '/examples/flevoland/ThuisbatterijSubsidieDecisionSubProcess.bpmn'
        ).then((r) => r.text());
        const tbDecisionExample: BpmnProcess = {
          id: tbDecisionId,
          name: 'Thuisbatterijsubsidie — Beoordeling recht en hoogte (Example)',
          description:
            'Evaluates the RechtEnHoogteSubsidieThuisbatterij DRD (entitlement and amount, including the budget ceiling) and routes to caseworker review. Called from the shell via a Call Activity (Phase 4+5). Its DMNs are generated from TTL and deployed separately, without a tenant.',
          xml,
          createdAt: '2026-06-10T00:00:00.000Z',
          updatedAt: new Date().toISOString(),
          linkedDmnTemplates: ['RechtOpSubsidieThuisbatterij', 'BehaalbareHoogteSubsidie'],
          readonly: false,
          status: 'example',
          bpmnProcessId: 'ThuisbatterijSubsidieDecisionSubProcess',
          processRole: 'subprocess',
          organization: 'flevoland',
          calledElement: 'ThuisbatterijSubsidieAanvraagProcess',
          shellId: tbAanvraagId,
        };
        BpmnService.saveProcess(tbDecisionExample);
        setStoredVersion(tbDecisionId, EXAMPLE_VERSIONS[tbDecisionId]);
        updated.push(tbDecisionExample);
      }

      // --- Zorgtoeslag Final Subprocess ---
      const zorgFinalId = 'example_zorgtoeslag_final';
      if (getStoredVersion(zorgFinalId) < EXAMPLE_VERSIONS[zorgFinalId]) {
        const xml = await fetch('/examples/toeslagen/ZorgtoeslagFinalSubProcess.bpmn').then((r) =>
          r.text()
        );
        const zorgFinalExample: BpmnProcess = {
          id: zorgFinalId,
          name: 'Zorgtoeslag — Final Settlement (Example)',
          description:
            'Zorgtoeslag final settlement subprocess: started via FinalIncomeReceived message (from Belastingdienst or caseworker). Evaluates confirmed annual income via DMN, routes to caseworker review, and sets settlement outcome (underpaid / overpaid / settled) for AWB Task_Phase7_Payment.',
          xml,
          createdAt: '2026-03-17T00:00:00.000Z',
          updatedAt: new Date().toISOString(),
          linkedDmnTemplates: ['resultaat_zorgtoeslag'],
          readonly: false,
          status: 'example',
          bpmnProcessId: 'ZorgtoeslagFinalSubProcess',
          processRole: 'subprocess',
          organization: 'toeslagen',
          calledElement: 'AwbZorgtoeslagProcess',
          shellId: awbZorgId,
        };
        BpmnService.saveProcess(zorgFinalExample);
        setStoredVersion(zorgFinalId, EXAMPLE_VERSIONS[zorgFinalId]);
        updated.push(zorgFinalExample);
      }

      // --- DvTP Toestemming geven (standalone) ---
      const dvtpId = 'example_dvtp_toestemming';
      if (getStoredVersion(dvtpId) < EXAMPLE_VERSIONS[dvtpId]) {
        const xml = await fetch('/examples/dvtp/DvtpToestemmingGevenProcess.bpmn').then((r) =>
          r.text()
        );
        const dvtpExample: BpmnProcess = {
          id: dvtpId,
          name: 'DvTP — Flow A: Toestemming geven (Example)',
          description:
            'DvTP Flow A: standalone consent-granting process. Citizens grant or refuse permission for private parties to access their government data. Implements FR-01 t/m FR-32.',
          xml,
          createdAt: '2026-03-19T00:00:00.000Z',
          updatedAt: new Date().toISOString(),
          linkedDmnTemplates: ['DvtpConfigCheck', 'DvtpDelegationCheck'],
          readonly: true,
          status: 'example',
          bpmnProcessId: 'DvtpToestemmingGevenProcess',
          processRole: 'standalone',
          organization: 'bzk',
        };
        BpmnService.saveProcess(dvtpExample);
        setStoredVersion(dvtpId, EXAMPLE_VERSIONS[dvtpId]);
        updated.push(dvtpExample);
      }

      // --- HR-capacity (Dutch; the English variant was removed, #254 item 6) ---
      const hrCapacityNlId = 'example_hr_capacity_nl';
      if (getStoredVersion(hrCapacityNlId) < EXAMPLE_VERSIONS[hrCapacityNlId]) {
        const xml = await fetch(
          '/examples/flevoland/HR-capacity/ManagementCapacityClaimProcess.bpmn'
        ).then((r) => r.text());
        const hrCapacityNlExample: BpmnProcess = {
          id: hrCapacityNlId,
          name: 'Beheer capaciteitsclaim — proces (Voorbeeld, NL)',
          description:
            'HR-capacity Management Capacity Claim Process: Dutch labels, with the shared routing DMN and its English keys and variable values.',
          xml,
          createdAt: '2026-04-26T12:00:00.000Z',
          updatedAt: new Date().toISOString(),
          linkedDmnTemplates: ['CapacityClaimRouting'],
          readonly: false,
          status: 'example',
          bpmnProcessId: 'ManagementCapacityClaimProcess',
          processRole: 'standalone',
          language: 'nl',
          organization: 'flevoland',
        };
        BpmnService.saveProcess(hrCapacityNlExample);
        setStoredVersion(hrCapacityNlId, EXAMPLE_VERSIONS[hrCapacityNlId]);
        updated.push(hrCapacityNlExample);
      }

      // --- Besluitvorming onder gedelegeerde bevoegdheid (NL) ---
      const besluitGbId = 'example_besluit_gb';
      if (getStoredVersion(besluitGbId) < EXAMPLE_VERSIONS[besluitGbId]) {
        const xml = await fetch(
          '/examples/flevoland/besluitvorming-gedelegeerd/GedelegeerdBesluitProcess.bpmn'
        ).then((r) => r.text());
        const besluitGbExample: BpmnProcess = {
          id: besluitGbId,
          name: 'Besluitvorming onder gedelegeerde bevoegdheid (Voorbeeld, NL)',
          description:
            'Besluit voorbereiden, toetsen en ondertekenen onder gedelegeerde bevoegdheid, met escalatie naar de bevoegde bestuursautoriteit. Ondertekening via ValidSign.',
          xml,
          createdAt: '2026-10-02T09:00:00.000Z',
          updatedAt: new Date().toISOString(),
          linkedDmnTemplates: ['GedelegeerdBesluitRoute'],
          readonly: false,
          status: 'example',
          bpmnProcessId: 'GedelegeerdBesluitProcess',
          processRole: 'standalone',
          language: 'nl',
          organization: 'flevoland',
        };
        BpmnService.saveProcess(besluitGbExample);
        setStoredVersion(besluitGbId, EXAMPLE_VERSIONS[besluitGbId]);
        updated.push(besluitGbExample);
      }

      // --- Asylum Migration (inline WIP, no version tracking needed) ---
      const asylumId = 'wip_asylum_migration';
      if (!BpmnService.getProcess(asylumId)) {
        const asylumMigration: BpmnProcess = {
          id: asylumId,
          name: 'Migration & Asylum Procedure',
          description: 'Complex migration and asylum procedure - work in progress',
          xml: ASYLUM_MIGRATION_EXAMPLE_XML,
          createdAt: '2026-02-18T09:15:00.000Z',
          updatedAt: '2026-02-18T09:15:00.000Z',
          linkedDmnTemplates: [],
          readonly: false,
          status: 'wip',
          bpmnProcessId: 'Process_Migratie_en_Asiel',
          processRole: 'standalone',
          organization: 'ind',
        };
        BpmnService.saveProcess(asylumMigration);
        updated.push(asylumMigration);
      }

      if (updated.length > 0) {
        const allProcesses = BpmnService.getProcesses();
        setProcesses(allProcesses);
        // Only when nothing is selected now: a process the user created or
        // opened while seeding ran must stay selected.
        if (!activeProcessIdRef.current) {
          setActiveProcessId(updated[0].id);
          setCurrentXml(updated[0].xml);
        }
      }
    };

    seed();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    BpmnService.hydrateFromServer().then((all) => {
      if (reclassifyProcessRoles(all)) {
        setProcesses(BpmnService.getProcesses());
      } else {
        setProcesses(all);
      }
    });
  }, []);

  const handleCreateProcess = () => {
    if (!confirmDiscardIfDirty()) return;
    // Every new process would otherwise start with the template's own process
    // id, and a second one in the same organisation would be refused (#171).
    const templateId = extractBpmnProcessId(DEFAULT_BPMN_XML);
    const xml = renameProcessId(DEFAULT_BPMN_XML, templateId, freshProcessId(templateId));
    const newProcess: BpmnProcess = {
      id: `process_${Date.now()}`,
      name: 'New Process',
      xml,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      linkedDmnTemplates: [],
      bpmnProcessId: extractBpmnProcessId(xml),
      processRole: 'standalone',
    };
    // BpmnService.saveProcess writes to localStorage synchronously before
    // its network part resolves, so the local state below reflects the new
    // process immediately, same as before create/import/rename started
    // checking the write's result (#156 fix round 1) — only the error
    // reporting waits on the network.
    const savePromise = Promise.resolve(BpmnService.saveProcess(newProcess));
    setProcessError(null);
    setProcesses(BpmnService.getProcesses());
    setActiveProcessId(newProcess.id);
    setCurrentXml(newProcess.xml);
    resetEditState();
    savePromise.then((saved) => {
      if (saved === false) {
        setProcessError(`Could not save "${newProcess.name}" to the server.`);
      }
    });
  };

  const handleImportProcess = (xml: string, name: string, inferredLanguage?: string) => {
    // Prefer language embedded in the XML; fall back to filename-inferred value.
    const xmlLanguage = xml.match(/ronl:language="([^"]+)"/)?.[1];
    const language = (xmlLanguage ?? inferredLanguage) as BpmnProcess['language'] | undefined;
    const organization = xml.match(/ronl:organization="([^"]+)"/)?.[1];
    // e2e-fixtures BPMN files carry a stable textAnnotation marker (see
    // e2e-fixtures/manifest.json) — self-describing, so no manifest lookup needed.
    const isE2EFixture = xml.includes('id="Annotation_E2EFixture"');

    const newProcess: BpmnProcess = {
      id: `process_${Date.now()}`,
      name,
      xml,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      linkedDmnTemplates: [],
      status: isE2EFixture ? 'e2e' : 'wip',
      bpmnProcessId: extractBpmnProcessId(xml),
      processRole: 'standalone',
      language,
      organization,
    };
    const savePromise = Promise.resolve(BpmnService.saveProcessDetailed(newProcess));
    setProcessError(null);
    reclassifyProcessRoles(BpmnService.getProcesses());
    setProcesses(BpmnService.getProcesses());
    setActiveProcessId(newProcess.id);
    setCurrentXml(xml);
    resetEditState();
    savePromise.then((outcome) => {
      if (outcome?.saved) return;
      if (outcome?.conflict) {
        void resolveImportConflict(newProcess, outcome.conflict);
        return;
      }
      setProcessError(`Could not save the imported process "${name}" to the server.`);
    });
  };

  /**
   * The organisation already has a stored process with the imported process id
   * (#171). The refused import is dropped locally; the user either replaces the
   * existing process's content with the import, keeping that process's record,
   * status and deploy stamp, or gives the import another process id.
   */
  const resolveImportConflict = async (imported: BpmnProcess, conflict: ProcessIdConflict) => {
    BpmnService.forgetLocal(imported.id);
    const { bpmnProcessId, existing } = conflict;
    const where = conflict.organization ? ` in ${conflict.organization}` : '';

    const replace = window.confirm(
      `Process id "${bpmnProcessId}" is already used by "${existing.name}"${where}.\n\n` +
        `OK: replace "${existing.name}" with this import.\n` +
        `Cancel: give the import another process id.`
    );

    let target: BpmnProcess;
    if (replace) {
      const holder = BpmnService.getProcess(existing.id);
      target = {
        ...(holder ?? {
          ...imported,
          name: existing.name,
          status: existing.status as BpmnProcess['status'],
        }),
        id: existing.id,
        xml: imported.xml,
        bpmnProcessId,
        language: imported.language ?? holder?.language,
        organization: imported.organization ?? holder?.organization,
        updatedAt: new Date().toISOString(),
      };
    } else {
      const newId = window.prompt(
        `Choose another process id for "${imported.name}":`,
        freshProcessId(bpmnProcessId)
      );
      if (!newId || !isValidProcessId(newId)) {
        setProcesses(BpmnService.getProcesses());
        setActiveProcessId(existing.id);
        setProcessError(
          newId
            ? `"${newId}" is not a valid process id; "${imported.name}" was not imported.`
            : `"${imported.name}" was not imported: process id "${bpmnProcessId}" is already used by "${existing.name}"${where}.`
        );
        return;
      }
      target = {
        ...imported,
        xml: renameProcessId(imported.xml, bpmnProcessId, newId),
        bpmnProcessId: newId,
      };
    }

    const outcome = await BpmnService.saveProcessDetailed(target);
    reclassifyProcessRoles(BpmnService.getProcesses());
    setProcesses(BpmnService.getProcesses());
    setActiveProcessId(target.id);
    setCurrentXml(target.xml);
    resetEditState();
    if (!outcome.saved) {
      setProcessError(
        outcome.conflict
          ? `Process id "${outcome.conflict.bpmnProcessId}" is also in use, by "${outcome.conflict.existing.name}". "${imported.name}" was not saved.`
          : `Could not save the imported process "${imported.name}" to the server.`
      );
    }
  };

  const handleLoadProcess = (processId: string) => {
    if (processId === activeProcessId) return;
    if (!confirmDiscardIfDirty()) return;
    const process = BpmnService.getProcess(processId);
    if (process) {
      setActiveProcessId(process.id);
      setCurrentXml(process.xml);
      setProcessError(null);
      resetEditState();
    }
  };

  const handleSaveProcess = async (xml: string): Promise<boolean> => {
    if (!activeProcessId) return false;
    const process = BpmnService.getProcess(activeProcessId);
    if (!process) return false;

    // Apply pending footer edits to the XML.
    let mergedXml = xml;
    if ('language' in draft) mergedXml = applyRonlAttr(mergedXml, 'language', draft.language);
    if ('organization' in draft)
      mergedXml = applyRonlAttr(mergedXml, 'organization', draft.organization);
    if ('ropaRef' in draft) mergedXml = applyRonlAttr(mergedXml, 'ropaRef', draft.ropaRef);
    if ('dsoActiviteitUrn' in draft)
      mergedXml = applyRonlAttr(mergedXml, 'dsoActiviteitUrn', draft.dsoActiviteitUrn);

    // Recomputed from the XML being saved, not carried over from create/
    // import time (#156) — otherwise renaming the process id in the
    // properties panel leaves the stored value stale forever, and the next
    // deploy creates a second row keyed by the new id. But when extraction
    // finds no `<process>` element to match at all, "unknown" is not an
    // improvement over whatever id the record already had — fall back to
    // the existing value rather than overwriting a good id with the
    // sentinel (e.g. a save mid-edit where the process element is
    // momentarily malformed, or an XML shape this extraction doesn't
    // recognise).
    const extractedBpmnProcessId = extractBpmnProcessId(mergedXml);
    const merged: BpmnProcess = {
      ...process,
      xml: mergedXml,
      bpmnProcessId:
        extractedBpmnProcessId === 'unknown'
          ? (process.bpmnProcessId ?? extractedBpmnProcessId)
          : extractedBpmnProcessId,
      language: 'language' in draft ? draft.language : process.language,
      organization: 'organization' in draft ? draft.organization : process.organization,
      updatedAt: new Date().toISOString(),
    };

    // The primary save's own outcome is what's reported back to the canvas
    // (BpmnCanvas.handleSave shows a banner on false, see #155); the shell →
    // subprocess propagation below is a best-effort side effect and doesn't
    // change that signal — a cascade failure is only logged.
    const outcome = await BpmnService.saveProcessDetailed(merged);
    const saved = outcome.saved;
    if (!outcome.saved && outcome.conflict) {
      // Renaming the process id to one the organisation already uses (#171).
      setProcessError(
        `Not saved: process id "${outcome.conflict.bpmnProcessId}" is already used by ` +
          `"${outcome.conflict.existing.name}". Choose another process id in the properties panel.`
      );
    }

    // ─── Shell → subprocess propagation ─────────────────────────────────────
    // When saving a shell, push the shell's CURRENT language and organization down
    // to every linked subprocess. Shell wins unconditionally — a deployed bundle
    // is one logical unit and should be coherent on those two fields, regardless
    // of whether the user touched language/organization this session. RoPA and
    // DSO are NOT propagated (each subprocess has its own RoPA and DSO context).
    //
    // Skip propagation only when both fields are unset on the shell — there's
    // nothing to enforce, and we'd needlessly bump subprocess updatedAt timestamps.
    if (
      merged.processRole === 'shell' &&
      merged.bpmnProcessId &&
      (merged.language || merged.organization)
    ) {
      // Prefer shellId (unambiguous) over bpmnProcessId — two shell records
      // can share a bpmnProcessId (an e2e-fixtures copy keeps a seeded
      // example's production Operaton key), and matching by that string alone
      // would cascade this shell's language/organization onto an unrelated
      // shell's subprocess. Fall back for records saved before shellId existed.
      const linkedSubs = BpmnService.getProcesses().filter(
        (p) =>
          p.processRole === 'subprocess' &&
          (p.shellId ? p.shellId === merged.id : p.calledElement === merged.bpmnProcessId) &&
          !p.readonly &&
          p.id !== merged.id
      );
      const nowIso = new Date().toISOString();
      for (const sub of linkedSubs) {
        // Skip if subprocess is already aligned with the shell on both fields.
        if (sub.language === merged.language && sub.organization === merged.organization) continue;

        let subXml = sub.xml;
        subXml = applyRonlAttr(subXml, 'language', merged.language);
        subXml = applyRonlAttr(subXml, 'organization', merged.organization);
        const subMerged: BpmnProcess = {
          ...sub,
          xml: subXml,
          language: merged.language,
          organization: merged.organization,
          updatedAt: nowIso,
        };
        const subSaved = await BpmnService.saveProcess(subMerged);
        if (!subSaved) {
          console.warn(`[BpmnModeler] Propagating language/organization to ${sub.id} failed`);
        }
      }
    }
    // ────────────────────────────────────────────────────────────────────────

    setProcesses(BpmnService.getProcesses());
    setCurrentXml(mergedXml);
    resetEditState();
    return saved;
  };

  const handleDeleteProcess = (processId: string) => {
    const process = BpmnService.getProcess(processId);
    if (process?.status === 'example') {
      alert('Cannot delete example processes');
      return;
    }
    if (confirm('Delete this process?')) {
      BpmnService.deleteProcess(processId);
      setProcesses(BpmnService.getProcesses());
      if (activeProcessId === processId) {
        setActiveProcessId(null);
        setCurrentXml(DEFAULT_BPMN_XML);
      }
    }
  };

  const handleUpdateProcessName = (processId: string, name: string) => {
    const process = BpmnService.getProcess(processId);
    if (process) {
      const savePromise = Promise.resolve(
        BpmnService.saveProcess({
          ...process,
          name,
          updatedAt: new Date().toISOString(),
        })
      );
      setProcessError(null);
      setProcesses(BpmnService.getProcesses());
      savePromise.then((saved) => {
        if (saved === false) {
          setProcessError(`Could not save the new name "${name}" to the server.`);
        }
      });
    }
  };

  const handleCloseProcess = () => {
    if (!confirmDiscardIfDirty()) return;
    setActiveProcessId(null);
    setCurrentXml(DEFAULT_BPMN_XML);
    setProcessError(null);
    resetEditState();
  };

  const handleRopaRefChange = (ropaRef: string | undefined) => {
    if (!activeProcessId) return;
    setDraft((d) => ({ ...d, ropaRef }));
    setHasFooterChanges(true);
  };

  const handleDsoActiviteitUrnChange = (dsoActiviteitUrn: string | undefined) => {
    if (!activeProcessId) return;
    setDraft((d) => ({ ...d, dsoActiviteitUrn }));
    setHasFooterChanges(true);
  };

  const handleLanguageChange = (language: string | undefined) => {
    if (!activeProcessId) return;
    setDraft((d) => ({ ...d, language: language as BpmnProcess['language'] }));
    setHasFooterChanges(true);
  };

  const handleOrganizationChange = (organization: string | undefined) => {
    if (!activeProcessId) return;
    setDraft((d) => ({ ...d, organization }));
    setHasFooterChanges(true);
  };

  return (
    <div className="flex h-full bg-slate-50 relative">
      {processError && (
        <div className="absolute top-2 left-1/2 -translate-x-1/2 z-50 text-xs px-3 py-1.5 rounded-lg bg-red-50 text-red-700 border border-red-200 shadow">
          ✗ {processError}
        </div>
      )}
      <ProcessList
        processes={processes}
        activeProcessId={activeProcessId}
        activeProcess={activeProcess}
        effectiveLanguage={readEffective('language', 'language')}
        effectiveOrganization={readEffective('organization', 'organization')}
        effectiveRopaRef={readEffective('ropaRef', 'ropaRef')}
        effectiveDsoUrn={readEffective('dsoActiviteitUrn', 'dsoActiviteitUrn')}
        onCreateProcess={handleCreateProcess}
        onImportProcess={handleImportProcess}
        onLoadProcess={handleLoadProcess}
        onDeleteProcess={handleDeleteProcess}
        onUpdateProcessName={handleUpdateProcessName}
        onRopaRefChange={handleRopaRefChange}
        onDsoActiviteitUrnChange={handleDsoActiviteitUrnChange}
        onLanguageChange={handleLanguageChange}
        onOrganizationChange={handleOrganizationChange}
      />
      <div className="flex-1 flex flex-col border-x border-slate-200">
        {activeProcess ? (
          <BpmnCanvas
            xml={currentXml}
            endpoint={endpoint}
            processId={activeProcessId}
            hasFooterChanges={hasFooterChanges}
            onDirtyChange={setHasCanvasChanges}
            onSave={handleSaveProcess}
            onElementSelect={() => {}}
            onClose={handleCloseProcess}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center">
              <div className="w-32 h-32 mx-auto mb-4 rounded-full bg-slate-100 flex items-center justify-center">
                <Workflow size={48} className="text-slate-300" />
              </div>
              <h3 className="text-lg font-medium text-slate-600 mb-2">No process selected</h3>
              <p className="text-sm text-slate-400 mb-4">
                Create a new process or select an existing one
              </p>
              <button
                onClick={handleCreateProcess}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
              >
                Create New Process
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default BpmnModeler;
