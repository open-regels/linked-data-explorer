// packages/backend/src/services/e2eFixtures.units.ts
// Reads the repository's e2e-fixtures/ folder into deploy units, each with a
// fingerprint of the content that would be deployed. No engine calls and no
// global state: the ACC sync compares these units with the engine and deploys
// the ones that differ.

import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { operatonService } from './operaton.service';
import type { ProcessBundleInput } from './processBundleDeploy';
import { getErrorMessage } from '../utils/errors';

/** Bump to redeploy every unit when the way units are built changes. */
export const SYNC_VERSION = 1;

export interface ProcessUnit {
  kind: 'process';
  key: string;
  tenant: string;
  deploymentName: string;
  fingerprint: string;
  /** Null when the entry cannot be built; `problem` then says why. */
  payload: ProcessBundleInput | null;
  problem?: string;
}

export interface DecisionUnit {
  kind: 'decision';
  /** The manifest's `sharedDecisions.files` key, relative to the fixtures root. */
  file: string;
  keys: string[];
  deploymentName: string;
  fingerprint: string;
  xml: string;
  resourceName: string;
}

export interface FixtureUnits {
  decisions: DecisionUnit[];
  processes: ProcessUnit[];
  externalKeys: string[];
}

interface ManifestEntry {
  processDefinitionKey: string;
  bpmn: string;
  forms?: string[];
  documents?: string[];
  subProcesses?: ManifestEntry[];
}

interface SharedDecisions {
  files?: Record<string, string[]>;
  external?: Record<string, unknown>;
}

/** Top-level manifest keys that are not tenants. */
const NON_TENANT_KEYS = new Set(['sharedDecisions']);

/**
 * Hex SHA-256 over the parts in order. CRLF is normalised to LF in each part,
 * so a checkout's line endings never change a fingerprint; each part is
 * length-prefixed so moving text across a part boundary does.
 */
export function fingerprint(parts: string[]): string {
  const hash = createHash('sha256');
  for (const part of parts) {
    const text = part.replace(/\r\n/g, '\n');
    hash.update(`${text.length}:`);
    hash.update(text);
  }
  return hash.digest('hex');
}

const unitName = (unit: string, print: string): string =>
  `e2e-fixtures:${unit}:${print.slice(0, 12)}`;

const readText = (file: string): string => fs.readFileSync(file, 'utf8');

const refsOf = (xml: string, pattern: RegExp): string[] =>
  [...xml.matchAll(pattern)].map((m) => m[1]);

/**
 * Builds the process-bundle payload for one manifest entry, the way
 * scripts/deploy-e2e-fixtures.mjs `buildProcessDeploy` does: forms and
 * documents are the ones the main BPMN or its sub-processes reference, looked
 * up by the `id` inside each file. An unmatched reference is a problem,
 * because the fixture set is meant to be complete.
 */
