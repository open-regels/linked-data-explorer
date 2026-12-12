// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
vi.mock('../../services/auth', () => ({
  getAuthState: () => authMock.state,
  subscribe: () => () => undefined,
  authHeaders: async (): Promise<Record<string, string>> =>
    authMock.state.signedIn ? { Authorization: 'Bearer test-token' } : {},
  initAuth: async () => undefined,
  signIn: vi.fn(),
  signOut: vi.fn(),
}));

const { modelerInstances, MockBpmnModeler } = vi.hoisted(() => {
  class MockCanvas {
    private zoomLevel = 1;
    rootElement: unknown = {
      id: 'MyProcess',
      type: 'bpmn:Process',
      businessObject: { get: () => undefined },
    };
    getRootElement() {
      return this.rootElement;
    }
    zoom(val?: number | string) {
      if (val === undefined) return this.zoomLevel;
      if (val === 'fit-viewport') {
        this.zoomLevel = 1;
        return this.zoomLevel;
      }
      this.zoomLevel = val as number;
      return this.zoomLevel;
    }
  }

  class MockEventBus {
    listeners: Record<string, ((payload?: unknown) => void)[]> = {};
    on(event: string, cb: (payload?: unknown) => void) {
      (this.listeners[event] ??= []).push(cb);
    }
    off(event: string, cb: (payload?: unknown) => void) {
      this.listeners[event] = (this.listeners[event] ?? []).filter((l) => l !== cb);
    }
    emit(event: string, payload?: unknown) {
      (this.listeners[event] ?? []).forEach((cb) => cb(payload));
    }
  }

  class MockOverlays {
    add = () => {};
    remove = () => {};
  }

  class MockElementRegistry {
    elements: unknown[] = [];
    forEach(cb: (el: unknown) => void) {
      this.elements.forEach(cb);
    }
    filter(fn: (el: unknown) => boolean) {
      return this.elements.filter(fn);
    }
  }

  class MockPropertiesPanel {
    attachTo(container: HTMLElement) {
      const scroll = document.createElement('div');
      scroll.className = 'bio-properties-panel-scroll-container';
      container.appendChild(scroll);
    }
    detach() {}
  }

  class MockBpmnModeler {
    canvas = new MockCanvas();
    eventBus = new MockEventBus();
    overlays = new MockOverlays();
    elementRegistry = new MockElementRegistry();
    propertiesPanel = new MockPropertiesPanel();
    modeling = { updateProperties: () => {}, updateModdleProperties: () => {} };
    commandStack = { registerHandler: () => {}, execute: () => {} };
    xml = '';

    constructor(_opts: unknown) {
      modelerInstances.push(this);
    }

    get(service: string) {
      switch (service) {
        case 'canvas':
          return this.canvas;
        case 'eventBus':
          return this.eventBus;
        case 'overlays':
          return this.overlays;
        case 'elementRegistry':
          return this.elementRegistry;
        case 'propertiesPanel':
          return this.propertiesPanel;
        case 'modeling':
          return this.modeling;
        case 'commandStack':
          return this.commandStack;
        default:
          return {};
      }
    }

    importXML(xml: string) {
      // Sentinel for the failure path: bpmn-js rejects on unparseable XML.
      if (xml.includes('__IMPORT_FAIL__')) return Promise.reject(new Error('parse error'));
      this.xml = xml;
      return Promise.resolve({ warnings: [] });
    }

    saveXML(_opts?: unknown) {
      return Promise.resolve({ xml: this.xml });
    }

    destroy() {}
  }

  const modelerInstances: InstanceType<typeof MockBpmnModeler>[] = [];
  return { modelerInstances, MockBpmnModeler };
});

vi.mock('./BpmnModeler.css', () => ({}));
vi.mock('./bpmn-js.css', () => ({}));
vi.mock('@bpmn-io/properties-panel/dist/assets/properties-panel.css', () => ({}));
vi.mock('bpmn-js-properties-panel', () => ({
  BpmnPropertiesPanelModule: {},
  BpmnPropertiesProviderModule: {},
  CamundaPlatformPropertiesProviderModule: {},
}));
vi.mock('camunda-bpmn-moddle/resources/camunda.json', () => ({ default: {} }));

vi.mock('bpmn-js/lib/Modeler', () => ({ default: MockBpmnModeler }));

vi.mock('./DmnTemplateSelector', () => ({
  default: (props: { selectedDecisionRef?: string }) => (
    <div>DMN selector: {props.selectedDecisionRef ?? 'none'}</div>
  ),
}));
vi.mock('./FormTemplateSelector', () => ({
  default: (props: { selectedFormRef?: string }) => (
    <div>Form selector: {props.selectedFormRef ?? 'none'}</div>
  ),
}));
vi.mock('./DocumentTemplateSelector', () => ({
  default: (props: { selectedDocumentRef?: string }) => (
    <div>Document selector: {props.selectedDocumentRef ?? 'none'}</div>
  ),
}));

const getProcesses = vi.fn();
vi.mock('@/src/services/bpmnService', () => ({
  BpmnService: { getProcesses: (...args: unknown[]) => getProcesses(...args) },
}));

const getForms = vi.fn();
vi.mock('../../services/formService', () => ({
  FormService: { getForms: (...args: unknown[]) => getForms(...args) },
}));

const getTemplates = vi.fn();
vi.mock('../../services/documentService', () => ({
  DocumentService: { getTemplates: (...args: unknown[]) => getTemplates(...args) },
}));

// Mocked directly (#165) rather than left to hit `global.fetch`, which
// several deploy tests below reassign per-test for the deploy POST itself —
// sharing it with getDeployTarget's own fetch would make one call's mock
// leak into the other, and its module-level cache would then pin whichever
// resolved first for the rest of this file's tests.
const getDeployTarget = vi.fn();
vi.mock('../../services/deployTargetService', () => ({
  getDeployTarget: (...args: unknown[]) => getDeployTarget(...args),
}));

import BpmnCanvas from './BpmnCanvas';

const SIMPLE_XML =
  '<bpmn:definitions xmlns:bpmn="x"><bpmn:process id="MyProcess"><bpmn:startEvent id="s1"/></bpmn:process></bpmn:definitions>';

afterEach(() => {
  modelerInstances.length = 0;
  getProcesses.mockReset();
  getForms.mockReset();
  getTemplates.mockReset();
  getDeployTarget.mockReset();
  vi.restoreAllMocks();
});

async function renderCanvas(
  options: {
    xml?: string;
    forms?: unknown[];
    templates?: unknown[];
    processes?: unknown[];
    deployTarget?: string | null;
    onSave?: (xml: string) => void | boolean | Promise<void | boolean>;
    onClose?: () => void;
    onElementSelect?: (element: unknown) => void;
    onDirtyChange?: (dirty: boolean) => void;
  } = {}
) {
  const xml = options.xml ?? SIMPLE_XML;
  getProcesses.mockReturnValue(options.processes ?? []);
  getForms.mockReturnValue(options.forms ?? []);
  getTemplates.mockReturnValue(options.templates ?? []);
  getDeployTarget.mockResolvedValue(options.deployTarget ?? null);
  const onSave = options.onSave ?? vi.fn();
  const onClose = options.onClose ?? vi.fn();
  const onElementSelect = options.onElementSelect ?? vi.fn();
  const onDirtyChange = options.onDirtyChange ?? vi.fn();
  render(
    <BpmnCanvas
      xml={xml}
      endpoint="https://example.com/sparql"
      onSave={onSave}
      onClose={onClose}
      onElementSelect={onElementSelect}
      onDirtyChange={onDirtyChange}
    />
  );
  await vi.waitFor(() => expect(modelerInstances.length).toBe(1), { timeout: 1000 });
  const modeler = modelerInstances[0];
  await vi.waitFor(() => expect(modeler.xml).toBe(xml), { timeout: 1000 });
  return { modeler, onSave, onClose, onElementSelect, onDirtyChange };
}

