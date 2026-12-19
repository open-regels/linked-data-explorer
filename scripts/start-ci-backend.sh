#!/usr/bin/env bash
# Starts this checkout's built backend for CI, outside the stack action (#460):
# the TTL editor's journeys run against the pull request's own backend, while
# the action starts only the services. It gets the settings the action gives
# its backend container: backend-env.json plus the per-run ones below, which a
# support test (packages/e2e/support/stack-action.test.ts) keeps equal to the
# action's.
#
# Run from the repository root after `npm run build` of the backend, with the
# action's services up. Env: ORIGINS (the CORS list), BACKEND_PORT,
# OPERATON_PORT. The log goes to $RUNNER_TEMP/lde-backend.log; a backend that
# stops at start-up, or is not ready within 120 s, fails with its log.
set -euo pipefail

: "${ORIGINS:?ORIGINS is required}" "${BACKEND_PORT:?BACKEND_PORT is required}"
: "${OPERATON_PORT:?OPERATON_PORT is required}" "${RUNNER_TEMP:?RUNNER_TEMP is required}"

root=$(pwd)
action="$root/.github/actions/lde-stack"
[ -f "$root/packages/backend/dist/index.js" ] || {
  echo "::error::the backend is not built: run npm run build --workspace=@linked-data-explorer/backend" >&2
  exit 1
}

while IFS='=' read -r key value; do
  export "$key=$value"
done < <(node -e 'for (const [k, v] of Object.entries(require(process.argv[1]))) console.log(`${k}=${v}`)' \
  "$root/.github/actions/lde-stack/backend-env.json")

export PORT="$BACKEND_PORT"
export CORS_ORIGIN="$ORIGINS"
export KEYCLOAK_URL=http://localhost:8080
export OPERATON_BASE_URL="http://localhost:$OPERATON_PORT/engine-rest"
export OPERATON_USERNAME=
export OPERATON_PASSWORD=
export DATABASE_URL=

log="$RUNNER_TEMP/lde-backend.log"
# From a folder without a .env, so nothing but these settings reaches it.
mkdir -p "$RUNNER_TEMP/lde-backend"
cd "$RUNNER_TEMP/lde-backend"
nohup node "$root/packages/backend/dist/index.js" > "$log" 2>&1 &
pid=$!

# A backend that exits at start-up fails the wait at once, not at 120 s.
if ! WAIT_PID=$pid "$action/wait-for.sh" "The LDE backend" 120 - \
  curl -fsS --max-time 2 "http://localhost:$BACKEND_PORT/v1/health/ready"; then
  tail -200 "$log" || true
  exit 1
fi