function buildProcessUnit(root: string, tenant: string, entry: ManifestEntry): ProcessUnit {
  const key = entry.processDefinitionKey;
  const broken = (problem: string): ProcessUnit => {
    const print = fingerprint([String(SYNC_VERSION), problem]);
    return {
      kind: 'process',
      key,
      tenant,
      deploymentName: unitName(key, print),
      fingerprint: print,
      payload: null,
      problem,
    };
  };

  try {
    const dir = path.join(root, tenant);
    const bpmnXml = readText(path.join(dir, entry.bpmn));
    const subs = entry.subProcesses ?? [];
    const subProcesses = subs.map((sub) => ({
      filename: `${sub.processDefinitionKey}.bpmn`,
      xml: readText(path.join(dir, sub.bpmn)),
    }));

    const called = new Set(refsOf(bpmnXml, /calledElement="([^"]+)"/g));
    const uncalled = subs.find((sub) => !called.has(sub.processDefinitionKey));
    if (uncalled) {
      return broken(
        `${tenant}/${entry.bpmn} has no callActivity for sub-process ${uncalled.processDefinitionKey}`
      );
    }

    const allXml = [bpmnXml, ...subProcesses.map((s) => s.xml)];
    const formRefs = new Set(allXml.flatMap((x) => refsOf(x, /camunda:formRef="([^"]+)"/g)));
    const documentRefs = new Set(
      allXml.flatMap((x) => [
        // documentRef holds a comma-separated list: one task can produce
        // several deliverables.
        ...refsOf(x, /ronl:documentRef="([^"]+)"/g).flatMap((ref) =>
          ref
            .split(',')
            .map((id) => id.trim())
            .filter(Boolean)
        ),
        // A signature task binds its template through signatureRef alone.
        ...refsOf(x, /ronl:signatureRef="([^"]+)"/g),
      ])
    );

    // Each file is parsed on its own, so a broken one is named in the problem
    // by its path relative to the fixtures root.
    const readJsonFiles = (files: string[]): { text: string; json: Record<string, unknown> }[] =>
      files.map((f) => {
        const text = readText(path.join(dir, f));
        try {
          return { text, json: JSON.parse(text) as Record<string, unknown> };
        } catch (error: unknown) {
          throw new Error(`Cannot parse ${tenant}/${f}: ${getErrorMessage(error)}`);
        }
      });
    const formFiles = readJsonFiles([entry, ...subs].flatMap((e) => e.forms ?? []));
    const documentFiles = readJsonFiles([entry, ...subs].flatMap((e) => e.documents ?? []));
    const formTexts = formFiles.map((f) => f.text);
    const documentTexts = documentFiles.map((f) => f.text);
    const byId = (
      files: { json: Record<string, unknown> }[]
    ): Map<unknown, Record<string, unknown>> =>
      new Map(files.map(({ json }) => [json.id, json] as const));
    const formsById = byId(formFiles);
    const documentsById = byId(documentFiles);

    const unmatched = [
      ...[...formRefs].filter((ref) => !formsById.has(ref)).map((ref) => `form '${ref}'`),
      ...[...documentRefs]
        .filter((ref) => !documentsById.has(ref))
        .map((ref) => `document '${ref}'`),
    ];
    if (unmatched.length > 0) {
      return broken(
        `${tenant}/${entry.bpmn} references ${unmatched.join(', ')}, which the manifest does not list for it`
      );
    }

    const print = fingerprint([
      String(SYNC_VERSION),
      operatonService.deriveBoardOwner(bpmnXml) ?? '',
      bpmnXml,
      ...subProcesses.map((s) => s.xml),
      ...formTexts,
      ...documentTexts,
    ]);
    const deploymentName = unitName(key, print);

    return {
      kind: 'process',
      key,
      tenant,
      deploymentName,
      fingerprint: print,
      payload: {
        bpmnXml,
        deploymentName,
        // Every reference matched above, so each lookup finds its file.
        forms: [...formRefs].map((id) => ({
          id,
          schema: formsById.get(id) as Record<string, unknown>,
        })),
        documents: [...documentRefs].map((id) => ({
          id,
          template: documentsById.get(id) as Record<string, unknown>,
        })),
        subProcesses,
        organization: tenant,
      },
    };
  } catch (error: unknown) {
    return broken(`${tenant}/${entry.bpmn}: ${getErrorMessage(error)}`);
  }
}

/**
 * Reads `<root>/manifest.json` and the files it names into deploy units.
 *
 * Throws, for the whole load, when:
 * - `manifest.json` is missing or unparsable;
 * - a shared-decision file is missing or unreadable (the message names its
 *   `sharedDecisions.files` key);
 * - a tenant's value is not a list of process entries (the message names the
 *   tenant key).
 *
 * A process entry that cannot be built does not throw: it comes back with
 * `payload: null` and a `problem` instead.
 */
export function loadFixtureUnits(root: string): FixtureUnits {
  const manifestPath = path.join(root, 'manifest.json');
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(readText(manifestPath)) as Record<string, unknown>;
  } catch (error: unknown) {
    throw new Error(`Cannot read ${manifestPath}: ${getErrorMessage(error)}`);
  }

  const shared = (manifest.sharedDecisions ?? {}) as SharedDecisions;
  const decisions: DecisionUnit[] = Object.entries(shared.files ?? {}).map(([file, keys]) => {
    let xml: string;
    try {
      xml = readText(path.join(root, file));
    } catch (error: unknown) {
      throw new Error(`Cannot read shared decision '${file}': ${getErrorMessage(error)}`);
    }
    const print = fingerprint([String(SYNC_VERSION), xml]);
    return {
      kind: 'decision',
      file,
      keys,
      deploymentName: unitName(file, print),
      fingerprint: print,
      xml,
      resourceName: path.basename(file),
    };
  });

  const processes = Object.entries(manifest)
    .filter(([key]) => !NON_TENANT_KEYS.has(key))
    .flatMap(([tenant, entries]) => {
      if (!Array.isArray(entries)) {
        throw new Error(`Manifest entry '${tenant}' is not a list of process entries`);
      }
      return (entries as ManifestEntry[]).map((entry) => buildProcessUnit(root, tenant, entry));
    });

  return { decisions, processes, externalKeys: Object.keys(shared.external ?? {}) };
}
