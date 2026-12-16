#!/bin/sh
# Starts the lde-backend image against a throwaway Postgres and checks what it
# serves: readiness, the build identity, the libxmljs2 native binding, and the
# OpenAPI servers. Run by the image workflow against the local image and again
# against the pushed one.
#
# Usage: smoke-backend.sh <image-ref> <expected-sha> <expected-version>
# Env:   SMOKE_TIMEOUT  seconds to wait for readiness (default 90)
# Needs: docker, curl and jq on PATH. Containers lde-backend-smoke and
#        lde-backend-smoke-db, and network lde-backend-smoke, are always removed.
# Exit:  0 all checks pass; 1 a check failed; 2 bad usage.
set -u
# Git Bash on Windows rewrites container paths passed to docker; a no-op elsewhere.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'

[ "$#" -eq 3 ] || {
  echo "usage: $0 <image-ref> <expected-sha> <expected-version>" >&2
  exit 2
}
image=$1
expected=$2
version=$3
timeout=${SMOKE_TIMEOUT:-90}
case $timeout in '' | *[!0-9]*)
  echo "usage: SMOKE_TIMEOUT must be a number of seconds" >&2
  exit 2
  ;;
esac

name=lde-backend-smoke
db=lde-backend-smoke-db
net=lde-backend-smoke
base=http://127.0.0.1:18081
# Docker Hub's image, copied to GHCR with the same digest (#459, scripts/copy-ci-images.sh).
postgres=ghcr.io/open-regels/postgres:16-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea
cleanup() {
  docker rm -f "$name" "$db" >/dev/null 2>&1
  docker network rm "$net" >/dev/null 2>&1
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP

failed=0
fail() {
  echo "FAIL: $1" >&2
  failed=1
}

cleanup
docker network create "$net" >/dev/null || exit 1
docker run -d --name "$db" --network "$net" \
  -e POSTGRES_USER=smoke -e POSTGRES_PASSWORD=smoke -e POSTGRES_DB=smoke \
  "$postgres" >/dev/null || exit 1

# -h: the entrypoint's first, socket-only server would answer before the real
# one listens on TCP.
deadline=$(($(date +%s) + 60))
until docker exec "$db" pg_isready -h 127.0.0.1 -U smoke -d smoke >/dev/null 2>&1; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "FAIL: the database did not come up within 60s" >&2
    docker logs "$db" >&2
    exit 1
  fi
  sleep 1
done

docker run -d --name "$name" --network "$net" -p 127.0.0.1:18081:8080 \
  -e DATABASE_URL="postgres://smoke:smoke@$db:5432/smoke" \
  -e TRIPLYDB_ENDPOINT=https://triplydb.smoke.invalid/smoke/smoke/sparql \
  -e OPERATON_BASE_URL=https://operaton.smoke.invalid/engine-rest \
  -e OPERATON_USERNAME=smoke \
  -e OPERATON_PASSWORD=smoke \
  -e KEYCLOAK_URL=https://keycloak.smoke.invalid \
  "$image" >/dev/null || exit 1

deadline=$(($(date +%s) + timeout))
until [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$base/v1/health/ready")" = 200 ]; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "FAIL: /v1/health/ready did not answer 200 within ${timeout}s" >&2
    docker logs "$name" >&2
    exit 1
  fi
  sleep 1
done

# No -f: the upstreams are .invalid hosts, so /v1/health answers 503 with its body.
health=$(curl -s --max-time 5 "$base/v1/health") || health='{}'
got=$(printf '%s' "$health" | jq -r '.build.sha // ""')
[ "$got" = "$expected" ] || fail "/v1/health reports build.sha '$got', expected '$expected'"
got=$(printf '%s' "$health" | jq -r '.version // ""')
[ "$got" = "$version" ] || fail "/v1/health reports version '$got', expected '$version'"

# The libxmljs2 native binding must load in the image: validating a DMN needs it.
# Same probe, same pass condition as the native-binding step of azure-backend-acc.yml.
probe_dmn='<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/"
             id="deployProbe" name="deployProbe"
             namespace="http://open-regels.nl/deploy-probe">
  <decision id="probe" name="probe">
    <decisionTable id="probeTable" hitPolicy="UNIQUE">
      <input id="probeIn">
        <inputExpression id="probeInExpr" typeRef="number"><text>x</text></inputExpression>
      </input>
      <output id="probeOut" typeRef="string"/>
      <rule id="probeRule">
        <inputEntry id="probeInEntry"><text>&gt; 0</text></inputEntry>
        <outputEntry id="probeOutEntry"><text>"ok"</text></outputEntry>
      </rule>
    </decisionTable>
  </decision>
</definitions>'
native_body=$(printf '%s' "$probe_dmn" | jq -Rs '{content: .}' |
  curl -s -m 20 -X POST "$base/v1/dmns/validate" -H 'Content-Type: application/json' --data-binary @-) || native_body=
if ! printf '%s' "$native_body" | jq -e '.data.layers.base' >/dev/null 2>&1; then
  fail "/v1/dmns/validate did not return a base layer: $(printf '%s' "$native_body" | head -c 300)"
else
  native_error=$(printf '%s' "$native_body" |
    jq -r '[.data.layers.base.issues[]? | select((.message // "") | test("NODE_MODULE_VERSION|was compiled against"))] | .[0].message // ""')
  [ -z "$native_error" ] || fail "the libxmljs2 native binding does not load: $native_error"
fi

# Without PUBLIC_URL the served servers come from the request's own host.
got=$(curl -sf --max-time 5 "$base/v1/openapi.json" | jq -r '.servers[0].url // ""')
[ "$got" = "$base/v1" ] || fail "/v1/openapi.json servers[0].url is '$got', expected '$base/v1'"

[ "$failed" = 0 ] || exit 1
echo ok
