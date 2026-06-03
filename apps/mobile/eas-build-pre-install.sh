#!/bin/bash
set -e

echo "=== EAS Pre-Install: Setting up monorepo dependencies ==="

# Navigate to monorepo root
cd ../..

# Install all workspace dependencies from root
npm install --legacy-peer-deps

echo "=== EAS Pre-Install: Done ==="