describe('BpmnCanvas — lifecycle', () => {
  test('imports the XML into a new bpmn-js modeler on mount', async () => {
    await renderCanvas();
    expect(modelerInstances).toHaveLength(1);
  });

  test('Save is disabled until the eventBus reports a commandStack change', async () => {
    const { modeler } = await renderCanvas();
    expect(screen.getByRole('button', { name: /Save/ })).toBeDisabled();

    act(() => modeler.eventBus.emit('commandStack.changed'));
    expect(await screen.findByRole('button', { name: /Save/ })).not.toBeDisabled();
  });

  test('clicking Save calls onSave with the saved XML and resets the dirty flag', async () => {
    const { modeler, onSave, onDirtyChange } = await renderCanvas();
    act(() => modeler.eventBus.emit('commandStack.changed'));
    await userEvent.click(await screen.findByRole('button', { name: /Save/ }));

    expect(onSave).toHaveBeenCalledWith(SIMPLE_XML);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole('button', { name: /Save/ })).toBeDisabled();
  });

  // The defect this covers (#155): BpmnService.saveProcess's background POST
  // used to be unawaited and its failure swallowed, so a caller (and the
  // user) had no way to learn the save didn't reach storage.
  test('a save that fails to persist is shown to the user', async () => {
    const onSave = vi.fn().mockResolvedValue(false);
    const { modeler } = await renderCanvas({ onSave });
    act(() => modeler.eventBus.emit('commandStack.changed'));
    await userEvent.click(await screen.findByRole('button', { name: /Save/ }));

    expect(onSave).toHaveBeenCalledWith(SIMPLE_XML);
    expect((await screen.findAllByText(/could not be stored/)).length).toBeGreaterThan(0);
  });

  // #156: saveResult used to survive switching to another process entirely,
  // so a stale failure banner could sit over an unrelated diagram.
  test('clears a save-failure banner when processId changes, without needing the xml to change', async () => {
    const onSave = vi.fn().mockResolvedValue(false);
    const { rerender } = render(
      <BpmnCanvas
        xml={SIMPLE_XML}
        endpoint="e"
        processId="p1"
        onSave={onSave}
        onClose={vi.fn()}
        onElementSelect={vi.fn()}
      />
    );
    await vi.waitFor(() => expect(modelerInstances.length).toBe(1));
    const modeler = modelerInstances[0];
    await vi.waitFor(() => expect(modeler.xml).toBe(SIMPLE_XML));

    act(() => modeler.eventBus.emit('commandStack.changed'));
    await userEvent.click(await screen.findByRole('button', { name: /Save/ }));
    expect((await screen.findAllByText(/could not be stored/)).length).toBeGreaterThan(0);

    rerender(
      <BpmnCanvas
        xml={SIMPLE_XML}
        endpoint="e"
        processId="p2"
        onSave={onSave}
        onClose={vi.fn()}
        onElementSelect={vi.fn()}
      />
    );

    await vi.waitFor(() => expect(screen.queryByText(/could not be stored/)).toBeNull());
  });

  test('Export builds a .bpmn blob download', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:mock');
    const revokeObjectURL = vi.fn();
    global.URL.createObjectURL = createObjectURL;
    global.URL.revokeObjectURL = revokeObjectURL;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await renderCanvas();
    await userEvent.click(screen.getByText('Export'));

    expect(createObjectURL).toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock');
  });

  test('Close calls onClose', async () => {
    const { onClose } = await renderCanvas();
    await userEvent.click(screen.getByText('Close'));
    expect(onClose).toHaveBeenCalled();
  });

  test('zoom controls call canvas.zoom', async () => {
    const { modeler } = await renderCanvas();
    await userEvent.click(screen.getByTitle('Zoom In'));
    expect(modeler.canvas.zoom()).toBeCloseTo(1.1);

    await userEvent.click(screen.getByTitle('Zoom Out'));
    expect(modeler.canvas.zoom()).toBeCloseTo(1.0);

    await userEvent.click(screen.getByTitle('Fit to Viewport'));
    expect(modeler.canvas.zoom()).toBe(1);
  });

  test('destroys the modeler and detaches the properties panel on unmount', async () => {
    const { modeler } = await renderCanvas();
    const destroySpy = vi.spyOn(modeler, 'destroy');
    const detachSpy = vi.spyOn(modeler.propertiesPanel, 'detach');

    // renderCanvas doesn't expose unmount, so re-render fresh for this assertion.
    modelerInstances.length = 0;
    const { unmount } = render(
      <BpmnCanvas
        xml={SIMPLE_XML}
        endpoint="e"
        onSave={vi.fn()}
        onClose={vi.fn()}
        onElementSelect={vi.fn()}
      />
    );
    await vi.waitFor(() => expect(modelerInstances.length).toBe(1));
    const freshDestroy = vi.spyOn(modelerInstances[0], 'destroy');
    const freshDetach = vi.spyOn(modelerInstances[0].propertiesPanel, 'detach');
    unmount();
    expect(freshDestroy).toHaveBeenCalled();
    expect(freshDetach).toHaveBeenCalled();
    // keep references so lint doesn't flag them as unused
    expect(typeof destroySpy).toBe('function');
    expect(typeof detachSpy).toBe('function');
  });
});

describe('BpmnCanvas — properties panel element selectors', () => {
  test('selecting a BusinessRuleTask injects the DMN selector and calls onElementSelect', async () => {
    const { modeler, onElementSelect } = await renderCanvas();
    const element = {
      id: 'task1',
      type: 'bpmn:BusinessRuleTask',
      businessObject: {
        get: (key: string) => (key === 'camunda:decisionRef' ? 'age-check' : undefined),
      },
    };

    act(() => modeler.eventBus.emit('selection.changed', { newSelection: [element] }));

    expect(onElementSelect).toHaveBeenCalledWith(element);
    expect(await screen.findByText('DMN selector: age-check')).toBeTruthy();
  });

  test('selecting a UserTask injects both the Form and Document selectors', async () => {
    const { modeler } = await renderCanvas();
    const element = {
      id: 'task2',
      type: 'bpmn:UserTask',
      businessObject: {
        get: (key: string) =>
          key === 'camunda:formRef' ? 'form-1' : key === 'ronl:documentRef' ? 'doc-1' : undefined,
      },
    };

    act(() => modeler.eventBus.emit('selection.changed', { newSelection: [element] }));

    expect(await screen.findByText('Form selector: form-1')).toBeTruthy();
    expect(screen.getByText('Document selector: doc-1')).toBeTruthy();
  });

  test('selecting a StartEvent injects only the Form selector, not the Document selector', async () => {
    const { modeler } = await renderCanvas();
    const element = {
      id: 's1',
      type: 'bpmn:StartEvent',
      businessObject: { get: (key: string) => (key === 'camunda:formRef' ? 'form-2' : undefined) },
    };

    act(() => modeler.eventBus.emit('selection.changed', { newSelection: [element] }));

    expect(await screen.findByText('Form selector: form-2')).toBeTruthy();
    expect(screen.queryByText(/Document selector/)).toBeNull();
  });

  test('selecting an unsupported element type clears any injected selector', async () => {
    const { modeler } = await renderCanvas();
    const businessRuleTask = {
      id: 'task1',
      type: 'bpmn:BusinessRuleTask',
      businessObject: { get: () => 'age-check' },
    };
    act(() => modeler.eventBus.emit('selection.changed', { newSelection: [businessRuleTask] }));
    await screen.findByText('DMN selector: age-check');

    act(() =>
      modeler.eventBus.emit('selection.changed', {
        newSelection: [{ id: 'gw1', type: 'bpmn:ExclusiveGateway' }],
      })
    );

    expect(screen.queryByText(/DMN selector/)).toBeNull();
  });
});

