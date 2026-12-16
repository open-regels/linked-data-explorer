#!/usr/bin/env bash
# Waits until a service answers, within a bound (#425).
#   wait-for.sh <name> <seconds> <container or -> <command…>
# Runs the command every 2 s until it succeeds. On timeout: an error naming the
# service, the last 200 lines of the container's log (unless -), exit 1.
# An early exit (below) prints the same log, so the cause shows.
# WAIT_PID, when set, names a process the wait depends on: if it has exited,
# the wait fails at once instead of at its bound.
# WAIT_CONTAINER does the same for a container: stopped means failed.
set -euo pipefail
name="$1" seconds="$2" container="$3"
shift 3
end=$((SECONDS + seconds))
logs() {
  if [ "$container" != "-" ]; then
    docker logs --tail 200 "$container" 2>&1 || true
  fi
}
while [ "$SECONDS" -lt "$end" ]; do
  if [ -n "${WAIT_PID:-}" ] && ! kill -0 "$WAIT_PID" 2>/dev/null; then
    echo "::error::$name exited before it became ready"
    logs
    exit 1
  fi
  if [ -n "${WAIT_CONTAINER:-}" ] &&
    [ "$(docker inspect -f '{{.State.Running}}' "$WAIT_CONTAINER" 2>/dev/null)" != true ]; then
    echo "::error::$name exited before it became ready"
    logs
    exit 1
  fi
  if "$@" >/dev/null 2>&1; then
    echo "$name is ready"
    exit 0
  fi
  sleep 2
done
echo "::error::$name did not become ready within $seconds s"
logs
exit 1
