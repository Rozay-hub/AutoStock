#!/bin/bash
# Runs AutoStock against a throwaway database and API on this Mac.
# Nothing in this mode reaches the live Railway server or the shop's real records.
export PATH="$HOME/.homebrew/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh"
cd "$(dirname "$0")" || exit 1
REPO="$(pwd)"
fail() { echo "$1"; read -r -p "Press Enter to close."; exit 1; }

command -v npm >/dev/null 2>&1 || fail "Node.js isn't installed. Install it from https://nodejs.org and open this file again."
[ -d node_modules/electron ] || { echo "Installing packages..."; npm install || fail "Install failed."; }

echo "Building shared packages and the API..."
npm run build:packages >/dev/null || fail "Shared package build failed."
npm run build -w apps/api >/dev/null || fail "API build failed."

if [ ! -d tools/local-backend/node_modules ]; then
  echo "Installing the local test database (first run only)..."
  (cd tools/local-backend && npm install --no-audit --no-fund) || fail "Local database install failed."
fi

lsof -ti tcp:5173 tcp:3100 | xargs kill 2>/dev/null
echo "Starting local test database and API..."
node tools/local-backend/start.mjs > tools/local-backend/backend.log 2>&1 &
BACKEND_PID=$!
trap 'kill $BACKEND_PID 2>/dev/null' EXIT

for i in $(seq 1 60); do
  curl -sf http://localhost:3100/health >/dev/null && break
  sleep 1
done
curl -sf http://localhost:3100/health >/dev/null || { tail -30 tools/local-backend/backend.log; fail "Local API didn't start (details above)."; }
echo "Local API ready on http://localhost:3100"

cd apps/desktop || exit 1
npm run electron:compile || fail "Compile failed."
export AUTOSTOCK_API_URL="http://localhost:3100"
echo "Opening AutoStock in TEST mode. Close this window to stop everything."
npx concurrently -k -n main,ui,app \
  "tsc -p tsconfig.electron.json --watch --preserveWatchOutput" \
  "vite --port 5173 --strictPort" \
  "wait-on http://localhost:5173 && electron-forge start"