describe('BpmnCanvas — deploy modal', () => {
  test('opening the modal lists the process key and matched form/document resources', async () => {
    // The process key comes from the `<bpmn:process>` element's own id.
    //
    // This used to assert the literal string "process", the component's
    // fallback, for two compounding reasons. BpmnCanvas looked the element up
    // with a CSS type selector, which matches only the null namespace and so
    // never found a prefixed `<bpmn:process>` — a real defect against real
    // bpmn-js output, now fixed by `findProcessElement`. And the fixture below
    // declared none of the prefixes it used, so `DOMParser` rejected it and
    // returned a `<parsererror>` document in which nothing was findable at all.
    // The namespace declarations are now present, as bpmn-js always emits them.
    const xml =
      '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:camunda="http://camunda.org/schema/1.0/bpmn" xmlns:ronl="https://regels.overheid.nl/schema"><bpmn:process id="MyProcess"><bpmn:userTask camunda:formRef="form-1" ronl:documentRef="doc-1" /></bpmn:process></bpmn:definitions>';
    await renderCanvas({
      xml,
      forms: [{ id: 'f1', schema: { id: 'form-1' } }],
      templates: [{ id: 'doc-1', name: 'Beschikking' }],
    });

    await userEvent.click(screen.getByText('Deploy'));

    await screen.findByText('Deploy to Operaton');
    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('MyProcess.bpmn');
      expect(document.body.textContent).toContain('form-1.form');
      expect(document.body.textContent).toContain('doc-1.document');
    });
  });

  // #142: the backend always deploys to its own configured Operaton and
  // ignores operatonUsername/operatonPassword, and refuses any operatonUrl
  // other than that one — so the modal no longer lets the user set any of
  // them, and shows a read-only line instead.
  test('renders no Operaton URL, username or password inputs', async () => {
    await renderCanvas();
    await userEvent.click(screen.getByText('Deploy'));

    await screen.findByText('Deploy to Operaton');
    expect(screen.queryByText('Operaton REST endpoint')).toBeNull();
    expect(screen.queryByPlaceholderText('https://operaton.open-regels.nl/engine-rest')).toBeNull();
    expect(screen.queryByPlaceholderText('demo')).toBeNull();
    expect(screen.queryByPlaceholderText('••••••••')).toBeNull();
    expect(screen.queryByText(/^Username/)).toBeNull();
    expect(screen.queryByText(/^Password/)).toBeNull();
    expect(document.body.textContent).toContain("Deploys to the backend's configured Operaton.");
  });

  // #165: the modal names the Operaton the backend actually deploys to,
  // fetched from the backend, rather than a frontend build setting.
  test('shows the Operaton fetched from the backend once it resolves', async () => {
    await renderCanvas({ deployTarget: 'https://operaton.example.org/engine-rest' });
    await userEvent.click(screen.getByText('Deploy'));

    await screen.findByText('Deploy to Operaton');
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        'Deploys to https://operaton.example.org/engine-rest.'
      )
    );
  });

  test('warns when no ronl:ropaRef is present in the process XML', async () => {
    await renderCanvas();
    await userEvent.click(screen.getByText('Deploy'));

    await screen.findByText('Deploy to Operaton');
    await vi.waitFor(() => expect(document.body.textContent).toMatch(/ronl:ropaRef/));
  });

  test('auto-detects the board owner from candidateGroups, and blocks deploy without one', async () => {
    const xmlNoGroup = SIMPLE_XML;
    await renderCanvas({ xml: xmlNoGroup });
    await userEvent.click(screen.getByText('Deploy'));

    expect(await screen.findByText('no board auto-detected')).toBeTruthy();
    expect(screen.getByText(/A board owner is required/)).toBeTruthy();
    const modalDeployButton = screen.getAllByRole('button', { name: /Deploy/ })[1];
    expect(modalDeployButton).toBeDisabled();
  });

  test('blocks deploy when the BPMN has no ronl:organization attribute', async () => {
    await renderCanvas({ xml: SIMPLE_XML });
    await userEvent.click(screen.getByText('Deploy'));

    expect(await screen.findByText('not set')).toBeTruthy();
    expect(screen.getByText(/An organization is required/)).toBeTruthy();
    const modalDeployButton = screen.getAllByRole('button', { name: /Deploy/ })[1];
    expect(modalDeployButton).toBeDisabled();
  });

  test('reads organization from the BPMN and sends it in the deploy request', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      json: async () => ({ success: true, data: { deploymentId: 'dep-123' } }),
    });
    const xmlWithOrg = SIMPLE_XML.replace(
      '<bpmn:process',
      '<bpmn:process ronl:organization="flevoland"'
    );
    await renderCanvas({ xml: xmlWithOrg });
    await userEvent.click(screen.getByText('Deploy'));

    await screen.findByText('flevoland');
    await userEvent.click(screen.getByRole('button', { name: 'Infra-board' }));
    const modalDeployButton = screen.getAllByRole('button', { name: /Deploy/ })[1];
    expect(modalDeployButton).not.toBeDisabled();

    await userEvent.click(modalDeployButton);

    await vi.waitFor(() =>
      expect(screen.getAllByText(/Deployment ID: dep-123/).length).toBeGreaterThan(0)
    );
    const [, options] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const body = JSON.parse(options.body as string);
    expect(body.organization).toBe('flevoland');
  });

  test('picking a board option enables Deploy and posts to the deploy endpoint on success', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      json: async () => ({ success: true, data: { deploymentId: 'dep-123' } }),
    });
    // organization is mandatory too — give this XML one so the scenario under
    // test (board picking) isn't masked by the unrelated organization block.
    await renderCanvas({
      xml: SIMPLE_XML.replace('<bpmn:process', '<bpmn:process ronl:organization="flevoland"'),
    });
    await userEvent.click(screen.getByText('Deploy'));
    await screen.findByText('no board auto-detected');

    await userEvent.click(screen.getByRole('button', { name: 'Infra-board' }));
    const modalDeployButton = screen.getAllByRole('button', { name: /Deploy/ })[1];
    expect(modalDeployButton).not.toBeDisabled();

    await userEvent.click(modalDeployButton);

    await vi.waitFor(() =>
      expect(screen.getAllByText(/Deployment ID: dep-123/).length).toBeGreaterThan(0)
    );
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/dmns/process/deploy'),
      expect.objectContaining({ method: 'POST' })
    );
  });

  test('a failed deploy shows the server error message', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      json: async () => ({
        type: 'about:blank',
        status: 502,
        title: 'Process deploy failed',
        detail: 'Operaton unreachable',
      }),
    });
    // organization is mandatory too — give this XML one so the scenario under
    // test (server-side failure) isn't masked by the unrelated organization block.
    await renderCanvas({
      xml: SIMPLE_XML.replace('<bpmn:process', '<bpmn:process ronl:organization="flevoland"'),
    });
    await userEvent.click(screen.getByText('Deploy'));
    await screen.findByText('no board auto-detected');
    await userEvent.click(screen.getByRole('button', { name: 'Infra-board' }));
    await userEvent.click(screen.getAllByRole('button', { name: /Deploy/ })[1]);

    await vi.waitFor(() => expect(document.body.textContent).toContain('Operaton unreachable'));
  });

  // The dialog opens over a live bpmn-js canvas, which brings its own three-digit
  // stacking: .djs-context-pad 100, .djs-popup 200, .djs-hover-tooltip 1000, and
  // the properties panel's fixed tooltip and FEEL popup at 1001. At Tailwind's
  // z-50 the selected task's context pad rendered ON TOP of the modal and stayed
  // clickable through the backdrop.
  //
  // jsdom computes no stacking order, so this asserts the one thing it can see:
  // the number on the overlay, against the highest layer bpmn-js ships. It is a
  // guard against the class being normalised back to z-50 for consistency with
  // the app's other dialogs — none of which sit over a canvas.
  test('the overlay outranks every z-index bpmn-js ships', async () => {
    const HIGHEST_VENDOR_LAYER = 1001;

    await renderCanvas();
    await userEvent.click(screen.getByText('Deploy'));

    const overlay = (await screen.findByTestId('deploy-modal')).parentElement!;
    expect(overlay.className).toContain('fixed inset-0');

    const z = overlay.className.match(/\bz-\[(\d+)\]/)?.[1];
    expect(z, `overlay has no arbitrary z-index class: ${overlay.className}`).toBeDefined();
    expect(Number(z)).toBeGreaterThan(HIGHEST_VENDOR_LAYER);
  });

  test('Cancel closes the deploy modal', async () => {
    await renderCanvas();
    await userEvent.click(screen.getByText('Deploy'));
    await screen.findByText('Deploy to Operaton');

    await userEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByText('Deploy to Operaton')).toBeNull();
  });
});

