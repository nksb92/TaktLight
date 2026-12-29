---
name: ship-drop
description: >-
  End-to-end phased delivery workflow for implementing TaktLight roadmap drops,
  milestones, or multi-part feature sets: implement on a feature branch with
  four-surface parity, run sequential Rust/TypeScript/V8-coverage gates, verify
  interactively on the live native Tauri desktop binary via real-app-workflow-test
  (iterating on any bugs or visual defects until resolved), run Playwright Tauri
  E2E, verify a full local release build, sync docs, and commit & push in logical
  groups. Use whenever implementing a roadmap Drop, phase, or large feature set
  end-to-end.
---

# TaktLight Phased Drop Delivery Workflow

Use this runbook to take a TaktLight roadmap Drop (from `docs/ROADMAP.md`), phase, or multi-part feature from specification to a fully verified, locally release-built, and logically committed feature branch.

---

## Step 1: Branch & Phase Planning

1. **Always pull the latest `main` before creating a new feature branch** (never branch off a stale local branch or work directly on `main`):
   ```powershell
   git checkout main
   git pull --ff-only origin main
   git checkout -b feat/drop-<N>-<short-slug>
   ```
2. **Decompose multi-phase drops into sequential vertical phases** (e.g., Phase 1 -> Phase N). Complete the full **Implement -> Automated Gates -> Real-App Test & Iterate -> Commit & Push** loop for each phase before starting the next phase so regressions stay isolated and bisect-friendly.

---

## Step 2: Implement the Phase with Full Contract Parity

Follow `GEMINI.md` and `.agents/rules/ui-and-feature-uniformity.md` throughout:

1. **Engine & Schema First:** When extending `ShowState` or `.takt.xml`, follow [add-show-command](../add-show-command/SKILL.md) so reversible `ShowCommand` undo/redo, backward-compatible `#[serde(default)]` XML, and `RenderPlan` compilation stay synchronized.
2. **Four-Surface Parity:** Keep authored commands, runtime actions (`RuntimeControl`), and DTOs aligned across:
   - Rust engine (`crates/taktlight-engine`)
   - Tauri IPC (`src-tauri/src/lib.rs`)
   - Local HTTP/WS API, OpenAPI 3.1, JSON Schemas & MCP (`src-tauri/src/api/`, `crates/taktlight-mcp`)
   - React/Zustand store + non-Tauri Web Simulation fallback (`src/store/useTaktStore.ts`, `src/lib/*Logic.ts`)
3. **Author Targeted Tests Alongside Code:** Add Rust unit/integration tests for every new engine/API behavior and focused Vitest tests covering all new UI components, edge cases, and branches.

---

## Step 3: Run Automated Verification Gates (Sequentially)

> **Important:** Run Rust tests and Vitest coverage **sequentially**, never concurrently—parallel Rust compilation starves jsdom workers and causes spurious test timeouts.

Run from `TaktLight/`:

1. **Rust workspace tests:**
   ```powershell
   cargo test -p taktlight-engine
   cargo test -p taktlight-app
   cargo test -p taktlight-mcp
   ```
2. **TypeScript strict check:**
   ```powershell
   npx tsc --noEmit
   ```
3. **Full Vitest suite & V8 coverage gate** (`src/components/*.tsx >= 95%` lines/statements & `>= 80%` branches; `src/lib/*.ts >= 85%` lines & `>= 78%` branches):
   ```powershell
   npm run test:coverage
   ```
   - If any test fails or coverage drops below threshold, fix the root cause or add targeted branch tests and re-run until green.

---

## Step 4: Live Native Tauri Verification & Iterate-Until-Fixed Loop

Always test the compiled native desktop binary like a human operator—do not stop at jsdom or unit tests.

1. **Follow [real-app-workflow-test](../real-app-workflow-test/SKILL.md) strictly:**
   - Launch the real Tauri debug app (`npm run dev:debug` on Windows WebView2 CDP, or `./scripts/launch-tauri-linux-webdriver.sh` on Linux/WSLg WebKitGTK WebDriver) and wait for `TAKTLIGHT_CDP_READY`.
   - Drive **every new feature in the phase strictly through real UI controls** via `.agents/skills/real-app-workflow-test/scripts/ui-driver.mjs` (zero MCP, REST, or store shortcuts for actions).
   - Verify real 44 Hz Rust engine output passively via `ui-driver.mjs read-bridge` (`status`, `patch`, `nonzero-dmx`, `scenes`, `timelines`, `canvas-geometry`) and confirm `0` console errors and `0` page errors.
   - Capture screenshots at key states into the session scratch directory and **visually inspect every screenshot with `read_file`** for layout clipping, toolbar overflow, contrast, or misleading empty/dark states.
