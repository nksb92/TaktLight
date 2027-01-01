---
description: Binding anti-monolith file-size guardrails for TaktLight TypeScript, React, and Rust source files (enforced in CI via scripts/check-file-sizes.mjs).
---

# TaktLight — Anti-Monolith File-Size Guardrails

To keep TaktLight modular, reviewable, and fast to iterate on across Drops, every source file must stay within the production line budgets below (enforced automatically by `npm run check:file-sizes` and `.github/workflows/ci.yml`).

---

## 1. Production File-Size Budgets

| Scope | Target Budget | Hard Cap (CI Gate) | Notes |
| :--- | :---: | :---: | :--- |
| React components & hooks (`src/components/**/*.{ts,tsx}`) | `< 800` lines | `1,050` lines | Extract subcomponents, popovers, inspectors, or custom hooks before approaching the cap. |
| TypeScript logic & store slices (`src/lib/*.ts`, `src/store/**/*.ts`) | `< 1,000` lines | `1,250` lines | Keep Zustand actions in domain slices (`src/store/slices/`) and pure helpers in focused modules. |
| Rust production code (`crates/**/*.rs`, `src-tauri/src/**/*.rs`) | `< 1,000` prod lines | `1,250` prod lines | Inline `#[cfg(test)] mod tests` blocks at the bottom of a file and dedicated `tests.rs` files are excluded from the production line count. |

Excluded from the budget check:
- Automated test files (`*.test.ts`, `*.test.tsx`, `tests.rs`, `src/test/**`, `crates/*/tests/**`, `e2e/**`)
- Auto-generated bindings (`src/types/generated/**`)

---

## 2. Mandatory Decomposition Before Adding Features

- **Never push a file over the hard cap:** Before adding a new feature, inspector, or command group to a file within ~100 lines of its hard cap, extract a clean submodule, subcomponent, or hook first.
- **Shrinking Legacy Allowlist (`scripts/check-file-sizes.mjs`):** Pre-existing Tier 2/3 files above the hard cap are pinned to their exact current line ceilings in `LEGACY_ALLOWLIST`.
  - Allowlisted files **must not grow** beyond their pinned ceiling (`+0` growth tolerance).
  - Never add new files to `LEGACY_ALLOWLIST`.
  - Whenever an allowlisted file is refactored below the hard cap, remove it from `LEGACY_ALLOWLIST` in the same PR.

---

## 3. Shared Primitives & Typed IPC Discipline

- **Use `src/components/ui/` Primitives:** Use `<ScrollArea>` (built-in WebKitGTK `useClampScroll`), `<Modal>`, and `<NumberInput>` instead of duplicating raw `overflow-y-auto` containers or ad-hoc modal/input shells.
- **Keep Workspaces Code-Split:** Register any new top-level workspace through `src/components/workspaces.ts` (`React.lazy`) so Vite preserves per-workspace bundle splitting.
- **Sync `ts-rs` Bindings:** Whenever a `#[derive(ts_rs::TS)]` Rust DTO changes, regenerate `src/types/generated/` via:
  ```powershell
  $env:UPDATE_TS_BINDINGS='1'; cargo test -p taktlight-engine ts_bindings_are_in_sync; Remove-Item Env:UPDATE_TS_BINDINGS
  ```
