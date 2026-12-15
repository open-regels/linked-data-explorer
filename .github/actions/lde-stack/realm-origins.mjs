// Writes the consumer's app origins into a copy of the CI realm (#425):
// every public client's redirect URIs, web origins and post-logout redirects
// become exactly those origins. Confidential clients (lde-e2e) and everything
// else stay as committed. Run as: node realm-origins.mjs <in> <out> <origins>
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Each comma-separated value must be a bare http(s) origin, as Keycloak matches them. */
function parseOrigins(list) {
  const origins = list
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (origins.length === 0)
    throw new Error("No origin given: pass at least one, http://host:port.");
  for (const value of origins) {
    let url;
    try {
      url = new URL(value);
    } catch {
      throw new Error(`Origin ${value} is not a URL; give http://host:port.`);
    }
    if (!["http:", "https:"].includes(url.protocol) || url.origin !== value) {
      throw new Error(
        `Origin ${value} is not a bare http(s) origin; give http://host:port, no path.`,
      );
    }
  }
  return origins;
}

/** A copy of `realm` whose public clients accept exactly `list`. */
export function withOrigins(realm, list) {
  const origins = parseOrigins(list);
  const redirects = origins.map((o) => `${o}/*`);
  const copy = structuredClone(realm);
  for (const client of copy.clients ?? []) {
    if (!client.publicClient) continue;
    client.redirectUris = [...redirects];
    client.webOrigins = [...origins];
    client.attributes = {
      ...client.attributes,
      "post.logout.redirect.uris": redirects.join("##"),
    };
  }
  return copy;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [input, output, list] = process.argv.slice(2);
  if (!input || !output || list === undefined) {
    console.error("usage: node realm-origins.mjs <in> <out> <origins>");
    process.exit(2);
  }
  try {
    const realm = JSON.parse(readFileSync(input, "utf8"));
    writeFileSync(output, JSON.stringify(withOrigins(realm, list), null, 2));
  } catch (err) {
    console.error(`::error::${err.message}`);
    process.exit(1);
  }
}
