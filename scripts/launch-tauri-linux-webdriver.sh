#!/usr/bin/env bash
# Launch TaktLight native Linux binary under WSL2/WSLg with tauri-driver + WebKitWebDriver
# so `.agents/skills/real-app-workflow-test/scripts/ui-driver.mjs --webdriver` can drive real UI controls.
set -euo pipefail

PORT="${TAKTLIGHT_WEBDRIVER_PORT:-4444}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if ! command -v tauri-driver >/dev/null 2>&1; then
  echo "[launch-tauri-linux-webdriver] Missing 'tauri-driver'. Install via: cargo install tauri-driver --locked" >&2
  exit 1
fi
if ! command -v WebKitWebDriver >/dev/null 2>&1; then
  echo "[launch-tauri-linux-webdriver] Missing 'WebKitWebDriver'. Install via: sudo apt install webkit2gtk-driver" >&2
  exit 1
fi

echo "[launch-tauri-linux-webdriver] Building debug Linux frontend + Tauri binary..."
npm run build
cargo build -p taktlight-app

export TAKTLIGHT_LINUX_BIN="$ROOT_DIR/target/debug/taktlight-app"
export TAKTLIGHT_WEBDRIVER_URL="http://127.0.0.1:${PORT}"

echo "TAKTLIGHT_WEBDRIVER_READY ${TAKTLIGHT_WEBDRIVER_URL}"
exec tauri-driver --port "$PORT"