describe('BpmnCanvas — deploy modal, unmatched resources', () => {
  // A bundle whose board and organization are both already satisfied, so the
  // ONLY thing left that can disable Deploy is the unmatched-resource guard.
  // Without that isolation these tests would pass on the pre-existing
  // organization guard and prove nothing.
  const NS =
    'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
    'xmlns:camunda="http://camunda.org/schema/1.0/bpmn" ' +
    'xmlns:ronl="https://regels.overheid.nl/schema"';

  const bundle = (taskAttrs: string) =>
    `<bpmn:definitions ${NS}><bpmn:process id="MyProcess" ronl:organization="flevoland">` +
    `<bpmn:userTask id="t1" camunda:candidateGroups="rip-projectleider" ${taskAttrs} />` +
    `</bpmn:process></bpmn:definitions>`;

  async function openModalWithBoard(
    xml: string,
    opts: { forms?: unknown[]; templates?: unknown[] }
  ) {
    await renderCanvas({ xml, forms: opts.forms ?? [], templates: opts.templates ?? [] });
    await userEvent.click(screen.getByText('Deploy'));
    await screen.findByText('Deploy to Operaton');
    await userEvent.click(screen.getByRole('button', { name: 'Infra-board' }));
  }

  test('blocks deploy when a referenced document template is missing from storage', async () => {
    await openModalWithBoard(bundle('ronl:documentRef="doc-missing"'), { templates: [] });

    expect(document.body.textContent).toContain('doc-missing.document');
    expect(screen.getAllByRole('button', { name: /Deploy/ })[1]).toBeDisabled();
  });

  test('blocks deploy when a referenced form is missing from storage', async () => {
    await openModalWithBoard(bundle('camunda:formRef="form-missing"'), { forms: [] });

    expect(document.body.textContent).toContain('form-missing.form');
    expect(screen.getAllByRole('button', { name: /Deploy/ })[1]).toBeDisabled();
  });

  test('allows deploy once every referenced resource is present in storage', async () => {
    await openModalWithBoard(bundle('camunda:formRef="form-1" ronl:documentRef="doc-1"'), {
      forms: [{ id: 'f1', schema: { id: 'form-1' } }],
      templates: [{ id: 'doc-1', name: 'Beschikking' }],
    });

    expect(screen.getAllByRole('button', { name: /Deploy/ })[1]).not.toBeDisabled();
  });

  test('bundles the template a task references through ronl:signatureRef', async () => {
    // rip-pdp survived this gap in production only because it happened to carry
    // ronl:documentRef as well; a signature-only task shipped without its
    // template and failed at runtime with SIGNATURE_TEMPLATE_NOT_FOUND.
    await openModalWithBoard(bundle('ronl:signatureRef="doc-1"'), {
      templates: [{ id: 'doc-1', name: 'Projectplan' }],
    });

    expect(document.body.textContent).toContain('doc-1.document');
  });

  test('reports the resource count once, including documents', async () => {
    await openModalWithBoard(bundle('camunda:formRef="form-1" ronl:documentRef="doc-1"'), {
      forms: [{ id: 'f1', schema: { id: 'form-1' } }],
      templates: [{ id: 'doc-1', name: 'Beschikking' }],
    });

    // 1 bpmn + 1 form + 1 document. The footer used to print the count twice,
    // the first omitting documents entirely: "2 resource(s) · 3 resource(s)".
    expect(document.body.textContent).toContain('3 resource(s) · process key:');
    expect(document.body.textContent).not.toMatch(/resource\(s\)\s*·\s*\d+\s*resource\(s\)/);
  });
});

describe('BpmnCanvas — overlay badges', () => {
  /** A minimal element-registry entry, shaped like a bpmn-js element. */
  function element(type: string, attrs: Record<string, string> = {}, id = 'e1') {
    return {
      id,
      type,
      width: 100,
      businessObject: { get: (key: string) => attrs[key] },
    };
  }

  async function overlaysAfterChange(elements: unknown[]) {
    const { modeler } = await renderCanvas();
    const added: { id: string; type: string; opts: { html: string } }[] = [];
    modeler.overlays.add = ((id: string, type: string, opts: { html: string }) => {
      added.push({ id, type, opts });
    }) as never;
    modeler.elementRegistry.elements = elements;

    act(() => modeler.eventBus.emit('commandStack.changed'));

    return added;
  }

  test('badges a BusinessRuleTask that references a DMN', async () => {
    const added = await overlaysAfterChange([
      element('bpmn:BusinessRuleTask', { 'camunda:decisionRef': 'AgeCheck' }),
    ]);

    expect(added).toHaveLength(1);
    expect(added[0].type).toBe('dmn-linked');
    expect(added[0].opts.html).toContain('AgeCheck');
  });

  test('leaves an unlinked BusinessRuleTask unbadged', async () => {
    expect(await overlaysAfterChange([element('bpmn:BusinessRuleTask')])).toHaveLength(0);
  });

  test('badges a UserTask with both its form and its document', async () => {
    const added = await overlaysAfterChange([
      element('bpmn:UserTask', {
        'camunda:formRef': 'aanvraag-form',
        'ronl:documentRef': 'beschikking',
      }),
    ]);

    expect(added.map((a) => a.type)).toEqual(['form-linked', 'document-linked']);
    expect(added[0].opts.html).toContain('aanvraag-form');
    expect(added[1].opts.html).toContain('beschikking');
  });

  test('badges a UserTask that has a form but no document', async () => {
    const added = await overlaysAfterChange([
      element('bpmn:UserTask', { 'camunda:formRef': 'aanvraag-form' }),
    ]);
    expect(added.map((a) => a.type)).toEqual(['form-linked']);
  });

  test('leaves an unlinked UserTask unbadged', async () => {
    expect(await overlaysAfterChange([element('bpmn:UserTask')])).toHaveLength(0);
  });

  test('badges a StartEvent that carries a form, below the shape', async () => {
    const added = await overlaysAfterChange([
      element('bpmn:StartEvent', { 'camunda:formRef': 'start-form' }),
    ]);

    expect(added).toHaveLength(1);
    expect(added[0].opts.html).toContain('form-linked-badge--start');
  });

  test('leaves an unlinked StartEvent unbadged', async () => {
    expect(await overlaysAfterChange([element('bpmn:StartEvent')])).toHaveLength(0);
  });

  test('ignores element types that carry no badge', async () => {
    expect(await overlaysAfterChange([element('bpmn:SequenceFlow')])).toHaveLength(0);
  });
});

