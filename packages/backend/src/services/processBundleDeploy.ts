// packages/backend/src/services/processBundleDeploy.ts
// The process-bundle deploy shared by POST /api/dmns/process/deploy and the
// ACC e2e-fixtures sync, so both deploy exactly alike.

import { operatonService } from './operaton.service';
import { recordDeployedBundle } from './assets.service';
import { config } from '../utils/config';
import logger from '../utils/logger';
import { getErrorMessage, getErrorDetails } from '../utils/errors';

export interface ProcessBundleInput {
  bpmnXml: string;
  deploymentName: string;
  forms: { id: string; schema: Record<string, unknown> }[];
  subProcesses: { filename: string; xml: string }[];
  documents: { id: string; template: Record<string, unknown> }[];
  /** Owning board for the deployed process; auto-derived from candidate groups when omitted. */
  boardOwner?: string;
  /** Tenant tag, mandatory — becomes Operaton's native tenant-id. */
  organization: string;
}

export interface ProcessBundleResult {
  deploymentId: string;
  resourceCount: number;
  bundleRecorded: boolean;
  bundleRecordingError?: string;
}

/**
 * Pulls the `<process id="...">` out of raw BPMN XML, prefix-agnostic (so
 * `<bpmn:process>` and an unprefixed `<process>` both match) — the same
 * extraction BpmnModeler.tsx's own `extractBpmnProcessId` does client-side,
 * kept here as a plain regex rather than a DOM parser dependency. Used only
 * to find/create the storage row for a just-deployed bundle by its natural
 * key; falls back to `deploymentName` (validated non-blank by the caller)
 * when the XML has no `process` element to match.
 */
function extractBpmnProcessId(bpmnXml: string): string | null {
  // Requires an actual whitespace character immediately before `id=` (not
  // just a word boundary) so `<bpmn:process id="REAL" xsi:id="WRONG">`
  // captures "REAL" — a bare `\b` also matches right after the `:` in
  // `xsi:id`, since `:` is a non-word character, so it used to backtrack
  // onto whichever `id=`-suffixed attribute came last in the tag (#156).
  const match = bpmnXml.match(/<(?:[\w-]+:)?process\b[^>]*\sid="([^"]*)"/);
  const id = match?.[1]?.trim();
  return id ? id : null;
}

/**
 * Deploys a BPMN process with its forms, sub-processes and document templates
 * to the configured Operaton, then records the bundle in storage. Callers
 * validate the input first.
 */
export async function deployProcessBundle(input: ProcessBundleInput): Promise<ProcessBundleResult> {
  const { bpmnXml, deploymentName, forms, subProcesses, documents, boardOwner, organization } =
    input;

  const result = await operatonService.deployProcess(
    bpmnXml,
    deploymentName,
    forms,
    subProcesses,
    documents,
    boardOwner,
    organization
  );

  // The Operaton deploy above already happened and can't be undone, so a
  // problem recording it in Postgres must never fail the caller — it is
  // reported alongside the (still successful) deploy instead. See #155.
  let bundleRecorded = false;
  let bundleRecordingError: string | undefined;
  try {
    const bpmnProcessId = extractBpmnProcessId(bpmnXml) ?? deploymentName;
    const recordResult = await recordDeployedBundle({
      bpmnProcessId,
      bpmnXml,
      organization,
      deploymentId: result.deploymentId,
      operatonUrl: config.operaton.baseUrl,
      formIds: forms.map((f) => f.id),
      documentIds: documents.map((d) => d.id),
      boardOwner,
    });
    bundleRecorded = recordResult.recorded;
    if (!recordResult.recorded) {
      switch (recordResult.reason) {
        case 'db-not-configured':
          bundleRecordingError =
            'Bundle storage is not configured (no database connection), so the process was not recorded.';
          break;
        case 'existing-row-not-stamped':
          bundleRecordingError =
            `A stored process for id "${bpmnProcessId}" was found, but marking it deployed ` +
            `matched no row.`;
          break;
        case 'new-row-not-stamped':
        default:
          // Creation itself succeeded here — only the immediately
          // following stamp-by-id matched no row (#156 fix round 1: the
          // old wording, "...and creating one failed", named the wrong
          // step).
          bundleRecordingError = `A stored process was created for process id "${bpmnProcessId}", but marking it deployed matched no row.`;
          break;
      }
    }
  } catch (error: unknown) {
    bundleRecorded = false;
    bundleRecordingError = getErrorMessage(error);
    logger.error('Bundle storage after deploy failed', getErrorDetails(error));
  }

  return {
    deploymentId: result.deploymentId,
    resourceCount: result.resourceCount,
    bundleRecorded,
    ...(bundleRecordingError !== undefined ? { bundleRecordingError } : {}),
  };
}
