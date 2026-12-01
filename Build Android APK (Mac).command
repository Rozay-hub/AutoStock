#!/bin/bash
# Builds an installable Android APK of AutoStock on Expo's servers (EAS, "preview" profile).
# Takes roughly 10-20 minutes, mostly waiting in Expo's queue. You can close this window
# once the build is queued: the download link also appears at https://expo.dev under the project.
export PATH="$HOME/.homebrew/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh"
cd "$(dirname "$0")/apps/mobile" || exit 1

if ! command -v npx >/dev/null 2>&1; then
  echo "Node.js isn't installed. Install it from https://nodejs.org, then open this file again."
  read -r -p "Press Enter to close."; exit 1
fi

echo "Checking your Expo login..."
if ! npx --yes eas-cli@latest whoami >/dev/null 2>&1; then
  echo "Sign in to your Expo account (rozay523):"
  npx --yes eas-cli@latest login || { read -r -p "Login failed. Press Enter to close."; exit 1; }
fi
echo "Signed in as: $(npx --yes eas-cli@latest whoami 2>/dev/null)"
echo
echo "Starting the Android build..."
npx --yes eas-cli@latest build --platform android --profile preview --no-wait \
  || { read -r -p "Build could not start. Press Enter to close."; exit 1; }
echo
echo "Build queued. The link above opens its progress page; the APK download appears there when it finishes."
read -r -p "Press Enter to close."
