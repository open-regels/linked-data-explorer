import fs from 'fs';
import os from 'os';
import path from 'path';
import { fingerprint, loadFixtureUnits } from './e2eFixtures.units';
import type { ProcessBundleInput } from './processBundleDeploy';

const BPMN = [
  '<bpmn:definitions xmlns:bpmn="x" xmlns:camunda="y" xmlns:ronl="z">',
  '  <bpmn:process id="P">',
  '    <bpmn:userTask id="t1" camunda:formRef="f1" camunda:candidateGroups="caseworker" />',
  '    <bpmn:serviceTask id="t2" ronl:documentRef="d1, d2" />',
  '    <bpmn:callActivity id="c1" calledElement="S" />',
  '  </bpmn:process>',
  '</bpmn:definitions>',
].join('\n');

const SUB = '<bpmn:definitions><bpmn:process id="S" /></bpmn:definitions>';

function write(root: string, rel: string, content: string): void {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function makeRoot(overrides: { bpmn?: string; subKey?: string } = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-fixtures-'));
  const manifest = {
    sharedDecisions: {
      files: { 't/d.dmn': ['K1', 'K2'] },
      external: { Ext: 'ships elsewhere' },
    },
    t: [
      {
        processDefinitionKey: 'P',
        bpmn: 'P.bpmn',
        forms: ['f1.form'],
        documents: ['d1.document'],
        subProcesses: [
          {
            processDefinitionKey: overrides.subKey ?? 'S',
            bpmn: 'S.bpmn',
            forms: [],
            documents: ['d2.document'],
          },
        ],
      },
    ],
  };
  write(root, 'manifest.json', JSON.stringify(manifest));
  write(root, 't/d.dmn', '<definitions id="d" />');
  write(root, 't/P.bpmn', overrides.bpmn ?? BPMN);
  write(root, 't/S.bpmn', SUB);
  write(root, 't/f1.form', JSON.stringify({ id: 'f1', components: [] }));
  write(root, 't/d1.document', JSON.stringify({ id: 'd1', blocks: [] }));
  write(root, 't/d2.document', JSON.stringify({ id: 'd2', blocks: [] }));
  return root;
}

const roots: string[] = [];
function root(overrides?: { bpmn?: string; subKey?: string }): string {
  const r = makeRoot(overrides);
  roots.push(r);
  return r;
}

afterAll(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

describe('fingerprint', () => {
  it('ignores CRLF versus LF', () => {
    expect(fingerprint(['a\r\nb'])).toBe(fingerprint(['a\nb']));
  });

  it('differs for different content', () => {
    expect(fingerprint(['a'])).not.toBe(fingerprint(['b']));
  });

  it('keeps part boundaries apart', () => {
    expect(fingerprint(['ab', 'c'])).not.toBe(fingerprint(['a', 'bc']));
  });

  it('is a hex SHA-256', () => {
    expect(fingerprint(['a'])).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('loadFixtureUnits', () => {
  it('reads decisions, external keys and processes from the manifest', () => {
    const units = loadFixtureUnits(root());

    expect(units.decisions).toHaveLength(1);
    const [decision] = units.decisions;
    expect(decision.kind).toBe('decision');
    expect(decision.file).toBe('t/d.dmn');
    expect(decision.deploymentName).toMatch(/^e2e-fixtures:t\/d\.dmn:[0-9a-f]{12}$/);
    expect(decision.deploymentName.endsWith(decision.fingerprint.slice(0, 12))).toBe(true);
    expect(decision.keys).toEqual(['K1', 'K2']);
    expect(decision.resourceName).toBe('d.dmn');
    expect(decision.xml).toBe('<definitions id="d" />');

    expect(units.externalKeys).toEqual(['Ext']);

    expect(units.processes).toHaveLength(1);
    const [proc] = units.processes;
    expect(proc.kind).toBe('process');
    expect(proc.problem).toBeUndefined();
    expect(proc.key).toBe('P');
    expect(proc.deploymentName).toMatch(/^e2e-fixtures:P:[0-9a-f]{12}$/);
    expect(proc.deploymentName.endsWith(proc.fingerprint.slice(0, 12))).toBe(true);
    expect(proc.tenant).toBe('t');
    expect(proc.payload).not.toBeNull();
    const payload = proc.payload as ProcessBundleInput;
    expect(payload.deploymentName).toBe(proc.deploymentName);
    expect(payload.bpmnXml).toBe(BPMN);
    expect(payload.forms.map((f) => f.id)).toEqual(['f1']);
    expect(payload.forms[0].schema).toEqual({ id: 'f1', components: [] });
    expect(payload.documents.map((d) => d.id)).toEqual(['d1', 'd2']);
    expect(payload.subProcesses).toHaveLength(1);
    expect(payload.subProcesses[0].filename).toBe('S.bpmn');
    expect(payload.subProcesses[0].xml).toBe(SUB);
    expect(payload.organization).toBe('t');
    expect(payload.boardOwner).toBeUndefined();
  });

  it('changes the process fingerprint when one byte of a form changes', () => {
    const r = root();
    const before = loadFixtureUnits(r).processes[0].fingerprint;
    write(r, 't/f1.form', JSON.stringify({ id: 'f1', components: [1] }));
    expect(loadFixtureUnits(r).processes[0].fingerprint).not.toBe(before);
  });

  it('keeps the process fingerprint when only line endings change', () => {
    const r = root();
    const before = loadFixtureUnits(r).processes[0].fingerprint;
    write(r, 't/P.bpmn', BPMN.replace(/\n/g, '\r\n'));
    expect(loadFixtureUnits(r).processes[0].fingerprint).toBe(before);
  });

  it('changes the process fingerprint when the derived board owner changes', () => {
    const plain = loadFixtureUnits(root()).processes[0].fingerprint;
    const infra = loadFixtureUnits(
      root({ bpmn: BPMN.replace('candidateGroups="caseworker"', 'candidateGroups="rip-x"') })
    ).processes[0].fingerprint;
    expect(infra).not.toBe(plain);
  });

  it('reports an unmatched form reference as a problem, keeping the decisions', () => {
    const units = loadFixtureUnits(
      root({ bpmn: BPMN.replace('formRef="f1"', 'formRef="missing"') })
    );
    expect(units.processes[0].payload).toBeNull();
    expect(units.processes[0].problem).toContain("form 'missing'");
    expect(units.processes[0].deploymentName).toMatch(/^e2e-fixtures:P:[0-9a-f]{12}$/);
    expect(units.decisions).toHaveLength(1);
  });

  it('reports an unmatched document reference as a problem', () => {
    const units = loadFixtureUnits(
      root({ bpmn: BPMN.replace('documentRef="d1, d2"', 'documentRef="d1, d9"') })
    );
    expect(units.processes[0].problem).toContain("document 'd9'");
  });

  it('accepts a signatureRef as a document reference', () => {
    const units = loadFixtureUnits(
      root({
        bpmn: BPMN.replace(
          'ronl:documentRef="d1, d2"',
          'ronl:documentRef="d1" ronl:signatureRef="d2"'
        ),
      })
    );
    expect(units.processes[0].payload?.documents.map((d) => d.id)).toEqual(['d1', 'd2']);
  });

  it('reports a sub-process without a matching callActivity as a problem', () => {
    const units = loadFixtureUnits(root({ subKey: 'Orphan' }));
    expect(units.processes[0].payload).toBeNull();
    expect(units.processes[0].problem).toContain('Orphan');
  });

  it('reports an unreadable process file as a problem', () => {
    const r = root();
    fs.rmSync(path.join(r, 't/f1.form'));
    const units = loadFixtureUnits(r);
    expect(units.processes[0].payload).toBeNull();
    expect(units.processes[0].problem).toContain('f1.form');
  });

  it('accepts a manifest without shared decisions or optional lists', () => {
    const r = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-fixtures-'));
    roots.push(r);
    write(
      r,
      'manifest.json',
      JSON.stringify({ t: [{ processDefinitionKey: 'Q', bpmn: 'Q.bpmn' }] })
    );
    write(r, 't/Q.bpmn', '<bpmn:process id="Q" />');
    const units = loadFixtureUnits(r);
    expect(units.decisions).toEqual([]);
    expect(units.externalKeys).toEqual([]);
    expect(units.processes[0].problem).toBeUndefined();
    expect(units.processes[0].payload?.forms).toEqual([]);
  });

  it('throws when manifest.json is missing', () => {
    const r = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-fixtures-'));
    roots.push(r);
    expect(() => loadFixtureUnits(r)).toThrow(/manifest\.json/);
  });

  it('throws when manifest.json is unparsable', () => {
    const r = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-fixtures-'));
    roots.push(r);
    write(r, 'manifest.json', '{ not json');
    expect(() => loadFixtureUnits(r)).toThrow(/manifest\.json/);
  });

  it('throws naming the key of a shared-decision file that does not exist', () => {
    const r = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-fixtures-'));
    roots.push(r);
    write(
      r,
      'manifest.json',
      JSON.stringify({ sharedDecisions: { files: { 'flevoland/x.dmn': ['X'] } } })
    );
    expect(() => loadFixtureUnits(r)).toThrow("Cannot read shared decision 'flevoland/x.dmn'");
  });

  it('throws naming a tenant whose value is not a list', () => {
    const r = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-fixtures-'));
    roots.push(r);
    write(r, 'manifest.json', JSON.stringify({ t: { processDefinitionKey: 'P' } }));
    expect(() => loadFixtureUnits(r)).toThrow("Manifest entry 't' is not a list");
  });

  it('names the form or document file that is not valid JSON', () => {
    const r = root();
    write(r, 't/f1.form', '{ not json');
    const form = loadFixtureUnits(r).processes[0];
    expect(form.payload).toBeNull();
    expect(form.problem).toContain('t/f1.form');

    write(r, 't/f1.form', JSON.stringify({ id: 'f1', components: [] }));
    write(r, 't/d2.document', '{ not json');
    expect(loadFixtureUnits(r).processes[0].problem).toContain('t/d2.document');
  });

  it('builds every unit of the repository fixtures without a problem', () => {
    const fixturesRoot = path.join(__dirname, '../../../../e2e-fixtures');
    const manifest = JSON.parse(fs.readFileSync(path.join(fixturesRoot, 'manifest.json'), 'utf8'));
    const expectedKeys = Object.entries(manifest)
      .filter(([k]) => k !== 'sharedDecisions')
      .flatMap(([, entries]) =>
        (entries as { processDefinitionKey: string }[]).map((e) => e.processDefinitionKey)
      );

    const units = loadFixtureUnits(fixturesRoot);

    expect(units.decisions).toHaveLength(9);
    expect(units.externalKeys).toEqual(['zorgtoeslag_resultaat']);
    expect(units.processes.map((p) => p.key)).toEqual(expectedKeys);
    for (const p of units.processes) {
      expect(p.problem).toBeUndefined();
      expect(p.payload).not.toBeNull();
    }
  });
});
