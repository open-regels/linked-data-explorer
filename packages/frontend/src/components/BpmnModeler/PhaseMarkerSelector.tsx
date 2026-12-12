/* eslint-disable @typescript-eslint/no-explicit-any */
import React from 'react';

import { PhaseView } from '../../utils/phases/assignPhases';
import { applyPhaseUpdates, isCountedNode } from '../../utils/phases/phaseCommands';
import { AWB_PHASE_SET, phaseCodeLabel, PhaseSet, Scheme } from '../../utils/phases/phaseSet';

interface PhaseMarkerSelectorProps {
  element: any;
  commandStack: any;
  view: PhaseView;
  schemeIntent?: Scheme | 'none';
  /** False for a node in a pool other than the one RBA reads. */
  readByRba?: boolean;
}

/**
 * Which phase a node starts, for RBA's caseworker stepper (#242). Mirrors
 * DocumentTemplateSelector: rendered into the properties panel below the
 * other selectors. "(inherits)" removes the marker, so the node inherits.
 * The panel speaks English (#300); phase labels stay as RBA shows them.
 */
const PhaseMarkerSelector: React.FC<PhaseMarkerSelectorProps> = ({
  element,
  commandStack,
  view,
  schemeIntent,
  readByRba = true,
}) => {
  const scheme = schemeIntent ?? view.scheme;
  const set: PhaseSet | undefined =
    scheme === 'declared' ? view.set : scheme === 'awb' ? AWB_PHASE_SET : undefined;

  const box = (children: React.ReactNode) => (
    <div className="p-3 bg-white border-t border-slate-200">
      <label className="block text-xs font-medium text-slate-700 mb-2">Starts phase</label>
      {children}
    </div>
  );

  if (!readByRba) {
    return box(
      <div className="text-xs text-slate-500">
        RBA reads only the first process of this collaboration; phases in this pool do not count.
      </div>
    );
  }
  if (!isCountedNode(element)) {
    return box(
      <div className="text-xs text-slate-500">
        {element.parent?.type === 'bpmn:SubProcess'
          ? 'This element does not count for phases: RBA counts only elements directly in the process.'
          : 'RBA does not count this kind of element for phases, and a phase does not inherit through it. Choose a specific task type (for example a user task) to make it count.'}
      </div>
    );
  }
  if (!set) {
    return box(<div className="text-xs text-slate-500">Declare phases on the process first</div>);
  }

  const attr = scheme === 'declared' ? 'ronl:phase' : 'ronl:awbPhase';
  const current = (element.businessObject.get(attr) as string | undefined) ?? '';
  const assignment = view.byNode.get(element.id);

  const status = (() => {
    if (current !== '') return null;
    if (!assignment) return 'No phase: before the first phase marker';
    const phase = set.phases.find((p) => p.code === assignment.code);
    // The label as RBA's stepper shows it: "Fase 2", or an Awb name such as "Archiefwet".
    return `Inherits ${phaseCodeLabel(set, assignment.code)} (${phase?.name ?? assignment.code})`;
  })();

  const choose = (code: string) =>
    applyPhaseUpdates(commandStack, [
      {
        element,
        moddleElement: element.businessObject,
        properties: { [attr]: code === '' ? undefined : code },
      },
    ]);

  return box(
    <>
      <select
        value={current}
        onChange={(e) => choose(e.target.value)}
        className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
      >
        <option value="">(inherits)</option>
        {set.phases.map((p) => (
          <option key={p.code} value={p.code}>
            {`${phaseCodeLabel(set, p.code)} · ${p.name}`}
          </option>
        ))}
      </select>
      {status && <div className="mt-2 text-xs text-slate-500">{status}</div>}
    </>
  );
};

export default PhaseMarkerSelector;
