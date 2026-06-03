#!/usr/bin/env bash

echo "=== EAS Post-Install Hook ==="
echo "Current dir: $(pwd)"
echo "Listing: $(ls -la eas-build-post-install.sh 2>&1 || echo 'not in mobile dir')"

# Determine paths - handle both running from mobile dir or root
if [ -f "apps/mobile/package.json" ]; then
  ROOT_DIR="$(pwd)"
  MOBILE_DIR="$(pwd)/apps/mobile"
elif [ -f "package.json" ] && [ -d "android" ]; then
  MOBILE_DIR="$(pwd)"
  ROOT_DIR="$(cd ../.. && pwd)"
else
  echo "Unknown directory structure"
  ls -la
  exit 0
fi

echo "Root: $ROOT_DIR"
echo "Mobile: $MOBILE_DIR"

# Check what's at root node_modules
echo "Root node_modules expo check:"
ls -la "$ROOT_DIR/node_modules/expo" 2>&1 || echo "expo NOT at root"

echo "Mobile node_modules expo check:"
ls -la "$MOBILE_DIR/node_modules/expo" 2>&1 || echo "expo NOT in mobile"

# Create symlink at root for expo if needed
if [ ! -e "$ROOT_DIR/node_modules/expo" ]; then
  if [ -d "$MOBILE_DIR/node_modules/expo" ]; then
    echo "FIXING: Symlinking expo to root..."
    ln -sf "$MOBILE_DIR/node_modules/expo" "$ROOT_DIR/node_modules/expo"
    echo "Created symlink"
    ls -la "$ROOT_DIR/node_modules/expo"
  fi
fi

# Also ensure react-native is at root (metro needs it)
if [ ! -e "$ROOT_DIR/node_modules/react-native" ]; then
  if [ -d "$MOBILE_DIR/node_modules/react-native" ]; then
    echo "FIXING: Symlinking react-native to root..."
    ln -sf "$MOBILE_DIR/node_modules/react-native" "$ROOT_DIR/node_modules/react-native"
  fi
fi

echo "=== Post-Install Done ==="
