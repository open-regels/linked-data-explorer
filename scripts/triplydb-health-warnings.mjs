// Warns, without ever failing the deploy, about TriplyDB endpoints that /v1/health reports down.
//
// Usage: node scripts/triplydb-health-warnings.mjs <health-url>
//
// The backend probes the TriplyDB endpoints it serves from and lists them in
// `services.triplydb.endpoints`. A TriplyDB outage is not the deploy's fault, so it
// must not block one, but it must not go unseen either: each endpoint that is down
// becomes a GitHub Actions `::warning::` and a line in the job summary
// ($GITHUB_STEP_SUMMARY). Always exits 0.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const CALL_TIMEOUT = 10_000;

/** Neutralise a value for a workflow command: `%`, CR and LF would end or split it. */
export function escapeData(value) {
  return String(value)
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A");
}

/** The endpoints reported down: [{ name, dataset, url }]; `name` is the key in the health body. */
export function downEndpoints(body) {
  const triply = body?.services?.triplydb;
  if (!triply || typeof triply !== "object") return [];
  const endpoints = triply.endpoints;
  if (endpoints && typeof endpoints === "object") {
    return Object.entries(endpoints)
      .filter(([, e]) => e && typeof e === "object" && e.status === "down")
      .map(([name, e]) => ({
        name,
        dataset: typeof e.dataset === "string" ? e.dataset : null,
        url: typeof e.url === "string" ? e.url : null,
      }));
  }
  // A build that predates the per-endpoint report only says TriplyDB as a whole is down.
  return triply.status === "down"
    ? [{ name: "default", dataset: null, url: null }]
    : [];
}

/** One human-readable line for an endpoint: `facts (dataset facts): https://...`. */
export function describe({ name, dataset, url }) {
  const label =
    dataset && dataset !== name ? `${name} (dataset ${dataset})` : name;
  return `TriplyDB endpoint ${label} is down${url ? `: ${url}` : ""}`;
}

/** The workflow commands and summary lines for a health body. */
export function report(body) {
  const down = downEndpoints(body);
  return {
    warnings: down.map(
      (e) => `::warning title=TriplyDB down::${escapeData(describe(e))}`,
    ),
    summary: down.map((e) => `- :warning: ${describe(e)}`),
  };
}

/** Appends the summary lines to the job summary file; returns why it failed, or null. */
export function writeSummary(path, lines, append = appendFileSync) {
  try {
    append(
      path,
      `### TriplyDB endpoints down\n\n${lines.join("\n")}\n\nThe deploy itself went through.\n`,
    );
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function main([url]) {
  if (!url) {
    console.log(
      "Usage: node scripts/triplydb-health-warnings.mjs <health-url>",
    );
    return 0;
  }
  let body;
  try {
    // A degraded backend answers 503 with the same body, so the status is not checked.
    body = await (
      await fetch(url, { signal: AbortSignal.timeout(CALL_TIMEOUT) })
    ).json();
  } catch {
    console.log(
      "::warning title=TriplyDB check::/v1/health gave no readable answer, TriplyDB not checked",
    );
    return 0;
  }
  const { warnings, summary } = report(body);
  if (warnings.length === 0) {
    console.log(
      `TriplyDB: ${escapeData(body?.services?.triplydb?.status ?? "unreadable")}, no endpoint down.`,
    );
    return 0;
  }
  for (const line of warnings) console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const failure = writeSummary(process.env.GITHUB_STEP_SUMMARY, summary);
    if (failure)
      console.log(
        `Job summary not written (${escapeData(failure)}); the warnings above stand.`,
      );
  }
  return 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await main(process.argv.slice(2));
}