describe('BpmnCanvas — canvas interaction', () => {
  test('the wheel zooms in when scrolling up and out when scrolling down', async () => {
    const { modeler } = await renderCanvas();
    const container = document.querySelector('.flex-1.relative') ?? document.body;
    const surface = container.querySelector('div') ?? (container as HTMLElement);

    const before = modeler.canvas.zoom();
    surface.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
    const zoomedIn = modeler.canvas.zoom();

    surface.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true }));
    const zoomedOut = modeler.canvas.zoom();

    expect(zoomedIn).toBeGreaterThanOrEqual(before);
    expect(zoomedOut).toBeLessThanOrEqual(zoomedIn);
  });

  test('logs and keeps rendering when the XML cannot be imported', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    getProcesses.mockReturnValue([]);
    getForms.mockReturnValue([]);
    getTemplates.mockReturnValue([]);
    render(
      <BpmnCanvas
        xml="<definitions __IMPORT_FAIL__ />"
        endpoint="e"
        onSave={vi.fn()}
        onClose={vi.fn()}
        onElementSelect={vi.fn()}
      />
    );

    await vi.waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith('Failed to import BPMN:', expect.any(Error))
    );
  });

  test('a selection of an element type with no custom panel injects nothing', async () => {
    const { modeler } = await renderCanvas();

    act(() =>
      modeler.eventBus.emit('selection.changed', {
        newSelection: [
          { id: 'g1', type: 'bpmn:Gateway', businessObject: { get: () => undefined } },
        ],
      })
    );

    expect(screen.queryByText(/selector:/)).toBeNull();
  });

  test('injects nothing when the properties panel scroll container is absent', async () => {
    const { modeler } = await renderCanvas();
    document.querySelector('.bio-properties-panel-scroll-container')?.remove();

    act(() =>
      modeler.eventBus.emit('selection.changed', {
        newSelection: [
          {
            id: 't1',
            type: 'bpmn:UserTask',
            businessObject: { get: () => undefined },
          },
        ],
      })
    );

    expect(screen.queryByText(/Form selector/)).toBeNull();
  });
});

describe('BpmnCanvas — deploy bundle assembly', () => {
  const NS =
    'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
    'xmlns:camunda="http://camunda.org/schema/1.0/bpmn" ' +
    'xmlns:ronl="https://regels.overheid.nl/schema"';

  function shell(extraProcessAttrs: string, body: string) {
    return (
      `<bpmn:definitions ${NS}><bpmn:process id="MyProcess" ronl:organization="flevoland" ` +
      `${extraProcessAttrs}><bpmn:userTask id="t1" camunda:candidateGroups="rip-projectleider"/>` +
      `${body}</bpmn:process></bpmn:definitions>`
    );
  }

  function subprocess(id: string, attrs = '') {
    return `<bpmn:definitions ${NS}><bpmn:process id="${id}" ${attrs}/></bpmn:definitions>`;
  }

  async function openModal(options: Parameters<typeof renderCanvas>[0]) {
    const rendered = await renderCanvas(options);
    await userEvent.click(screen.getByText('Deploy'));
    await screen.findByText('Deploy to Operaton');
    return rendered;
  }

  test('pulls a called subprocess into the bundle', async () => {
    await openModal({
      xml: shell('', '<bpmn:callActivity id="c1" calledElement="SubProc"/>'),
      processes: [{ id: 'p2', xml: subprocess('SubProc') }],
    });

    expect(document.body.textContent).toContain('SubProc.bpmn');
    expect(document.body.textContent).toContain('2 resource(s)');
  });

  test('omits a called subprocess that is not in local storage', async () => {
    await openModal({
      xml: shell('', '<bpmn:callActivity id="c1" calledElement="Missing"/>'),
      processes: [{ id: 'p2', xml: subprocess('Other') }],
    });

    expect(document.body.textContent).not.toContain('Missing.bpmn');
    expect(document.body.textContent).toContain('1 resource(s)');
  });

  test('accepts a single-language bundle without warning', async () => {
    await openModal({
      xml: shell('ronl:language="nl"', '<bpmn:callActivity id="c1" calledElement="SubProc"/>'),
      processes: [{ id: 'p2', xml: subprocess('SubProc', 'ronl:language="nl"') }],
    });

    expect(document.body.textContent).not.toContain('Bundle mixes languages');
  });

  test('warns when the shell and its subprocess disagree on language', async () => {
    await openModal({
      xml: shell('ronl:language="nl"', '<bpmn:callActivity id="c1" calledElement="SubProc"/>'),
      processes: [{ id: 'p2', xml: subprocess('SubProc', 'ronl:language="en"') }],
    });

    expect(document.body.textContent).toContain('Bundle mixes languages');
    expect(document.body.textContent).toContain('en, nl');
  });

  test('warns when a bundled form is tagged in another language than the process', async () => {
    await openModal({
      xml:
        `<bpmn:definitions ${NS}><bpmn:process id="MyProcess" ronl:organization="flevoland" ` +
        `ronl:language="nl"><bpmn:userTask id="t1" camunda:formRef="form-1"/>` +
        `</bpmn:process></bpmn:definitions>`,
      forms: [{ id: 'f1', schema: { id: 'form-1' }, language: 'de' }],
    });

    expect(document.body.textContent).toContain('Bundle mixes languages');
    expect(document.body.textContent).toContain('de, nl');
  });

  test('warns when a bundled document is tagged in another language than the process', async () => {
    await openModal({
      xml:
        `<bpmn:definitions ${NS}><bpmn:process id="MyProcess" ronl:organization="flevoland" ` +
        `ronl:language="nl"><bpmn:userTask id="t1" ronl:documentRef="doc-1"/>` +
        `</bpmn:process></bpmn:definitions>`,
      templates: [{ id: 'doc-1', name: 'Beschikking', language: 'en' }],
    });

    expect(document.body.textContent).toContain('Bundle mixes languages');
    expect(document.body.textContent).toContain('en, nl');
  });

  test('a process XML with no <process> element falls back to a generic key', async () => {
    await openModal({
      xml: `<bpmn:definitions ${NS}><bpmn:collaboration id="c"/></bpmn:definitions>`,
    });

    expect(document.body.textContent).toContain('process key:');
    expect(document.body.textContent).toContain('process.bpmn');
  });
});

