// packages/frontend/vite/cspPolicy.mjs
//
// The Content-Security-Policy-Report-Only header (#161), plus a
// Reporting-Endpoints pointer and two small hardening headers, whose
// connect-src/report-uri admit the backend the app talks to. Report-only, not
// enforcing, until the collector at POST /v1/csp-reports (backend) has run
// long enough to show nothing legitimate gets blocked.
//
// One policy, two consumers:
// - vite/cspPlugin.ts writes it to dist/staticwebapp.config.json for Azure
//   Static Web Apps, from the build's VITE_BACKEND_URL and VITE_KEYCLOAK_URL;
// - serve-headers.mjs hands it to the container image's static server, from
//   the BACKEND_URL and KEYCLOAK_URL the container starts with.
//
// Plain JavaScript (types in cspPolicy.d.mts) so the image runs it with Node
// alone, no TypeScript build.

/**
 * Build the staticwebapp.config.json content for one backend origin.
 *
 * Fails loudly (throws) rather than returning a policy with a wrong or
 * missing origin, which would silently misreport what the app actually
 * contacts.
 *
 * @param {string} apiBaseUrl
 * @param {string} [keycloakUrl]
 * @returns {{ globalHeaders: Record<string, string> }}
 */
export function buildCspConfig(apiBaseUrl, keycloakUrl) {
  if (!apiBaseUrl) {
    throw new Error(
      'VITE_BACKEND_URL is required to build the Content-Security-Policy, and was empty.'
    );
  }

  let origin;
  try {
    origin = new URL(apiBaseUrl).origin;
  } catch {
    throw new Error(`VITE_BACKEND_URL is not a valid absolute URL: ${JSON.stringify(apiBaseUrl)}`);
  }

  // #163: keycloak-js talks to the realm (token, refresh) from the page.
  let keycloakOrigin = '';
  if (keycloakUrl) {
    try {
      keycloakOrigin = new URL(keycloakUrl).origin;
    } catch {
      throw new Error(
        `VITE_KEYCLOAK_URL is not a valid absolute URL: ${JSON.stringify(keycloakUrl)}`
      );
    }
  }

  const reportUri = `${origin}/v1/csp-reports`;

  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    // index.html still loads Inter from Google Fonts (a <link rel="stylesheet">
    // pointing at fonts.googleapis.com, which in turn points at
    // fonts.gstatic.com for the actual font files) — ruling on #161's "worth
    // deciding" item: keep the <link> (no visual change) rather than
    // self-host, so both origins are admitted here. Self-hosting the font
    // would remove the need for either.
    "style-src 'self' https://fonts.googleapis.com",
    // fonts.gstatic.com: the Google Fonts stylesheet above points here for
    // the actual Inter font files. data:: the bpmn-js icon font is inlined
    // into the built CSS as a data: URI (woff/truetype), not fetched.
    "font-src 'self' data: https://fonts.gstatic.com",
    // open-regels.triply.cc: logoResolver's fallback when an asset URL has
    // no version id yet. api.open-regels.triply.cc: the real, steady-state
    // logo source -- the backend's /v1/triplydb/assets normalises TriplyDB's
    // asset records to a versioned `versions[0].url` on that host, which
    // logoResolver then uses for <img src> as-is.
    "img-src 'self' data: https://open-regels.triply.cc https://api.open-regels.triply.cc",
    `connect-src 'self' ${origin}${keycloakOrigin ? ` ${keycloakOrigin}` : ''}`,
    // #163: the silent check-sso frames Keycloak, which redirects the frame to
    // the app's own /silent-check-sso.html -- so the app frames itself, and
    // only itself. Without Keycloak nothing is framed.
    ...(keycloakOrigin
      ? [`frame-src 'self' ${keycloakOrigin}`, "frame-ancestors 'self'"]
      : ["frame-ancestors 'none'"]),
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    `report-uri ${reportUri}`,
    'report-to csp',
  ].join('; ');

  return {
    globalHeaders: {
      'Content-Security-Policy-Report-Only': csp,
      'Reporting-Endpoints': `csp="${reportUri}"`,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  };
}
