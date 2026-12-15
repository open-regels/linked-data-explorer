#!/usr/bin/env bash
# Waits until a service answers, within a bound (#425).
#   wait-for.sh <name> <seconds> <container or -> <command…>
# Runs the command every 2 s until it succeeds. On timeout: an error naming the
# service, the last 200 lines of the container's log (unless -), exit 1.
set -euo pipefail
name="$1" seconds="$2" container="$3"
shift 3
end=$((SECONDS + seconds))
while [ "$SECONDS" -lt "$end" ]; do
  if "$@" >/dev/null 2>&1; then
    echo "$name is ready"
    exit 0
  fi
  sleep 2
done
echo "::error::$name did not become ready within $seconds s"
if [ "$container" != "-" ]; then
  docker logs --tail 200 "$container" 2>&1 || true
fi
exit 1
