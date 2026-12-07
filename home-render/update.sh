#!/bin/sh
# Keep the home renderer in step with GitHub: pull main and rebuild the
# container only when its files changed. Run from cron every few minutes:
#   */5 * * * * /path/to/resume_customizer/home-render/update.sh >> ~/.local/state/resume-render-update.log 2>&1
set -eu
cd "$(dirname "$0")/.."
git fetch -q origin main
old=$(git rev-parse HEAD)
new=$(git rev-parse origin/main)
[ "$old" = "$new" ] && exit 0
git merge -q --ff-only origin/main
echo "$(date -Is) updated ${old%"${old#???????}"} -> ${new%"${new#???????}"}"
if git diff --quiet "$old" "$new" -- home-render worker/render-page.mjs; then
  exit 0
fi
cd home-render
RENDER_TOKEN_PATH="${RENDER_TOKEN_PATH:-/etc/resume-render/token}" docker compose up -d --build
docker image prune -f >/dev/null
echo "$(date -Is) rebuilt resume-render"
