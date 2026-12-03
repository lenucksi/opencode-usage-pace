#!/usr/bin/env bash

# release.sh - bump the version, commit it, and let GitHub Actions publish.
#
#   ./release.sh [--patch|--minor|--major] [--dry-run] [--yes] [--skip-gate]
#
# The gate runs on the exact tree that will be tagged. The tag (`vX`) and the npm staging happen in
# .github/workflows/release.yml, which only acts when package.json changed and no tag for the version exists.

set -euo pipefail

BUMP="patch"
DRY_RUN=false
SKIP_CONFIRM=false
SKIP_GATE=false
BRANCH="master"
REMOTE="origin"

usage() {
  grep '^# ' "$0" | cut -c 3-
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --patch) BUMP="patch"; shift ;;
    --minor) BUMP="minor"; shift ;;
    --major) BUMP="major"; shift ;;
    --dry-run) DRY_RUN=true; shift ;;
    --yes|-y) SKIP_CONFIRM=true; shift ;;
    --skip-gate) SKIP_GATE=true; shift ;;
    --help|-h) usage; exit 0 ;;
    *) echo "unknown option: $1" >&2; usage; exit 1 ;;
  esac
done

command -v bun >/dev/null || { echo "bun is required" >&2; exit 1; }
command -v git >/dev/null || { echo "git is required" >&2; exit 1; }

if [ -n "$(git status --porcelain)" ]; then
  echo "working tree is not clean; commit or stash first" >&2
  exit 1
fi

current=$(bun -e 'import pkg from "./package.json"; console.log(pkg.version)')
echo "current version: v$current"

if [ "$SKIP_GATE" = true ]; then
  echo "skipping the gate at your request"
elif [ "$DRY_RUN" = true ]; then
  echo "[dry-run] would run: bun run gate"
else
  bun run gate
fi

if [ "$DRY_RUN" = true ]; then
  echo "[dry-run] would run: bun pm version $BUMP --no-git-tag-version"
  next="x.y.z"
else
  next=$(bun pm version "$BUMP" --no-git-tag-version)
  next=${next#v}
  git add package.json
  git commit -m "chore: release $next"
fi

branch=$(git rev-parse --abbrev-ref HEAD)
if [ "$branch" != "$BRANCH" ]; then
  echo "warning: on '$branch', not '$BRANCH'; the release workflow only runs for $BRANCH" >&2
fi

if [ "$DRY_RUN" = true ]; then
  echo "[dry-run] would prompt, then: git push $REMOTE $branch"
  exit 0
fi

if [ "$SKIP_CONFIRM" = false ]; then
  read -r -p "push v$next to $REMOTE/$branch and let the workflow stage it? [Y/n] " reply
  if [[ ! $reply =~ ^[Yy]$ ]]; then
    echo "cancelled; package.json stays bumped (git reset --hard HEAD^ to undo)"
    exit 0
  fi
fi

git push "$REMOTE" "$branch"
echo "pushed v$next; .github/workflows/release.yml stages it, then approve with:"
echo "  npm stage list && npm stage approve <stage-id>"
