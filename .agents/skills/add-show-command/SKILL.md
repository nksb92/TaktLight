---
name: add-show-command
description: >-
  End-to-end procedure for adding or modifying authored ShowState entities,
  .takt.xml schema fields/migrations, reversible ShowCommand undo/redo variants,
  RenderPlan compilation, and synchronized Tauri IPC, Local HTTP/WebSocket/OpenAPI,
  MCP, and React/Zustand contracts. Use whenever extending TaktLight show state,
  commands, or .takt.xml schemas (e.g., Moving Heads, palettes, FX, timelines).
---

# Add or Extend Authored Show Command & Multi-Surface Contract

Use this runbook whenever adding or changing persisted show entities or authored mutations in TaktLight. Every authored feature crosses the Rust engine, `.takt.xml` serializer, `RenderPlan` compiler, and four external/UI control surfaces.

## Step 1: Classify the State Plane First

Before editing code, confirm which plane owns the new state:
- **Authored (`ShowState`)**: Persisted in `.takt.xml`, reversible via Undo/Redo, bumps `revision`, and triggers `RenderPlan` recompilation via `ArcSwap`. Follow Steps 2–7 below.
- **Ephemeral Live (`RuntimeControl`)**: Session-only busking/transport/override state (`crates/taktlight-engine/src/state/runtime.rs`). Do **not** add `ShowCommand` variants, dirty `.takt.xml`, or recompile `RenderPlan`; mutate `ArcSwap<RuntimeControl>` directly and expose only across live runtime endpoints (Steps 5–7).

---

## Step 2: `.takt.xml` Model & Backward-Compatible Schema (`crates/taktlight-engine/src/show/`)

1. **Define types & XML attributes** in `crates/taktlight-engine/src/show/xml.rs` (or domain submodule such as `patch.rs`, `spatial.rs`, `auto_timeline_def.rs`):
   - Add `#[serde(default)]` on every new optional field/collection and `#[serde(skip_serializing_if = "...")]` when empty or default so existing `.takt.xml` files deserialize cleanly and new saves stay compact.
   - Be careful with `quick-xml` mixed-element sequences (`$value` enums) and attribute vs. child-element ordering.
2. **Schema version & migration:**
   - If older files need structural transformation, bump `CURRENT_SHOW_SCHEMA_VERSION` in `xml.rs`, implement a pure `migrate_vX_to_vY` step in the migration chain, and keep older schema fixtures loading without data loss.
3. **Bundle check (`show/bundle.rs`):** If the new state references external files on disk (like custom OFL profiles or audio assets), update `.takt.zip` export/import rewriting and SHA-256 manifest checks in `crates/taktlight-engine/src/show/bundle.rs`.

---

## Step 3: Reversible `ShowCommand` & Cross-Reference Integrity (`show/undo.rs`)

1. Add or extend a `ShowCommand` variant in `crates/taktlight-engine/src/show/undo.rs` carrying complete `before` and `after` snapshots (plus `coalesce_key: Option<String>` if driven by continuous slider/canvas drags).
2. Implement both `apply` and `revert` (undo) paths symmetrically:
   - Applying, calling `undo()`, and calling `redo()` must yield byte-identical `ShowState` (modulo monotonic `revision`).
   - When deleting or renaming an entity (fixture, group, palette, FX block, scene, bank), clean up or snapshot all dependent cross-references (groups, scenes, timelines, MIDI mappings, Energy Auto-Pilot profiles) so `undo()` restores them intact.
   - Ensure `RuntimeControl` gracefully tolerates or prunes stale IDs after an authored entity is deleted.

---

## Step 4: `RenderPlan` Compilation & 44 Hz Evaluation (`show/compiler.rs`, `state/plan.rs`, `engine/`)

