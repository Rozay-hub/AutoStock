#!/bin/bash
# Starts the AutoStock phone app in Expo so you can open it in Expo Go.
# Your phone and this Mac must be on the same Wi-Fi. If the phone can't connect,
# close this window and open it again with the word "tunnel" after it, or run:
#   npx expo start --tunnel   (from apps/mobile)
export PATH="$HOME/.homebrew/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh"
cd "$(dirname "$0")" || exit 1

if ! command -v npm >/dev/null 2>&1; then
  echo "Node.js isn't installed (npm not found). Install it from https://nodejs.org, then open this file again."
  read -r -p "Press Enter to close."; exit 1
fi

# Install when packages are missing, or when an update changed the package list since the last install.
if [ ! -d node_modules/expo ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  echo "Installing packages. The first time takes a few minutes..."
  npm install || { read -r -p "Install failed. Press Enter to close."; exit 1; }
fi

echo "Building shared packages..."
npm run build:packages || { read -r -p "Build failed. Press Enter to close."; exit 1; }

cd apps/mobile || exit 1
echo
echo "When the QR code appears: open Expo Go on your phone and scan it."
echo "Close this window to stop."
echo
if [ "$1" = "tunnel" ]; then
  npx expo start --clear --tunnel
else
  npx expo start --clear
fi
