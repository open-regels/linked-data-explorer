#!/usr/bin/env bash
# Copies the Docker Hub images CI starts into ghcr.io/open-regels, byte for
# byte, so their digests stay the same (#459). Docker Hub refuses the hosted
# runners' anonymous pulls at times, and mirror.gcr.io fetches an image it does
# not hold (Operaton) from Docker Hub too, under its own quota.
#
# What it changes: creates or updates the packages ghcr.io/open-regels/operaton
# and ghcr.io/open-regels/postgres, tag and digest as listed below. Nothing
# else. Run it again when a pin moves (together with ronl-business-api's
# docker-compose.yml): update IMAGES, run it, then move the references in
# .github/actions/lde-stack/action.yml, scripts/smoke-backend.sh and the
# register in SECURITY-PIPELINE.md.
#
# Needs: Docker, and the GitHub CLI signed in with the write:packages scope
# (gh auth refresh -s write:packages). The token goes to a temporary Docker
# config only crane reads, removed on exit. crane copies with the digest kept,
# which `docker buildx imagetools create` does not guarantee.
#
# A first run on a new package can be refused part-way (DENIED on a
# manifest, while crane pushes several at once): run it again.
#
# New packages start private: make each public once, in the package's
# settings, or CI in other repositories cannot pull it.
#
# Usage: bash scripts/copy-ci-images.sh [--dry-run]
set -euo pipefail

CRANE=gcr.io/go-containerregistry/crane:v0.22.1@sha256:1f968817b95790bed063f71175aa6b8ff879fa17064020415f3e18bb6e6a36e1

# source (Docker Hub) | destination tag | digest both carry
IMAGES=(
  "operaton/operaton:2.1.5|ghcr.io/open-regels/operaton:2.1.5|sha256:ed5d68637e2024dee93c3de19472d3ba4e835073c7c8d66f2bd3f36c15616892"
  "postgres:16-alpine|ghcr.io/open-regels/postgres:16-alpine|sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea"
)

dry_run=false
case "${1:-}" in
  --dry-run) dry_run=true ;;
  "") ;;
  *) echo "usage: bash scripts/copy-ci-images.sh [--dry-run]" >&2; exit 2 ;;
esac

if $dry_run; then
  for entry in "${IMAGES[@]}"; do
    IFS='|' read -r src dst digest <<<"$entry"
    echo "would copy $src@$digest -> $dst (digest kept)"
  done
  exit 0
fi

user=$(gh api user -q .login)
config=$(mktemp -d)
trap 'rm -rf "$config"' EXIT
auth=$(printf '%s:%s' "$user" "$(gh auth token)" | base64 | tr -d '\n')
printf '{"auths":{"ghcr.io":{"auth":"%s"}}}\n' "$auth" >"$config/config.json"

# Docker Desktop on Windows needs the folder as a Windows path.
mount=$config
command -v cygpath >/dev/null && mount=$(cygpath -w "$config")

crane() {
  MSYS_NO_PATHCONV=1 docker run --rm -v "$mount:/docker-config:ro" -e DOCKER_CONFIG=/docker-config "$CRANE" "$@"
}

for entry in "${IMAGES[@]}"; do
  IFS='|' read -r src dst digest <<<"$entry"
  echo "copying $src@$digest -> $dst"
  crane copy "$src@$digest" "$dst"
  got=$(crane digest "$dst")
  if [ "$got" != "$digest" ]; then
    echo "error: $dst has $got, expected $digest" >&2
    exit 1
  fi
  echo "ok: $dst@$digest"
done

cat <<EOF

Done. If a package is new, make it public once (Package settings, Danger Zone,
Change visibility):
  https://github.com/orgs/open-regels/packages/container/operaton/settings
  https://github.com/orgs/open-regels/packages/container/postgres/settings
EOF
