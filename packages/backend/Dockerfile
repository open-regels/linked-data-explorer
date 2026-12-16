# Linked Data Explorer backend container image. linux/amd64 only. Build context:
# the repository root. Built by .github/workflows/images.yml.
#   docker build -f packages/backend/Dockerfile -t lde-backend:local .

# ---- build ------------------------------------------------------------------
FROM node:24.23.0-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
WORKDIR /src

# libxmljs2 publishes a prebuilt binding for glibc 2.38 or newer; this image is
# Debian 12 (glibc 2.36), so install falls back to compiling it with node-gyp.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*

# npm ci with workspaces needs every workspace manifest the lockfile names.
COPY package.json package-lock.json ./
COPY scripts/write-deps-marker.mjs ./scripts/
COPY packages/backend/package.json ./packages/backend/
COPY packages/dso-map-site/package.json ./packages/dso-map-site/
COPY packages/e2e/package.json ./packages/e2e/
COPY packages/frontend/package.json ./packages/frontend/
# Install scripts stay on: libxmljs2 compiles its binding in one. node-gyp 13 with
# the lockfile's tar 8 cannot unpack the Node headers it downloads ("extract
# needs input or file"), so it is pointed at the headers the base image ships.
RUN npm_config_nodedir=/usr/local npm ci

COPY packages/backend ./packages/backend
# Generates openapi/openapi.json and openapi.v2.json, then compiles.
RUN npm run build --workspace=@linked-data-explorer/backend

# Production dependencies only, in a directory of their own, staged as the Azure
# deploy package stages them (azure-backend-acc.yml): the root manifest, the
# lockfile and the backend's manifest alone. With the frontend's manifest present
# npm also installs four frontend packages.
WORKDIR /prod
RUN mkdir -p scripts packages/backend \
 && cp /src/package.json /src/package-lock.json ./ \
 && cp /src/scripts/write-deps-marker.mjs scripts/ \
 && cp /src/packages/backend/package.json packages/backend/
# Install scripts are skipped here (the root postinstall is not needed): the
# binding compiled above is copied in rather than compiled a second time.
RUN npm ci --omit=dev --ignore-scripts --workspace=@linked-data-explorer/backend \
 && if [ -d packages/backend/node_modules ] && [ -n "$(find packages/backend/node_modules -mindepth 1 -maxdepth 1 ! -name '.*')" ]; then \
      echo "Backend production dependencies installed un-hoisted; copying node_modules would drop them:" >&2; \
      find packages/backend/node_modules -mindepth 1 -maxdepth 1 ! -name '.*' >&2; exit 1; \
    fi \
 && rm -rf node_modules/@linked-data-explorer \
 && cp -r /src/node_modules/libxmljs2/build node_modules/libxmljs2/build \
 && test -s node_modules/libxmljs2/build/Release/xmljs.node \
 && echo "Production dependencies: $(ls node_modules | wc -l) top-level entries"

ARG BUILD_SHA=unknown
ARG BUILD_RUN=0
ARG BUILD_RUN_ID=0
WORKDIR /src/packages/backend
# Same file, same shape as the deploy package's: /v1/health's `build` block.
ENV BUILD_SHA=$BUILD_SHA BUILD_RUN=$BUILD_RUN BUILD_RUN_ID=$BUILD_RUN_ID
RUN node -e "require('fs').writeFileSync('build-info.json', JSON.stringify({sha: process.env.BUILD_SHA, run: process.env.BUILD_RUN, runId: process.env.BUILD_RUN_ID}))" \
 && cat build-info.json && echo

# Assemble the runtime tree and check it, as the deploy package does.
RUN mkdir /app && cp -r dist package.json build-info.json shapes config /app/ \
 && mkdir /app/openapi \
 && cp openapi/openapi.json openapi/openapi.v2.json /app/openapi/ \
 && cp -r /prod/node_modules /app/node_modules \
 && cd /app \
 && for f in shapes/cpsv-ap/3.2.0/cpsv-ap-SHACL.ttl shapes/cprmv/0.4.1/cprmv.shacl.ttl config/dso-map-activities.json config/dso-authorities.json openapi/openapi.json openapi/openapi.v2.json; do \
      [ -s "$f" ] || { echo "Missing file: $f" >&2; exit 1; }; \
    done \
 && ls shapes/ronl/*.ttl >/dev/null \
 && { grep -rlE 'acc\.backend\.linkeddata\.open-regels\.nl|backend\.linkeddata\.open-regels\.nl|acc\.keycloak\.open-regels\.nl|keycloak\.open-regels\.nl|acc\.cpsv-editor\.open-regels\.nl|cpsv-editor\.open-regels\.nl' dist openapi config shapes; [ $? -eq 1 ] || { echo "A forbidden hostname is in the files above (or grep failed)" >&2; exit 1; }; }

# ---- run --------------------------------------------------------------------
FROM node:24.23.0-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
ARG VERSION_LABEL=unknown
ARG REVISION=unknown

LABEL org.opencontainers.image.title="lde-backend" \
      org.opencontainers.image.version="${VERSION_LABEL}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.source="https://github.com/open-regels/linked-data-explorer" \
      org.opencontainers.image.licenses="EUPL-1.2"

# The application tree stays root-owned: read-only to the runtime user. The one
# exception is logs/, which the logger creates relative to the working directory
# and writes to (src/utils/logger.ts).
COPY --from=build /app /app
WORKDIR /app
RUN mkdir logs && chown node:node logs

USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node","-e","fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/v1/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0
EXPOSE 8080
CMD ["node", "dist/index.js"]