describe('BpmnCanvas — deploy request', () => {
  const NS =
    'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
    'xmlns:camunda="http://camunda.org/schema/1.0/bpmn" ' +
    'xmlns:ronl="https://regels.overheid.nl/schema"';

  const DEPLOYABLE =
    `<bpmn:definitions ${NS}><bpmn:process id="MyProcess" ronl:organization="flevoland" ` +
    `ronl:ropaRef="ropa-1"><bpmn:userTask id="t1" camunda:candidateGroups="rip-projectleider" ` +
    `camunda:formRef="form-1" ronl:documentRef="doc-1"/>` +
    `<bpmn:callActivity id="c1" calledElement="SubProc"/></bpmn:process></bpmn:definitions>`;

  async function deploy(
    fetchImpl: (url: string, init?: RequestInit) => Promise<unknown>,
    { seedDeployedProcess = false }: { seedDeployedProcess?: boolean } = {}
  ) {
    global.fetch = vi.fn().mockImplementation(fetchImpl) as never;
    await renderCanvas({
      xml: DEPLOYABLE,
      forms: [{ id: 'f1', schema: { id: 'form-1' } }],
      templates: [{ id: 'doc-1', name: 'Beschikking' }],
      // The called subprocess always needs a local-storage entry, because
      // BpmnCanvas resolves calledElement -> subprocess XML from it.
      //
      // The process being deployed is a different matter, and the two tests
      // below need opposite fixtures. With `seedDeployedProcess`, the entry
      // the old code looked up is present, so that code would fire its second
      // PATCH and the single-request assertion bites. Without it, there is no
      // identifier to find — the case that used to skip the write silently,
      // which is #155 itself (see BpmnCanvas.tsx handleDeploy).
      processes: [
        ...(seedDeployedProcess
          ? [{ id: 'lde-1', bpmnProcessId: 'MyProcess', xml: DEPLOYABLE }]
          : []),
        {
          id: 'p2',
          bpmnProcessId: 'SubProc',
          xml: `<bpmn:definitions ${NS}><bpmn:process id="SubProc"/></bpmn:definitions>`,
        },
      ],
    });
    await userEvent.click(screen.getByText('Deploy'));
    await screen.findByText('Deploy to Operaton');
    await userEvent.click(screen.getAllByRole('button', { name: /^Deploy$/ })[1]);
  }

  test('posts the whole bundle in a single request, with no local-storage lookup', async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    await deploy(
      async (url, init) => {
        // Record first, parse defensively: a stray request without a JSON
        // body must still be counted, or the single-request assertion below
        // would be satisfied by the recorder throwing rather than by the
        // request not happening.
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : {} });
        return {
          json: async () => ({
            success: true,
            data: { deploymentId: 'dep-42', resourceCount: 4, bundleRecorded: true },
          }),
        };
      },
      // Seeded deliberately: this is the fixture the removed code needed to
      // fire its second request, so the count below fails if that ever
      // returns.
      { seedDeployedProcess: true }
    );

    expect((await screen.findAllByText(/Deployment ID: dep-42/)).length).toBeGreaterThan(0);

    // Exactly one request: the deploy itself. There is no second,
    // browser-initiated write to look for anymore (#155).
    expect(calls).toHaveLength(1);
    const deployCall = calls[0];
    expect(deployCall.url).toContain('/api/dmns/process/deploy');
    expect(deployCall.body.deploymentName).toBe('MyProcess');
    expect(deployCall.body.boardOwner).toBe('infra-board');
    expect(deployCall.body.organization).toBe('flevoland');
    expect(deployCall.body.forms).toEqual([{ id: 'form-1', schema: { id: 'form-1' } }]);
    expect((deployCall.body.documents as { id: string }[])[0].id).toBe('doc-1');
    expect((deployCall.body.subProcesses as { filename: string }[])[0].filename).toBe(
      'SubProc.bpmn'
    );
    expect(deployCall.body.operatonUrl).toBeUndefined();
    expect(deployCall.body.operatonUsername).toBeUndefined();
    expect(deployCall.body.operatonPassword).toBeUndefined();
  });

  // The defect this covers (#155): the storage write used to be a second,
  // unawaited, swallowed request — a successful deploy could report success
  // while nothing was recorded, with no way for the user to find out.
  test('tells the user when the deploy succeeded but the bundle was not recorded', async () => {
    await deploy(async () => ({
      json: async () => ({
        success: true,
        data: {
          deploymentId: 'dep-42',
          resourceCount: 4,
          bundleRecorded: false,
          bundleRecordingError: 'no stored process matched process id "MyProcess"',
        },
      }),
    }));

    expect((await screen.findAllByText(/Deployment ID: dep-42/)).length).toBeGreaterThan(0);
    expect((await screen.findAllByText(/not recorded/)).length).toBeGreaterThan(0);
    expect(
      (await screen.findAllByText(/no stored process matched process id "MyProcess"/)).length
    ).toBeGreaterThan(0);

    // Not a green tick: the deploy happened, but the outcome is not what the
    // user wanted, and the wording says so. A ✓ beside "not recorded" would
    // contradict the sentence next to it.
    const banners = await screen.findAllByText(/not recorded/);
    expect(banners.some((el) => el.textContent?.includes('⚠'))).toBe(true);
    expect(banners.some((el) => el.textContent?.includes('✓'))).toBe(false);
  });

  test('reports the server message when the deploy is refused', async () => {
    await deploy(async () => ({
      json: async () => ({
        type: 'about:blank',
        status: 502,
        title: 'Process deploy failed',
        detail: 'engine unreachable',
      }),
    }));

    expect((await screen.findAllByText(/engine unreachable/)).length).toBeGreaterThan(0);
  });

  test('falls back to a generic message when the server sends no error text', async () => {
    await deploy(async () => ({ json: async () => ({ success: false }) }));

    expect((await screen.findAllByText(/Deployment failed/)).length).toBeGreaterThan(0);
  });

  test('reports a network failure as the deploy result', async () => {
    await deploy(async () => {
      throw new Error('offline');
    });

    expect((await screen.findAllByText(/offline/)).length).toBeGreaterThan(0);
  });

  test('reports a non-Error rejection generically', async () => {
    await deploy(async () => {
      throw 'kaboom';
    });

    expect((await screen.findAllByText(/Deployment failed/)).length).toBeGreaterThan(0);
  });
});

