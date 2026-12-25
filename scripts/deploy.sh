#!/usr/bin/env bash
# Deploys master on the production server: run it there, in /opt/dalimil
# (docs/deployment.md). Schema changes are not applied here – run the new
# files of docs/sql/ against the database BEFORE deploying the code that
# reads them.
set -euo pipefail

APP_DIR="/opt/dalimil"
PORT=3008
cd "$APP_DIR"

# One deploy at a time: two would overwrite each other's node_modules and .next.
exec 9>/var/lock/dalimil-deploy.lock
if ! flock -n 9; then
  echo "Another deploy is running." >&2
  exit 1
fi

echo "=== Updating code ==="
git pull --ff-only origin master

echo "=== Installing dependencies ==="
HUSKY=0 yarn install --immutable

echo "=== Building ==="
yarn build

echo "=== Restarting ==="
# 9>&-: the PM2 daemon outlives the deploy and must not inherit the lock.
if pm2 describe dalimil >/dev/null 2>&1; then
  pm2 reload ecosystem.config.cjs --update-env 9>&-
else
  pm2 start ecosystem.config.cjs 9>&-
fi
pm2 save 9>&-

echo "=== Health check ==="
for _ in $(seq 1 30); do
  if curl -sf -o /dev/null "http://127.0.0.1:$PORT/login"; then
    echo "Deployed $(git rev-parse --short HEAD)."
    exit 0
  fi
  sleep 2
done
echo "The app does not answer on port $PORT – see: pm2 logs dalimil" >&2
exit 1
