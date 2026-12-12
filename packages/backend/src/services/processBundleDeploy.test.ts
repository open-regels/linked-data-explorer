jest.mock('../utils/logger', () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));
jest.mock('./operaton.service', () => ({
  operatonService: { deployProcess: jest.fn() },
}));
jest.mock('./assets.service', () => ({
  recordDeployedBundle: jest.fn(),
}));

import { operatonService } from './operaton.service';
import * as assetsService from './assets.service';
import { config } from '../utils/config';
import { deployProcessBundle, ProcessBundleInput } from './processBundleDeploy';

const mockDeployProcess = operatonService.deployProcess as unknown as jest.Mock;
const mockRecord = (assetsService as unknown as Record<string, jest.Mock>).recordDeployedBundle;

const input: ProcessBundleInput = {
  bpmnXml: '<bpmn:definitions><bpmn:process id="MyProc" name="x"/></bpmn:definitions>',
  deploymentName: 'my-deployment',
  forms: [{ id: 'form-1', schema: { a: 1 } }],
  subProcesses: [{ filename: 'sub.bpmn', xml: '<sub/>' }],
  documents: [{ id: 'doc-1', template: { b: 2 } }],
  boardOwner: 'board-x',
  organization: 'org-1',
};

beforeEach(() => {
  mockDeployProcess.mockReset();
  mockRecord.mockReset();
  mockDeployProcess.mockResolvedValue({ deploymentId: 'dep-1', resourceCount: 4 });
  mockRecord.mockResolvedValue({ recorded: true });
});

describe('deployProcessBundle', () => {
  it('deploys with the route argument order and records the bundle', async () => {
    const result = await deployProcessBundle(input);

    expect(mockDeployProcess).toHaveBeenCalledWith(
      input.bpmnXml,
      'my-deployment',
      input.forms,
      input.subProcesses,
      input.documents,
      'board-x',
      'org-1'
    );
    expect(mockRecord).toHaveBeenCalledWith({
      bpmnProcessId: 'MyProc',
      bpmnXml: input.bpmnXml,
      organization: 'org-1',
      deploymentId: 'dep-1',
      operatonUrl: config.operaton.baseUrl,
      formIds: ['form-1'],
      documentIds: ['doc-1'],
      boardOwner: 'board-x',
    });
    expect(result).toEqual({ deploymentId: 'dep-1', resourceCount: 4, bundleRecorded: true });
  });

  it('falls back to the deployment name when the XML has no process id', async () => {
    await deployProcessBundle({ ...input, bpmnXml: '<definitions/>' });
    expect(mockRecord).toHaveBeenCalledWith(
      expect.objectContaining({ bpmnProcessId: 'my-deployment' })
    );
  });

  it('reports an unstamped existing row without failing the deploy', async () => {
    mockRecord.mockResolvedValue({ recorded: false, reason: 'existing-row-not-stamped' });
    const result = await deployProcessBundle(input);
    expect(result).toEqual({
      deploymentId: 'dep-1',
      resourceCount: 4,
      bundleRecorded: false,
      bundleRecordingError:
        'A stored process for id "MyProc" was found, but marking it deployed matched no row.',
    });
  });

  it('reports a recording exception without failing the deploy', async () => {
    mockRecord.mockRejectedValue(new Error('db down'));
    const result = await deployProcessBundle(input);
    expect(result.bundleRecorded).toBe(false);
    expect(result.bundleRecordingError).toBe('db down');
  });
});