describe('BpmnCanvas — deploy modal layout', () => {
  // A RIP phase bundles 19-28 resources. Before the dialog was height-capped it
  // grew with that list until Deploy/Cancel sat below the fold, unreachable
  // without zooming the browser out.
  const NS =
    'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
    'xmlns:camunda="http://camunda.org/schema/1.0/bpmn" ' +
    'xmlns:ronl="https://regels.overheid.nl/schema"';

  /** A bundle referencing `count` distinct forms, to grow the resource list. */
  function bulkXml(count: number) {
    const tasks = Array.from(
      { length: count },
      (_, i) =>
        `<bpmn:userTask id="t${i}" camunda:candidateGroups="rip-projectleider" ` +
        `camunda:formRef="form-${i}" />`
    ).join('');
    return (
      `<bpmn:definitions ${NS}><bpmn:process id="BulkProcess" ` +
      `ronl:organization="flevoland">${tasks}</bpmn:process></bpmn:definitions>`
    );
  }

  async function openModal(count: number) {
    const forms = Array.from({ length: count }, (_, i) => ({
      id: `f${i}`,
      schema: { id: `form-${i}` },
    }));
    await renderCanvas({ xml: bulkXml(count), forms });
    await userEvent.click(screen.getByText('Deploy'));
    await screen.findByText('Deploy to Operaton');
  }

  test('the dialog is capped to the viewport so it cannot outgrow the screen', async () => {
    await openModal(26);

    const dialog = screen.getByTestId('deploy-modal');
    expect(dialog.className).toContain('max-h-full');
    expect(dialog.className).toContain('flex-col');
    // The overlay keeps the dialog off the viewport edges.
    const overlay = screen.getByTestId('deploy-modal').parentElement as HTMLElement;
    expect(overlay.className).toContain('fixed');
    expect(overlay.className).toContain('p-4');
  });

  test('only the middle section scrolls, and it can actually shrink', async () => {
    await openModal(26);

    const body = screen.getByTestId('deploy-modal-body');
    expect(body.className).toContain('overflow-y-auto');
    expect(body.className).toContain('flex-1');
    // Without min-h-0 a flex child defaults to min-height:auto and refuses to
    // shrink, so the overflow rule would never take effect.
    expect(body.className).toContain('min-h-0');
  });

  test('Deploy and Cancel sit outside the scrolling body, however long the list', async () => {
    await openModal(26);

    const body = screen.getByTestId('deploy-modal-body');
    const deploy = screen.getAllByRole('button', { name: /^Deploy$/ })[1];
    const cancel = screen.getByRole('button', { name: 'Cancel' });

    expect(body.contains(deploy)).toBe(false);
    expect(body.contains(cancel)).toBe(false);
  });

  test('the resource list itself stays inside the scrolling body', async () => {
    await openModal(26);

    const body = screen.getByTestId('deploy-modal-body');
    expect(body.textContent).toContain('Resources to deploy');
    expect(body.textContent).toContain('form-25.form');
    // 26 forms plus the process itself.
    expect(body.textContent).toContain('27 resource(s)');
  });

  test('the result banner rides with the buttons, not with the scrolling list', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        json: async () => ({ success: true, data: { deploymentId: 'dep-77' } }),
      }))
    );
    await openModal(3);

    await userEvent.click(screen.getAllByRole('button', { name: /^Deploy$/ })[1]);
    // The id also appears in the toolbar badge behind the dialog; take the one
    // inside the dialog.
    const banner = (await screen.findAllByText(/Deployment ID: dep-77/)).find((el) =>
      screen.getByTestId('deploy-modal').contains(el)
    ) as HTMLElement;

    expect(banner).toBeTruthy();
    expect(screen.getByTestId('deploy-modal-body').contains(banner)).toBe(false);
    vi.unstubAllGlobals();
  });

  test('a short bundle still renders the whole dialog', async () => {
    await openModal(2);

    expect(screen.getByTestId('deploy-modal-body').textContent).toContain('3 resource(s)');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });
});

describe('BpmnCanvas — phases (#242)', () => {
  const NS =
    'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
    'xmlns:camunda="http://camunda.org/schema/1.0/bpmn" ' +
    'xmlns:ronl="https://regels.overheid.nl/schema"';

  function phasedXml(taskAttrs = '') {
    return (
      `<bpmn:definitions ${NS}><bpmn:process id="MyProcess" ronl:organization="flevoland" ` +
      `ronl:ropaRef="ropa-1" ronl:phases="a:Alpha;b:Beta">` +
      `<bpmn:startEvent id="S" ronl:phase="a"/>` +
      `<bpmn:userTask id="T" camunda:candidateGroups="rip-projectleider" ronl:phase="b"/>` +
      `<bpmn:userTask id="U" ${taskAttrs}/>` +
      '<bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T"/>' +
      '<bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="U"/>' +
      '</bpmn:process></bpmn:definitions>'
    );
  }

  const process = { type: 'bpmn:Process' };
  function node(id: string, type: string, attrs: Record<string, string> = {}) {
    return {
      id,
      type,
      width: 100,
      parent: process,
      businessObject: { get: (k: string) => attrs[k] },
    };
  }

  test('with nothing selected the process phase editor is shown', async () => {
    await renderCanvas({ xml: phasedXml() });
    expect(await screen.findByText('Phases (RBA stepper)')).toBeTruthy();
  });

  test('selecting a user task shows the phase picker below the other selectors', async () => {
    const { modeler } = await renderCanvas({ xml: phasedXml() });
    act(() =>
      modeler.eventBus.emit('selection.changed', {
        newSelection: [node('U', 'bpmn:UserTask')],
      })
    );
    expect(await screen.findByText('Starts phase')).toBeTruthy();
    expect(screen.getByText('Form selector: none')).toBeTruthy();
    expect(screen.queryByText('Phases (RBA stepper)')).toBeNull();
  });

  test('a change recomputes phases and draws a solid and an outlined badge', async () => {
    const { modeler } = await renderCanvas({ xml: phasedXml() });
    const added: { id: string; type: string; opts: { html: string } }[] = [];
    modeler.overlays.add = ((id: string, type: string, opts: { html: string }) => {
      added.push({ id, type, opts });
    }) as never;
    modeler.elementRegistry.elements = [
      node('S', 'bpmn:StartEvent'),
      node('T', 'bpmn:UserTask'),
      node('U', 'bpmn:UserTask'),
    ];

    act(() => modeler.eventBus.emit('commandStack.changed'));

    await vi.waitFor(() => {
      const phase = added.filter((a) => a.type === 'phase-marker');
      expect(phase.map((a) => a.id)).toEqual(['S', 'T', 'U']);
      expect(phase[0].opts.html).toContain('phase-badge--start');
      expect(phase[2].opts.html).toContain('phase-badge--inherited');
    });
  });

  test('the deploy dialog blocks on mixed schemes and says why', async () => {
    await renderCanvas({ xml: phasedXml('ronl:awbPhase="2"') });
    await userEvent.click(screen.getByText('Deploy'));
    await screen.findByText('Deploy to Operaton');

    expect(
      await screen.findByText(
        /declares its own phases \(ronl:phases\) and also has Awb phase markers/
      )
    ).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Deploy/ })[1]).toBeDisabled();
  });

  test('a well-phased process leaves Deploy enabled', async () => {
    await renderCanvas({ xml: phasedXml() });
    await userEvent.click(screen.getByText('Deploy'));
    await screen.findByText('Deploy to Operaton');

    await vi.waitFor(() =>
      expect(screen.getAllByRole('button', { name: /Deploy/ })[1]).toBeEnabled()
    );
    expect(screen.queryByText(/Awb phase markers/)).toBeNull();
  });
});

