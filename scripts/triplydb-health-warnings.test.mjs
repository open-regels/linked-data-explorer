// Run with: node scripts/triplydb-health-warnings.test.mjs
import assert from "node:assert/strict";

import {
  describe,
  downEndpoints,
  escapeData,
  report,
  writeSummary,
} from "./triplydb-health-warnings.mjs";

const ep = (status, extra = {}) => ({
  status,
  latency: 0,
  url: "https://t.example/sparql",
  ...extra,
});

// All up: nothing to say.
assert.deepEqual(
  downEndpoints({
    services: { triplydb: { status: "up", endpoints: { default: ep("up") } } },
  }),
  [],
);

// Only the endpoints that are down.
const body = {
  services: {
    triplydb: {
      status: "down",
      endpoints: {
        dmnDiscovery: ep("up", { dataset: "DMN-discovery" }),
        ronl: ep("down", {
          dataset: "RONL",
          url: "https://t.example/ronl/sparql",
        }),
        facts: ep("down", { dataset: "facts" }),
      },
    },
  },
};
assert.deepEqual(
  downEndpoints(body).map((e) => e.name),
  ["ronl", "facts"],
);
const { warnings, summary } = report(body);
assert.equal(warnings.length, 2);
assert.match(
  warnings[0],
  /^::warning title=TriplyDB down::TriplyDB endpoint ronl \(dataset RONL\) is down: https:\/\/t\.example\/ronl\/sparql$/,
);
assert.match(
  summary[1],
  /^- :warning: TriplyDB endpoint facts is down: https:\/\/t\.example\/sparql$/,
);

// A build that predates the per-endpoint report.
assert.deepEqual(
  downEndpoints({ services: { triplydb: { status: "down" } } }),
  [{ name: "default", dataset: null, url: null }],
);
assert.equal(
  describe({ name: "default", dataset: null, url: null }),
  "TriplyDB endpoint default is down",
);
assert.deepEqual(
  downEndpoints({ services: { triplydb: { status: "up" } } }),
  [],
);

// Unreadable or unexpected bodies never throw.
for (const bad of [
  undefined,
  null,
  "",
  "html",
  42,
  [],
  {},
  { services: {} },
  { services: { triplydb: { endpoints: [null, 1] } } },
]) {
  assert.deepEqual(downEndpoints(bad), []);
}

// Values cannot end or split a workflow command.
assert.equal(escapeData("a%b\r\nc"), "a%25b%0D%0Ac");
assert.ok(
  !report({
    services: {
      triplydb: { endpoints: { x: ep("down", { url: "u\n::error::boom" }) } },
    },
  }).warnings[0].includes("\n"),
);

// A job summary that cannot be written is reported, never thrown (it must not fail a deploy).
const written = [];
assert.equal(
  writeSummary("s.md", ["- a"], (path, text) => written.push([path, text])),
  null,
);
assert.match(written[0][1], /### TriplyDB endpoints down\n\n- a\n/);
assert.equal(
  writeSummary("s.md", ["- a"], () => {
    throw new Error("EACCES: denied");
  }),
  "EACCES: denied",
);
assert.equal(
  writeSummary("s.md", [], () => {
    throw "odd";
  }),
  "odd",
);

console.log("triplydb-health-warnings: ok");
