#!/bin/sh
# Keep the home renderer in step with GitHub: pull main and rebuild the
# container only when its files changed since the last successful build.
# A failed build is retried on the next run. Run from cron every few minutes:
#   */5 * * * * /path/to/resume_customizer/home-render/update.sh >> ~/.local/state/resume-render-update.log 2>&1
set -eu
cd "$(dirname "$0")/.."
state="${XDG_STATE_HOME:-$HOME/.local/state}/resume-render-built"
git fetch -q origin main
if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  git merge -q --ff-only origin/main
  echo "$(date -Is) pulled $(git rev-parse --short HEAD)"
fi
head=$(git rev-parse HEAD)
built=$(cat "$state" 2>/dev/null || true)
[ "$built" = "$head" ] && exit 0
if [ -n "$built" ] && git cat-file -e "$built" 2>/dev/null \
  && git diff --quiet "$built" "$head" -- home-render worker/render-page.mjs; then
  echo "$head" > "$state"
  exit 0
fi
cd home-render
RENDER_TOKEN_PATH="${RENDER_TOKEN_PATH:-/etc/resume-render/token}" docker compose up -d --build
docker image prune -f >/dev/null
mkdir -p "$(dirname "$state")"
echo "$head" > "$state"
echo "$(date -Is) rebuilt resume-render at $(git rev-parse --short HEAD)"