describe('BpmnCanvas — the phase panel across edits (#242)', () => {
  const NS =
    'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
    'xmlns:ronl="https://regels.overheid.nl/schema"';
  const XML =
    `<bpmn:definitions ${NS}><bpmn:process id="MyProcess" ronl:phases="a:Alpha">` +
    '<bpmn:startEvent id="S" ronl:phase="a"/></bpmn:process></bpmn:definitions>';
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 300)));

  test('an edit elsewhere keeps what the user is typing in the phase editor', async () => {
    const { modeler } = await renderCanvas({ xml: XML });
    const input = await screen.findByPlaceholderText('New phase name');
    await userEvent.type(input, 'Toetsing');

    act(() => modeler.eventBus.emit('commandStack.changed'));
    await settle();

    expect(screen.getByPlaceholderText('New phase name')).toHaveValue('Toetsing');
  });

  test('an edit does not re-mount the selectors of the selected task', async () => {
    const { modeler } = await renderCanvas({ xml: XML });
    const task = {
      id: 'task1',
      type: 'bpmn:BusinessRuleTask',
      parent: { type: 'bpmn:Process' },
      businessObject: { get: () => 'age-check' },
    };
    act(() => modeler.eventBus.emit('selection.changed', { newSelection: [task] }));
    await screen.findByText('DMN selector: age-check');
    await settle();
    const dmn = document.querySelector('[id^="dmn-template-custom-"]');
    const phase = document.querySelector('[id^="phase-panel-custom-"]');
    expect(phase).not.toBeNull();

    act(() => modeler.eventBus.emit('commandStack.changed'));
    await settle();

    expect(document.querySelector('[id^="dmn-template-custom-"]')).toBe(dmn);
    expect(document.querySelector('[id^="phase-panel-custom-"]')).toBe(phase);
  });

  test('a pool RBA does not read says so instead of offering phases', async () => {
    const { modeler } = await renderCanvas({ xml: XML });
    const procA = { $type: 'bpmn:Process', get: () => undefined };
    const procB = { $type: 'bpmn:Process', get: () => undefined };
    modeler.canvas.rootElement = {
      id: 'Collab',
      type: 'bpmn:Collaboration',
      businessObject: { $parent: { rootElements: [procA, procB] } },
    };
    const poolB = { id: 'PoolB', type: 'bpmn:Participant', businessObject: { processRef: procB } };

    act(() => modeler.eventBus.emit('selection.changed', { newSelection: [poolB] }));

    expect(await screen.findByText(/RBA reads only the first process/)).toBeTruthy();
  });

  test('a plain task gets the picker, which says RBA does not count it', async () => {
    const { modeler } = await renderCanvas({ xml: XML });
    const task = {
      id: 'plain',
      type: 'bpmn:Task',
      parent: { type: 'bpmn:Process' },
      businessObject: {
        get: () => undefined,
        $instanceOf: (type: string) => type === 'bpmn:FlowNode',
      },
    };

    act(() => modeler.eventBus.emit('selection.changed', { newSelection: [task] }));

    expect(await screen.findByText(/RBA does not count this kind of element/)).toBeTruthy();
  });
});

describe('BpmnCanvas — phase badge text (#242)', () => {
  const NS =
    'xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" ' +
    'xmlns:ronl="https://regels.overheid.nl/schema"';
  const process = { type: 'bpmn:Process' };
  const node = (id: string) => ({
    id,
    type: 'bpmn:UserTask',
    width: 100,
    parent: process,
    businessObject: { get: () => undefined },
  });

  async function badges(xml: string) {
    const { modeler } = await renderCanvas({ xml });
    const added: { id: string; html: string }[] = [];
    modeler.overlays.add = ((id: string, type: string, opts: { html: string }) => {
      if (type === 'phase-marker') added.push({ id, html: opts.html });
    }) as never;
    modeler.elementRegistry.elements = [node('S'), node('T')];
    act(() => modeler.eventBus.emit('commandStack.changed'));
    await vi.waitFor(() => expect(added).toHaveLength(2));
    const text = (html: string) => html.replace(/<[^>]+>/g, '');
    return Object.fromEntries(added.map((a) => [a.id, { html: a.html, text: text(a.html) }]));
  }

  const flow = '<bpmn:sequenceFlow id="F" sourceRef="S" targetRef="T"/>';

  test('an inherited Awb phase has the same text as the badge that starts it, outlined', async () => {
    const b = await badges(
      `<bpmn:definitions ${NS}><bpmn:process id="P"><bpmn:userTask id="S" ronl:awbPhase="7"/>` +
        `<bpmn:userTask id="T"/>${flow}</bpmn:process></bpmn:definitions>`
    );
    expect(b.S.text).toBe('Fase 7');
    expect(b.T.text).toBe('Fase 7');
    expect(b.S.html).toContain('phase-badge--start');
    expect(b.T.html).toContain('phase-badge--inherited');
  });

  test('archivering reads Archiefwet on both badges', async () => {
    const b = await badges(
      `<bpmn:definitions ${NS}><bpmn:process id="P"><bpmn:userTask id="S" ronl:awbPhase="archivering"/>` +
        `<bpmn:userTask id="T"/>${flow}</bpmn:process></bpmn:definitions>`
    );
    expect([b.S.text, b.T.text]).toEqual(['Archiefwet', 'Archiefwet']);
  });

  test('an inherited declared phase has the same text as the badge that starts it', async () => {
    const b = await badges(
      `<bpmn:definitions ${NS}><bpmn:process id="P" ronl:phases="a:Alpha;b:Beta">` +
        `<bpmn:userTask id="S" ronl:phase="b"/><bpmn:userTask id="T"/>${flow}</bpmn:process></bpmn:definitions>`
    );
    expect(b.T.text).toBe(b.S.text);
    expect(b.S.text).toBe('2 · b');
  });
});

describe('BpmnCanvas — deploy needs a sign-in (#163)', () => {
  const AUTHOR = { ready: true, signedIn: true, isAuthor: true, name: 'Test' };
  afterEach(() => {
    authMock.state = AUTHOR;
  });

  async function deployFlevoland() {
    await renderCanvas({
      xml: SIMPLE_XML.replace('<bpmn:process', '<bpmn:process ronl:organization="flevoland"'),
    });
    await userEvent.click(screen.getByText('Deploy'));
    await screen.findByText('no board auto-detected');
    await userEvent.click(screen.getByRole('button', { name: 'Infra-board' }));
    await userEvent.click(screen.getAllByRole('button', { name: /Deploy/ })[1]);
  }

  test('signed out, Deploy is locked with "Sign in to deploy"', async () => {
    authMock.state = { ready: true, signedIn: false, isAuthor: false };
    await renderCanvas({});
    expect(screen.getByRole('button', { name: /Deploy/ })).toBeDisabled();
    expect(screen.getByText('Sign in to deploy')).toBeInTheDocument();
  });

  test('signed in without the role, Deploy is locked with "You need permission to deploy"', async () => {
    authMock.state = { ready: true, signedIn: true, isAuthor: false, name: 'X' };
    await renderCanvas({});
    expect(screen.getByRole('button', { name: /Deploy/ })).toBeDisabled();
    expect(screen.getByText('You need permission to deploy')).toBeInTheDocument();
  });

  test("an author's deploy sends the token", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      json: async () => ({ success: true, data: { deploymentId: 'dep-123' } }),
    });
    await deployFlevoland();
    await vi.waitFor(() => expect(global.fetch).toHaveBeenCalled());
    const [, options] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(options.headers).toMatchObject({ Authorization: 'Bearer test-token' });
  });

  test('a 401 from the backend is shown as "Sign in to deploy"', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ status: 401, code: 'UNAUTHENTICATED', detail: 'token expired' }),
    });
    await deployFlevoland();
    await vi.waitFor(() =>
      expect(screen.getAllByText(/Sign in to deploy/).length).toBeGreaterThan(0)
    );
  });
});
