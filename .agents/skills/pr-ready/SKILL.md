---
name: pr-ready
description: >-
  Run a comprehensive pre-PR readiness audit for TaktLight: verify git branch/commit
  hygiene, execute all CI gates (cargo test, tsc --noEmit, V8 coverage gate, vite build),
  check four-surface contract and .takt.xml parity, verify documentation links, and
  output a pass/fail PR scorecard. Use before opening or updating a Pull Request.
---

# TaktLight PR Readiness Check

Execute this checklist from `TaktLight/` before opening a Pull Request to `main` or requesting review. Do not run `cargo test` and `npm run test:coverage` concurrently—CPU contention can cause jsdom test timeouts.

---

## Step 1: Git Hygiene & Branch Scope

1. Verify you are on a feature/fix branch (not `main`) and inspect working tree + diff against `origin/main`:
   ```powershell
   git status -s
   git branch --show-current
   git fetch origin
   git log --oneline origin/main..HEAD
   git diff --stat origin/main...HEAD
   ```
2. Flag any blockers:
   - Uncommitted or untracked files left in the working tree.
   - Accidental manifest version drift (`Cargo.toml`, `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`) if not part of an intentional release bump.
   - Unrelated files or bulk third-party OFL libraries outside `fixtures/user/rlcv3.json` and minimal test fixtures.
   - Branch behind `origin/main` with merge conflicts.

---

## Step 2: Full CI Parity Gate (`.github/workflows/ci.yml`)

Run the exact commands enforced by both `test-windows` and `test-linux` CI jobs, sequentially:

1. **Rust workspace tests** (`taktlight-engine`, `taktlight-app`, `taktlight-mcp`):
   ```powershell
   cargo test
   ```
2. **TypeScript strict check** (covers both `src/` and `__tests__/`):
   ```powershell
   npx tsc --noEmit
   ```
3. **Vitest + V8 coverage gate** (`vitest.config.ts` enforces `src/components/*.tsx >= 95%` lines/statements & `>= 80%` branches; `src/lib/*.ts >= 85%` lines & `>= 78%` branches):
   ```powershell
   npm run test:coverage
   ```
   - Verify `src/components/*.tsx` has comfortable headroom (target `>= 95.1%`) so minor Linux/Windows V8 coverage variance does not fail `test-linux`.
4. **Production frontend build**:
   ```powershell
   npm run build
   ```

---

## Step 3: Architecture, Contract & UX Sanity Audit

Review `git diff origin/main...HEAD` against `GEMINI.md` invariants:

1. **Two-Plane State Split:** Authored show edits mutate `ShowState` via reversible `ShowCommand` variants; live runtime controls mutate `RuntimeControl` without pushing Undo entries.
2. **Four-Surface Contract Parity:** If authored commands, runtime actions, or DTOs changed, verify synchronization across:
   - `crates/taktlight-engine`
   - `src-tauri/src/lib.rs` (Tauri IPC)
   - `src-tauri/src/api/{routes,ws,openapi,schemas,mcp}.rs` and `crates/taktlight-mcp`
   - `src/lib/*Logic.ts` and `src/store/useTaktStore.ts` (including non-Tauri web simulation fallback)
3. **Backward-Compatible `.takt.xml`:** New XML attributes/elements use `#[serde(default)]` and `skip_serializing_if` when empty/default, with round-trip parity tests in both Rust (`xml.rs`) and JS (`xmlParity.test.ts`).
4. **UI & Feature Uniformity (`.agents/rules/ui-and-feature-uniformity.md`):**
   - Canonical primitives used consistently (shared modal shell, shared toggle switch, `NumericSlider`, `lucide-react` icons only, no raw Unicode/emoji in UI chrome, no duplicate native `title` inside `<HelpTooltip>`).
   - Resting surfaces use neutral AGE tokens (`ink`/`slate`/`steel`) with accents reserved for active/primary/safety states; no duplicate controls across panels (`ui-redundancy-check`).
   - No new `window.alert`, `window.confirm`, or `window.prompt` calls (use AGE Design System in-app modals).
   - No external CDNs, remote fonts, or online schema fetches.
   - Cross-platform OS guards (`#[cfg(target_os = ...)]`) preserved for Windows & Linux parity.

---

## Step 4: Documentation & Link Integrity

1. If user-facing features, `.takt.xml` schema fields, or API/MCP tools changed, confirm matching updates in:
   - `docs/FEATURES.md`
   - `docs/guide/workspaces.md` / `docs/howto/show-programming.md`
   - `docs/howto/api-and-mcp.md`
2. Run the documentation link integrity verifier:
   ```powershell
   node scripts/check-docs-links.mjs
   ```

---

## Step 5: Report PR Readiness Scorecard

Summarize results in a concise table before recommending PR creation:

| Check | Status | Details |
| :--- | :--- | :--- |
| Git Hygiene | PASS / FAIL | Branch name, clean tree, commit count |
| `cargo test` | PASS / FAIL | Passed/failed counts across crates |
| `npx tsc --noEmit` | PASS / FAIL | Error count |
| `npm run test:coverage` | PASS / FAIL | Test counts + `src/components/*.tsx` & `src/lib/*.ts` % |
| `npm run build` | PASS / FAIL | Production bundle status |
| Architecture & Contracts | PASS / WARN / FAIL | Parity, XML compat, UI/offline checks |
| Docs & Links | PASS / WARN / FAIL | `check-docs-links.mjs` + updated doc files |

- If **all checks PASS**: state **Ready for PR** and provide a concise PR title and bullet summary derived from `git log origin/main..HEAD`.
- If **any check FAILS**: list each blocker with exact file paths and commands to resolve before opening the PR.
