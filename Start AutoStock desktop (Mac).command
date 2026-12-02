#!/bin/bash
# Starts the AutoStock desktop app in dev mode on a Mac.
# The npm "dev" script uses PowerShell (Windows only), so this runs the same three processes directly.
export PATH="$HOME/.homebrew/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh"
cd "$(dirname "$0")" || exit 1

if ! command -v npm >/dev/null 2>&1; then
  echo "Node.js isn't installed (npm not found). Install it from https://nodejs.org, then open this file again."
  read -r -p "Press Enter to close."; exit 1
fi
echo "Node $(node -v), npm $(npm -v)"

# Install when packages are missing, or when an update changed the package list since the last install.
if [ ! -d node_modules/@fontsource/ibm-plex-sans ] || [ ! -d node_modules/electron ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  echo "Installing packages. The first time takes a few minutes..."
  npm install || { read -r -p "Install failed. Press Enter to close."; exit 1; }
fi

echo "Building shared packages..."
npm run build:packages || { read -r -p "Build failed. Press Enter to close."; exit 1; }

cd apps/desktop || exit 1
lsof -ti tcp:5173 | xargs kill -9 2>/dev/null
npm run electron:compile || { read -r -p "Compile failed. Press Enter to close."; exit 1; }
echo "Starting AutoStock. The window opens in about 20 seconds. Close this Terminal window to stop it."
npx concurrently -k -n main,ui,app \
  "tsc -p tsconfig.electron.json --watch --preserveWatchOutput" \
  "vite --port 5173 --strictPort" \
  "wait-on http://localhost:5173 && electron-forge start"
