// Writes the realm the stack action's Keycloak imports (#425). The CI realm as
// committed or, with --base, a consumer's realm with the CI realm's clients,
// realm roles and users added (RBA #265). Then the consumer's app origins: every
// public client's redirect URIs, web origins and post-logout redirects become
// exactly those origins; confidential clients and everything else stay.
// Run as: node realm-origins.mjs [--base <consumer realm>] <ci realm> <out> <origins>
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

/** The names in `list` that are also in `taken`. */
function clashes(list, taken) {
  const have = new Set(taken);
  return list.filter((name) => have.has(name));
}

/**
 * A copy of the consumer's realm `base` with the CI realm's clients, realm
 * roles and users added, each added client carrying `mappers`. A consumer
 * realm may define its own client scopes, and Keycloak then creates none of
 * its defaults: the mappers keep realm_access.roles, preferred_username and
 * name in LDE's tokens. Throws when `base` is not the realm ronl, or already
 * has a client, realm role or user the CI realm adds.
 */
export function withLdeParts(base, ci, mappers) {
  if (base?.realm !== "ronl") {
    throw new Error(
      `The consumer's realm is "${base?.realm ?? ""}"; the stack's Keycloak serves realm ronl.`,
    );
  }
  const copy = structuredClone(base);
  const clients = (ci.clients ?? []).map((c) => ({
    ...structuredClone(c),
    protocolMappers: structuredClone(mappers),
  }));
  const roles = structuredClone(ci.roles?.realm ?? []);
  const users = structuredClone(ci.users ?? []);

  const taken = [
    ...clashes(
      clients.map((c) => c.clientId),
      (copy.clients ?? []).map((c) => c.clientId),
    ).map((n) => `client ${n}`),
    ...clashes(
      roles.map((r) => r.name),
      (copy.roles?.realm ?? []).map((r) => r.name),
    ).map((n) => `realm role ${n}`),
    ...clashes(
      users.map((u) => u.username),
      (copy.users ?? []).map((u) => u.username),
    ).map((n) => `user ${n}`),
  ];
  if (taken.length > 0) {
    throw new Error(
      `The consumer's realm already has ${taken.join(", ")}, which the stack adds; remove them from it.`,
    );
  }

  copy.clients = [...(copy.clients ?? []), ...clients];
  copy.roles = {
    ...copy.roles,
    realm: [...(copy.roles?.realm ?? []), ...roles],
  };
  copy.users = [...(copy.users ?? []), ...users];
  return copy;
}

/** JSON from `file`, or an error naming the file. */
function readJson(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new Error(`Cannot read the realm file ${file}.`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`The realm file ${file} is not JSON.`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  let base;
  if (args[0] === "--base") {
    base = args[1];
    args.splice(0, 2);
  }
  const [input, output, list] = args;
  if (!input || !output || list === undefined || base === "") {
    console.error(
      "usage: node realm-origins.mjs [--base <consumer realm>] <ci realm> <out> <origins>",
    );
    process.exit(2);
  }
  try {
    const ci = readJson(input);
    const realm =
      base === undefined
        ? ci
        : withLdeParts(
            readJson(base),
            ci,
            readJson(new URL("./client-mappers.json", import.meta.url)).mappers,
          );
    writeFileSync(output, JSON.stringify(withOrigins(realm, list), null, 2));
  } catch (err) {
    console.error(`::error::${err.message}`);
    process.exit(1);
  }
}
