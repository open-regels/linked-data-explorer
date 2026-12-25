# Linked Data Explorer frontend container image: the built app plus a small
# static server that writes config.js from the environment at start-up and
# sends the Content-Security-Policy for the backend and Keycloak it was given,
# so one image serves every organisation. linux/amd64 only. Build context: the
# repository root. Built by .github/workflows/images.yml.
#   docker build -f packages/frontend/Dockerfile -t lde-frontend:local .

# ---- build ------------------------------------------------------------------
FROM node:24.23.0-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
WORKDIR /src

# npm ci with workspaces needs every workspace manifest the lockfile names.
# Install scripts are not needed: nothing the frontend build uses compiles.
COPY package.json package-lock.json ./
COPY packages/backend/package.json ./packages/backend/
COPY packages/dso-map-site/package.json ./packages/dso-map-site/
COPY packages/e2e/package.json ./packages/e2e/
COPY packages/frontend/package.json ./packages/frontend/
RUN npm ci --ignore-scripts

# The frontend, and the one file outside it that the bundle imports
# (DsoExplorer/QualityProfileTab.tsx renders the dossier with it). The
# committed .env.* files stay out (.dockerignore).
COPY scripts/dossier-render.mjs ./scripts/
COPY packages/frontend ./packages/frontend

# Placeholders only: the real values arrive at start-up through config.js. The
# .invalid TLD never resolves, so a leaked placeholder fails loudly.
ENV VITE_BACKEND_URL=https://backend.invalid \
    VITE_KEYCLOAK_URL=https://keycloak.invalid \
    VITE_CPSV_EDITOR_URL=https://editor.invalid \
    VITE_OPERATON_URL=https://operaton.invalid
ARG VITE_BUILD_SHA=unknown
ARG VITE_BUILD_RUN=0
ENV VITE_BUILD_SHA=$VITE_BUILD_SHA \
    VITE_BUILD_RUN=$VITE_BUILD_RUN

RUN npm run build --workspace=@linked-data-explorer/frontend

WORKDIR /src/packages/frontend
# The build must carry the placeholders and none of our own hostnames.
RUN node scripts/runtime-config.mjs --check-dist dist --app runtime-config.json \
    --expect backendUrl=https://backend.invalid \
    --expect keycloakUrl=https://keycloak.invalid \
    --expect cpsvEditorUrl=https://editor.invalid \
    --expect operatonUrl=https://operaton.invalid \
    --forbid acc.backend.linkeddata.open-regels.nl,backend.linkeddata.open-regels.nl,acc.keycloak.open-regels.nl,keycloak.open-regels.nl,acc.cpsv-editor.open-regels.nl,cpsv-editor.open-regels.nl,acc.operaton.open-regels.nl,operaton.open-regels.nl
# Azure Static Web Apps' file, written by vite/cspPlugin.ts for the placeholder
# backend. The image sends the policy itself (serve-headers.mjs), so it goes.
RUN rm dist/staticwebapp.config.json

# ---- run --------------------------------------------------------------------
FROM node:24.23.0-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
ARG VERSION_LABEL=unknown
ARG REVISION=unknown

LABEL org.opencontainers.image.title="lde-frontend" \
      org.opencontainers.image.version="${VERSION_LABEL}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.source="https://github.com/open-regels/linked-data-explorer" \
      org.opencontainers.image.licenses="EUPL-1.2"

WORKDIR /app
# config.js is rewritten at start-up, so dist must belong to the node user.
COPY --from=build --chown=node:node /src/packages/frontend/dist ./dist
# The server, its settings file and the headers module stay root-owned:
# read-only to the runtime user. serve-headers.mjs imports ./vite/cspPolicy.mjs.
COPY --from=build /src/packages/frontend/scripts/serve.mjs \
     /src/packages/frontend/scripts/runtime-config.mjs \
     /src/packages/frontend/runtime-config.json \
     /src/packages/frontend/serve-headers.mjs ./
COPY --from=build /src/packages/frontend/vite/cspPolicy.mjs ./vite/

USER node
# serve.mjs takes its port from --port only, not from PORT: 8080 is fixed here.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node","-e","fetch('http://127.0.0.1:8080/config.js').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENV NODE_ENV=production
EXPOSE 8080
CMD ["node", "serve.mjs", "--root", "dist", "--app", "runtime-config.json", "--headers", "serve-headers.mjs"]