1. Lower string IDs and authoring structs into dense integer-indexed slices inside `crates/taktlight-engine/src/show/compiler.rs` (`RenderPlan`). Never perform `HashMap`/string lookups or allocations on the `taktlight-44hz` thread.
2. Enforce all `GEMINI.md` signal-pipeline invariants:
   - Palette gradients & wheel matching in **OKLAB**; mixing (`HTP`/`LTP`/`Add`/`Scale`) and RGBW extraction in **linear sRGB (`f32`)**.
   - Time/beat accumulation in `f64` prior to modulo `1.0` wrapping.
   - Single gamma ($\gamma$) application in Stage 4 with exact linear `0.0` → DMX `0`.
   - Deterministic `Engine::evaluate_frame` output for `(RenderPlan, ClockInput, RuntimeControl, &mut QuantizerState)`.

---

## Step 5: Synchronize Backend Surfaces (`src-tauri/` & `crates/taktlight-mcp`)

Update all three backend control surfaces together so external automation and native UI share one command pipeline:

1. **Tauri IPC (`src-tauri/src/lib.rs`):**
   - Expose or update `#[tauri::command]` handlers and `ShowSnapshotDto` / `EngineSnapshotDto`.
   - Route authored mutations through `UndoStack` (`ShowCommand`), recompile/publish `RenderPlan`, trigger autosave check, and broadcast WebSocket state notifications if the local API is running.
2. **Local HTTP/WebSocket API (`src-tauri/src/api/`):**
   - Add/update route handlers in `routes.rs` (honoring `state.check_auth(...)`).
   - Update request/response DTOs in `schemas.rs`, WebSocket event payloads in `ws.rs`, and the OpenAPI 3.1 document in `openapi.rs`.
3. **MCP Server (`src-tauri/src/api/mcp.rs` & `crates/taktlight-mcp`):**
   - If the capability is relevant to AI-assisted show authoring or inspection, expose or update the JSON Schema tool/resource definition in `src-tauri/src/api/mcp.rs` (the stdio wrapper in `crates/taktlight-mcp` proxies dynamically, so verify any new transport/schema assumptions).

---

## Step 6: Frontend Store, Web Fallback & UI (`src/`)

1. **Types & Store (`src/store/useTaktStore.ts`, `src/lib/*Logic.ts`):**
   - Mirror new DTO fields and command payloads in TypeScript with exact unit parity (`ms` vs. `sec`, `0..1` vs. `0..255`).
   - **Mandatory Web Simulation Fallback:** Implement the `!isTauriEnvironment()` branch for every new store action so Vite browser dev mode (`npm run dev`) and Vitest component tests behave identically to native Tauri IPC.
2. **UI Components (`src/components/`):**
   - Use AGE Design System V1.0 Tailwind tokens (`void`, `pitch`, `slate-dark`, `ink`, `slate`, `steel`, `fog`, `mist`, `frost`, `ember`, `burnt`, `cobalt`, `plum`, `pine`, `signal`) and `@fontsource/dm-sans` (`font-sans`) / `@fontsource/fira-code` (`font-mono`).
   - Keep inspector copy concise; use `NumericSlider` and `HelpTooltip` instead of prose blocks.

---

## Step 7: Mandatory Verification Checklist

Run from `TaktLight/` and require 100% pass before completion:

1. ** Targeted Unit & Round-Trip Tests:**
   - `.takt.xml` round-trip serialization + legacy schema migration test in `show/xml.rs`.
   - `apply` → `undo` → `redo` symmetry test (plus coalescing test if applicable) in `show/undo.rs`.
   - OpenAPI / HTTP route / MCP tool schema contract test in `src-tauri/src/api/`.
   - Vitest store/component test covering the `!isTauriEnvironment()` fallback path.
2. **Full Suite Gate:**
   ```powershell
   cargo test -p taktlight-engine
   cargo test -p taktlight-app
   cargo test -p taktlight-mcp
   npx tsc --noEmit
   npm run test -- --run
   ```
3. **Documentation Sync:** Update `docs/FEATURES.md`, `docs/ARCHITECTURE.md`, and `docs/ROADMAP.md` if `.takt.xml` elements, API/MCP tools, or user-facing workflows changed.
