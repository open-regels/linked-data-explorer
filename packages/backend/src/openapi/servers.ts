// packages/backend/src/openapi/servers.ts
//
// The stored OpenAPI documents carry a placeholder server
// (https://backend.example.invalid/<major>) so the image holds no tier
// hostname. The real `servers` is set per request, when the document is served.

import { OpenApiDocument } from './document';

// A plain host[:port]; `_` is allowed for Docker Compose service names. IPv6
// literals do not match and get the placeholder (set PUBLIC_URL for those). The
// port check is length-only (1 to 5 digits), not a range check.
const HOST = /^[A-Za-z0-9._-]+(:\d{1,5})?$/;

export interface BaseUrlRequest {
  headers: Record<string, string | string[] | undefined>;
  protocol: string;
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The origin (no trailing slash) this instance is reached at: PUBLIC_URL when
 * set, else the forwarded protocol (http or https only) or the socket's, with
 * Host. Null when Host is absent or not a plain host[:port].
 */
export function publicBaseUrl(req: BaseUrlRequest, publicUrl?: string): string | null {
  if (publicUrl) {
    return publicUrl.replace(/\/+$/, '');
  }

  const host = first(req.headers.host);
  if (host === undefined || !HOST.test(host)) {
    return null;
  }

  const forwarded = first(req.headers['x-forwarded-proto'])?.split(',')[0]?.trim().toLowerCase();
  const protocol = forwarded === 'http' || forwarded === 'https' ? forwarded : req.protocol;

  return `${protocol}://${host}`;
}

/** A copy of `doc` whose servers is this instance; `doc` itself when base is null. */
export function withServers(
  doc: OpenApiDocument,
  base: string | null,
  major: 'v1' | 'v2'
): OpenApiDocument {
  if (base === null) {
    return doc;
  }
  return { ...doc, servers: [{ url: `${base}/${major}` }] };
}
