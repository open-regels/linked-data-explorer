#!/bin/sh
# Starts the lde-frontend image, checks what it serves and the headers it sends,
# checks that it stops promptly, and that it refuses to start without
# BACKEND_URL. Run by the image workflow against the local image and again
# against the pushed one. Follows ttl-editor's scripts/smoke-image.sh.
#
# Usage: smoke-frontend.sh <image-ref> <expected-sha>
# Env:   SMOKE_TIMEOUT  seconds to wait for the first answer (default 30)
# Needs: docker and curl on PATH. Containers lde-frontend-smoke and
#        lde-frontend-smoke-nobackend are always removed.
# Exit:  0 all checks pass; 1 a check failed; 2 bad usage.
set -u
# Git Bash on Windows rewrites container paths such as /app/dist passed to docker; a no-op elsewhere.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'

[ "$#" -eq 2 ] || {
  echo "usage: $0 <image-ref> <expected-sha>" >&2
  exit 2
}
image=$1
expected=$2
timeout=${SMOKE_TIMEOUT:-30}
case $timeout in '' | *[!0-9]*)
  echo "usage: SMOKE_TIMEOUT must be a number of seconds" >&2
  exit 2
  ;;
esac

name=lde-frontend-smoke
name2=lde-frontend-smoke-nobackend
# 18080 is ttl-editor's smoke, 18081 lde-backend's.
base=http://127.0.0.1:18082
trap 'docker rm -f "$name" "$name2" >/dev/null 2>&1' EXIT
trap 'exit 1' INT TERM HUP

failed=0
fail() {
  echo "FAIL: $1" >&2
  failed=1
}
status() { curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$base$1"; }
# The value of one response header, case-insensitive name, without the CR.
header() {
  curl -s -D - -o /dev/null --max-time 5 "$base$1" | tr -d '\r' |
    awk -v n="$2" 'BEGIN { n = tolower(n) ":" } tolower($1) == n { sub(/^[^:]*: */, ""); print }'
}

docker rm -f "$name" "$name2" >/dev/null 2>&1
docker run -d --name "$name" -p 127.0.0.1:18082:8080 \
  -e BACKEND_URL=https://backend.smoke.invalid \
  -e KEYCLOAK_URL=https://keycloak.smoke.invalid \
  -e CPSV_EDITOR_URL=https://editor.smoke.invalid \
  -e OPERATON_URL=https://operaton.smoke.invalid \
  "$image" >/dev/null || exit 1

deadline=$(($(date +%s) + timeout))
body=
while :; do
  if body=$(curl -sf --max-time 5 "$base/"); then
    break
  fi
  body=
  [ "$(date +%s)" -lt "$deadline" ] || break
  sleep 1
done
if [ -z "$body" ]; then
  echo "FAIL: no answer from / within ${timeout}s" >&2
  docker logs "$name" >&2
  exit 1
fi

config=$(curl -sf --max-time 5 "$base/config.js")
for pair in '"backendUrl":"https://backend.smoke.invalid"' \
  '"keycloakUrl":"https://keycloak.smoke.invalid"' \
  '"cpsvEditorUrl":"https://editor.smoke.invalid"' \
  '"operatonUrl":"https://operaton.smoke.invalid"'; do
  printf '%s' "$config" | grep -qF "$pair" || fail "/config.js does not hold $pair"
done

for path in / /some/route; do
  code=$(status "$path")
  [ "$code" = 200 ] || fail "$path answered $code, expected 200"
  curl -s --max-time 5 "$base$path" | grep -q '<div id="root">' ||
    fail "$path does not contain <div id=\"root\">"
done

code=$(status /assets/does-not-exist.js)
[ "$code" = 404 ] || fail "/assets/does-not-exist.js answered $code, expected 404"

for path in /auth-callback.html /silent-check-sso.html; do
  code=$(status "$path")
  [ "$code" = 200 ] || fail "$path answered $code, expected 200"
done

# Azure Static Web Apps' file is not shipped: the server sends the policy itself.
code=$(status /staticwebapp.config.json)
[ "$code" = 404 ] || fail "/staticwebapp.config.json answered $code, expected 404"

csp=$(header / Content-Security-Policy-Report-Only)
case $csp in
  *"connect-src 'self' https://backend.smoke.invalid https://keycloak.smoke.invalid"*) ;;
  *) fail "Content-Security-Policy-Report-Only does not admit the configured backend and Keycloak: '$csp'" ;;
esac

asset=$(printf '%s' "$body" | sed -n 's/.*src="\(\/assets\/[^"]*\.js\)".*/\1/p' | head -n 1)
if [ -z "$asset" ]; then
  fail 'index.html names no /assets/*.js script'
else
  cache=$(header "$asset" Cache-Control)
  [ "$cache" = 'public, max-age=31536000, immutable' ] ||
    fail "$asset has Cache-Control '$cache', expected immutable"
fi

docker exec "$name" grep -rl "$expected" /app/dist/assets >/dev/null ||
  fail "the build id $expected is not in /app/dist/assets"

# docker stop sends SIGTERM and waits 10 s before SIGKILL: the server must not need it.
start=$(date +%s)
docker stop "$name" >/dev/null || fail 'docker stop failed'
[ $(($(date +%s) - start)) -lt 5 ] || fail 'docker stop took 5 s or more'
[ "$(docker inspect -f '{{.State.ExitCode}}' "$name")" = 0 ] ||
  fail "the image exited $(docker inspect -f '{{.State.ExitCode}}' "$name") on docker stop, expected 0"

# Without BACKEND_URL the container must refuse to start, naming the setting. The
# other required settings are given, so BACKEND_URL is the only one missing.
docker run -d --name "$name2" \
  -e KEYCLOAK_URL=https://keycloak.smoke.invalid \
  -e CPSV_EDITOR_URL=https://editor.smoke.invalid \
  -e OPERATON_URL=https://operaton.smoke.invalid \
  "$image" >/dev/null || fail 'could not start the image without BACKEND_URL'
deadline=$(($(date +%s) + 15))
while [ "$(docker inspect -f '{{.State.Running}}' "$name2" 2>/dev/null)" = true ] &&
  [ "$(date +%s)" -lt "$deadline" ]; do
  sleep 1
done
if [ "$(docker inspect -f '{{.State.Running}}' "$name2" 2>/dev/null)" = true ]; then
  fail 'the image kept running without BACKEND_URL'
else
  [ "$(docker inspect -f '{{.State.ExitCode}}' "$name2")" != 0 ] || fail 'the image exited 0 without BACKEND_URL'
  # The one problem reported is the missing BACKEND_URL.
  log=$(docker logs "$name2" 2>&1)
  [ "$log" = 'BACKEND_URL is required but not set' ] ||
    fail "the log does not name BACKEND_URL as the only problem: '$log'"
fi

[ "$failed" = 0 ] || exit 1
echo ok
