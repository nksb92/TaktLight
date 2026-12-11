#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "=================================================="
echo " TaktLight - Linux Release Build (.deb + AppImage)"
echo "=================================================="

if [ ! -d "node_modules" ]; then
  echo "Installing npm dependencies..."
  npm ci
fi

echo "Syncing release version (YYYY.M.D)..."
node scripts/sync-version.mjs "$@"

echo "Running Rust tests..."
cargo test

echo "Running TypeScript check..."
npx tsc --noEmit

echo "Running Vitest suite..."
npm run test -- --run

echo "Building Tauri Linux bundles (.deb + AppImage)..."
NO_STRIP=true APPIMAGE_EXTRACT_AND_RUN=1 npm run tauri -- build --bundles deb,appimage

echo "Building taktlight-mcp stdio wrapper (release)..."
cargo build --release -p taktlight-mcp

mkdir -p target/release/linux-dist
cp target/release/bundle/deb/*.deb target/release/linux-dist/
cp target/release/bundle/appimage/*.AppImage target/release/linux-dist/
cp target/release/taktlight-mcp target/release/linux-dist/taktlight-mcp-linux-x64

(
  cd target/release/linux-dist
  sha256sum *.deb *.AppImage taktlight-mcp-linux-x64 > SHA256SUMS-linux.txt
)

echo ""
echo "=================================================="
echo " Linux release build complete!"
echo " Output folder : target/release/linux-dist/"
echo " Checksums     : target/release/linux-dist/SHA256SUMS-linux.txt"
echo "=================================================="
