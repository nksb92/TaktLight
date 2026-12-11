---
name: release-prep
description: >-
  Prepare and verify a TaktLight CalVer release across Windows and Linux: synchronize
  YYYY.M.D versions, run full Rust/TypeScript/MCP/E2E gates, verify NSIS, deb, AppImage,
  and taktlight-mcp artifacts plus SHA-256 checksums, and audit documentation and CI
  workflows. Use before cutting, tagging, or building a TaktLight release.
---

# TaktLight Release Preparation & Packaging Runbook

Execute this checklist from `TaktLight/` before tagging or publishing a TaktLight release.

## Step 1: Synchronize CalVer Version (`YYYY.M.D`)

TaktLight uses calendar versioning without leading zeros (e.g., `2026.12.11`), constrained to `<= 65535` per segment for Windows NSIS compatibility. Never hand-edit versions in individual manifests.

- Sync to today's date:
  ```powershell
  npm run version:sync
  ```
- Or sync to a specific target release date:
  ```powershell
  node scripts/sync-version.mjs 2026.12.15
  ```
- Confirm `scripts/sync-version.mjs` updated all four targets in lockstep:
  1. `Cargo.toml` (`[workspace.package].version`)
  2. `package.json`
  3. `package-lock.json` (root + `packages[""]`)
  4. `src-tauri/tauri.conf.json`

---

## Step 2: Full Cross-Crate & Frontend Verification Gate

All five suites plus production frontend build must pass with zero warnings/errors blocking compilation:

```powershell
cargo test -p taktlight-engine
cargo test -p taktlight-app
cargo test -p taktlight-mcp
npx tsc --noEmit
npm run test -- --run
npm run build
```

If UI layout, real-time loop pacing, or Tauri startup changed in the release drop:
- Run `npm run test:ui-layout` (and `npm run test:e2e`).
- Run `cargo run --release -p taktlight-bench -- --duration-sec 15` to confirm `p99_jitter_us < 500 us` and `dropped_frames == 0`.

---

## Step 3: Security, Bundle & Schema Sanity Checks

1. **No Third-Party OFL Bloat:** Confirm `git status` / `fixtures/` includes only `fixtures/user/rlcv3.json` and minimal synthetic test fixtures—never bulk third-party OFL repositories.
2. **Offline-First Check:** Confirm no external CDN URLs, remote fonts, or runtime network schema fetches were introduced (`OfflineOflRetriever` in `crates/taktlight-engine/src/ofl/validator.rs` blocks external URIs).
3. **Local API Defaults:** Confirm `LocalApiConfigDto::default()` in `src-tauri/src/api/mod.rs` remains `enabled: false` and bound strictly to `127.0.0.1`.
4. **CI & Cross-Platform Parity:** If dependencies, Tauri capabilities/plugins, or build flags changed, verify parity across:
   - `build-release.bat` (Windows standalone `.exe`, `taktlight-mcp.exe`, NSIS installer, `SHA256SUMS.txt`)
   - `scripts/build-linux-release.sh` (Linux `.deb`, `AppImage`, `taktlight-mcp-linux-x64`, `SHA256SUMS-linux.txt`)
   - `.github/workflows/ci.yml` and `.github/workflows/release.yml`

---

## Step 4: Documentation Audit

Verify documentation matches shipped code before building final installers:
- `docs/FEATURES.md` — reflects all shipped user-facing capabilities.
- `docs/ROADMAP.md` — Drop status table (`Implemented` vs. `Planned`) is accurate.
- `docs/ARCHITECTURE.md` — `.takt.xml` schema version (`CURRENT_SHOW_SCHEMA_VERSION`), crate layout, and pipeline stages match code.
- `README.md` — build instructions, supported platforms, and quickstart notes are current.

---

## Step 5: Build Release Artifacts

- **Windows (local):**
  ```powershell
  .\build-release.bat 2026.12.15
  ```
  Verify outputs:
  - `target\release\taktlight-app.exe`
  - `target\release\taktlight-mcp.exe`
  - `target\release\bundle\nsis\TaktLight_<version>_x64-setup.exe`
  - `target\release\bundle\nsis\SHA256SUMS.txt`
- **Linux (local Ubuntu / WSL / CI):**
  ```bash
  ./scripts/build-linux-release.sh 2026.12.15
  ```
  Verify outputs in `target/release/linux-dist/` (`.deb`, `.AppImage`, `taktlight-mcp-linux-x64`, `SHA256SUMS-linux.txt`).
