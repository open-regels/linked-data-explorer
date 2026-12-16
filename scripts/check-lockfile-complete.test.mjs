// Tests for check-lockfile-complete.mjs (#436). Self-contained, like the other
// scripts/*.test.mjs: no test runner, prints a PASS count, exits 1 on a failure.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(
  new URL("./check-lockfile-complete.mjs", import.meta.url),
);
const dir = mkdtempSync(join(tmpdir(), "lockfile-complete-"));

let passed = 0;
const failures = [];
let counter = 0;

function run(content, { raw = false } = {}) {
  const file = join(dir, `lock-${(counter += 1)}.json`);
  writeFileSync(file, raw ? content : JSON.stringify(content));
  return runFile(file);
}
function runFile(file) {
  const r = spawnSync(process.execPath, [SCRIPT, file], { encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
function lock(packages) {
  return {
    lockfileVersion: 3,
    packages: { "": { name: "root" }, ...packages },
  };
}
function expect(label, result, code, patterns = []) {
  const bad = [];
  if (result.code !== code) bad.push(`exit ${result.code}, expected ${code}`);
  for (const p of patterns)
    if (!p.test(result.out)) bad.push(`output lacks ${p}`);
  if (bad.length === 0) passed += 1;
  else
    failures.push(
      `${label}\n    ${bad.join("; ")}\n    output: ${result.out.trim()}`,
    );
}

expect(
  "complete lockfile passes",
  run(
    lock({
      "": { name: "root", dependencies: { a: "^1" } },
      "node_modules/a": { version: "1.0.0", dependencies: { b: "^1" } },
      "node_modules/b": { version: "1.0.0" },
    }),
  ),
  0,
  [/OK/],
);

// The #427 shape: node-gyp needs tar, the lockfile has no tar entry.
expect(
  "a missing nested dependency fails and is named",
  run(
    lock({
      "": { name: "root", dependencies: { "node-gyp": "^13" } },
      "node_modules/node-gyp": {
        version: "13.1.0",
        dependencies: { tar: "^7.5.7" },
      },
    }),
  ),
  1,
  [
    /node_modules\/node-gyp needs tar, which the lockfile does not contain/,
    /#436/,
  ],
);

expect(
  "a dependency nested under its parent is found",
  run(
    lock({
      "node_modules/a": { version: "1.0.0", dependencies: { b: "^2" } },
      "node_modules/a/node_modules/b": { version: "2.0.0" },
    }),
  ),
  0,
);

expect(
  "a dependency hoisted to an ancestor is found",
  run(
    lock({
      "node_modules/a": { version: "1.0.0", dependencies: { c: "^1" } },
      "node_modules/a/node_modules/b": {
        version: "1.0.0",
        dependencies: { c: "^1" },
      },
      "node_modules/c": { version: "1.0.0" },
    }),
  ),
  0,
);

expect(
  "a sibling's nested copy does not satisfy another package",
  run(
    lock({
      "node_modules/a": { version: "1.0.0", dependencies: { b: "^1" } },
      "node_modules/d": { version: "1.0.0" },
      "node_modules/d/node_modules/b": { version: "1.0.0" },
    }),
  ),
  1,
  [/node_modules\/a needs b/],
);

expect(
  "a scoped package is found",
  run(
    lock({
      "node_modules/a": { version: "1.0.0", dependencies: { "@s/n": "^1" } },
      "node_modules/@s/n": { version: "1.0.0" },
    }),
  ),
  0,
);
expect(
  "a missing scoped package fails",
  run(
    lock({
      "node_modules/a": { version: "1.0.0", dependencies: { "@s/n": "^1" } },
    }),
  ),
  1,
  [/needs @s\/n/],
);

expect(
  "a workspace dependency in the workspace's own node_modules is found",
  run(
    lock({
      "packages/x": { name: "x", dependencies: { z: "^1" } },
      "packages/x/node_modules/z": { version: "1.0.0" },
    }),
  ),
  0,
);
expect(
  "a workspace dependency in the root node_modules is found",
  run(
    lock({
      "packages/x": { name: "x", dependencies: { z: "^1" } },
      "node_modules/z": { version: "1.0.0" },
    }),
  ),
  0,
);
expect(
  "a missing workspace dependency fails",
  run(lock({ "packages/x": { name: "x", dependencies: { z: "^1" } } })),
  1,
  [/packages\/x needs z/],
);
expect(
  "workspace and root devDependencies are checked",
  run(
    lock({
      "": { name: "root", devDependencies: { r: "^1" } },
      "packages/x": { name: "x", devDependencies: { w: "^1" } },
    }),
  ),
  1,
  [/needs r/, /packages\/x needs w/],
);
expect(
  "devDependencies of an installed package are skipped",
  run(
    lock({
      "node_modules/a": { version: "1.0.0", devDependencies: { q: "^1" } },
    }),
  ),
  0,
);

expect(
  "an absent optional dependency passes",
  run(
    lock({
      "node_modules/a": { version: "1.0.0", optionalDependencies: { o: "^1" } },
    }),
  ),
  0,
);
expect(
  "an absent optional peer passes",
  run(
    lock({
      "node_modules/a": {
        version: "1.0.0",
        peerDependencies: { p: "^1" },
        peerDependenciesMeta: { p: { optional: true } },
      },
    }),
  ),
  0,
);
expect(
  "an absent required peer fails",
  run(
    lock({
      "node_modules/a": { version: "1.0.0", peerDependencies: { p: "^1" } },
    }),
  ),
  1,
  [/node_modules\/a needs p/],
);

expect(
  "a link entry counts as present, and its target is checked",
  run(
    lock({
      "": { name: "root", dependencies: { x: "*" } },
      "node_modules/x": { resolved: "packages/x", link: true },
      "packages/x": { name: "x", dependencies: { z: "^1" } },
      "node_modules/z": { version: "1.0.0" },
    }),
  ),
  0,
);
expect(
  "a link entry's target dependencies are checked through the link",
  run(
    lock({
      "node_modules/x": { resolved: "packages/x", link: true },
      "packages/x": { name: "x", dependencies: { z: "^1" } },
    }),
  ),
  1,
  [/packages\/x needs z/],
);

expect("a file that is not JSON exits 2", run("{ nope", { raw: true }), 2);
expect("a missing file exits 2", runFile(join(dir, "does-not-exist.json")), 2);
expect(
  "lockfileVersion 1 exits 2",
  run({ lockfileVersion: 1, dependencies: {} }),
  2,
);

expect(
  "bundled dependencies (array) are not required",
  run(
    lock({
      "node_modules/a": {
        version: "1.0.0",
        dependencies: { b: "^1", c: "^1" },
        bundleDependencies: ["b"],
      },
      "node_modules/c": { version: "1.0.0" },
    }),
  ),
  0,
);
expect(
  "bundleDependencies: true exempts all dependencies",
  run(
    lock({
      "node_modules/a": {
        version: "1.0.0",
        dependencies: { b: "^1" },
        bundleDependencies: true,
      },
    }),
  ),
  0,
);
expect(
  "an unbundled missing dependency still fails",
  run(
    lock({
      "node_modules/a": {
        version: "1.0.0",
        dependencies: { b: "^1", c: "^1" },
        bundleDependencies: ["b"],
      },
    }),
  ),
  1,
  [/needs c/],
);
expect(
  "a name also listed as optional is not required",
  run(
    lock({
      "node_modules/a": {
        version: "1.0.0",
        dependencies: { o: "^1" },
        optionalDependencies: { o: "^1" },
      },
    }),
  ),
  0,
);
expect(
  "a link whose target has no entry fails",
  run(lock({ "node_modules/x": { resolved: "packages/x", link: true } })),
  1,
  [/node_modules\/x links to packages\/x, which the lockfile does not contain/],
);
for (const [label, packages] of [
  ["null", null],
  ["an array", []],
  ["a string", "x"],
]) {
  expect(
    `packages that is ${label} exits 2`,
    run({ lockfileVersion: 3, packages }),
    2,
  );
}

rmSync(dir, { recursive: true, force: true });

if (failures.length > 0) {
  console.error(`FAIL: ${failures.length} failing, ${passed} passing\n`);
  for (const f of failures) console.error(`- ${f}\n`);
  process.exit(1);
}
console.log(`PASS: ${passed} checks`);