2. **Iterate Until Actually Fixed:**
   - If live testing reveals **any** broken interaction, wrong DMX byte, state desync, or visual clipping/overflow:
     1. Stop the `dev:debug` daemon cleanly.
     2. Fix the root cause in Rust/TypeScript/CSS.
     3. Add a permanent regression test (Rust unit test and/or Vitest component test) proving the fix.
     4. Re-run the affected automated gates (`cargo test`, `npx tsc --noEmit`, `npm run test:coverage`).
     5. Relaunch `npm run dev:debug`, re-execute the exact live UI steps, and re-inspect a fresh screenshot + DMX readout via `read_file` to confirm the fix on the real binary.
3. **Run the Playwright Tauri CDP E2E Suite:**
   - Reset the running app to a clean `New Project` via the UI (`File -> New Project`, ensuring `Bank 1` exists—curated starter shows replace `Bank 1` and break smoke tests that expect it).
   - Run:
     ```powershell
     npm run test:e2e:tauri
     ```
   - Confirm `100%` pass, then **kill the `dev:debug` background daemon** so ports `5173` and `9222` and binary file locks are released.

---

## Step 5: Post-Drop-6 Documentation Sync

Before completing the drop (or final phase), update every affected documentation file required by `GEMINI.md`:

- **Technical & project docs:** `docs/ROADMAP.md` (mark shipped status), `docs/FEATURES.md`, `docs/ARCHITECTURE.md`, `README.md`.
- **User manual & How-To guides:** `docs/index.md`, `docs/guide/{quickstart,workspaces,starter-shows}.md`, `docs/howto/{hardware-and-network,show-programming,api-and-mcp,troubleshooting}.md` (including new REST/WS/MCP endpoints, `.takt.xml` attributes, shortcuts, and troubleshooting entries).
- **In-app help & link verification:** Keep `src/lib/helpLinks.ts` and `mkdocs.yml` in sync, then verify:
  ```powershell
  node scripts/check-docs-links.mjs
  npx vitest run src/lib/__tests__/helpLinks.test.ts
  ```
  *(Ignore only local gitignored scratch files like `docs/usage_notes.md` if reported as unreferenced.)*

---

## Step 6: Local Release Build Verification

Before pushing the final drop (or any major stabilization milestone), verify the optimized production release build compiles and packages cleanly with zero leftover debug daemons:

- **Windows:**
  ```powershell
  npm run tauri -- build
  cargo build --release -p taktlight-mcp
  ```
  Confirm exit code `0` and verify artifacts exist:
  - `target/release/taktlight-app.exe`
  - `target/release/bundle/nsis/TaktLight_<version>_x64-setup.exe`
  - `target/release/taktlight-mcp.exe`
- **Linux:**
  ```bash
  npm run tauri -- build
  cargo build --release -p taktlight-mcp
  ```
- **Keep release build outputs:** Do **not** delete, clean, or revert release build outputs (`target/release/...`) or build-related changes after verifying the build; leave them intact for the user.

---

## Step 7: Commit in Logical Groups, Push & Report Scorecard

1. **Inspect `git status --short`** to verify no stray scratch files or debug screenshots are left in the repo. Do **not** revert or discard release-build changes or generated release artifacts.
2. **Stage and commit in logical, reviewable groups** (for example):
   - Group 1 (`feat(engine,api): ...` or `fix(engine,app): ...`): Rust engine (`crates/taktlight-engine/`), Tauri IPC/API/MCP (`src-tauri/`, `crates/taktlight-mcp/`).
   - Group 2 (`feat(ui): ...` or `fix(ui): ...`): React components, Zustand store, pure logic helpers, and Vitest tests (`src/`).
   - Group 3 (`test(e2e): ...` / `docs(...): ...`): E2E/driver tooling (`e2e/`, `scripts/`, `.agents/`) and synchronized documentation (`docs/`, `README.md`, `mkdocs.yml`).
3. **Push to the feature branch:**
   ```powershell
   git push -u origin <branch>
   ```
4. **Verify no background daemons remain running** and output a concise **Drop Delivery Scorecard**:

| Gate / Phase | Result | Evidence |
| :--- | :--- | :--- |
| Rust Tests | `PASS` | Crate pass counts (`engine`, `app`, `mcp`) |
| TypeScript & Coverage | `PASS` | `tsc` errors (`0`), Vitest file/test counts, `src/components/*.tsx` & `src/lib/*.ts` % |
| `/real-app-workflow-test` | `PASS` / `FIXED_APP` | Live UI flows exercised, DMX readouts, screenshots inspected, any bugs caught & fixed |
| `npm run test:e2e:tauri` | `PASS` | Passed count and duration |
| Local Release Build | `PASS` | Built `.exe` / installer / `taktlight-mcp` paths |
| Git Commits & Push | `PASS` | Branch name and logical commit SHAs |
