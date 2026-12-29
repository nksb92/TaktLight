---
description: Binding UI and feature uniformity rules for TaktLight (components, interactions, terminology, AGE Design System restraint, and cross-surface feature completeness).
---

# TaktLight — UI & Feature Uniformity Rules

Every UI change and feature addition in TaktLight must follow these uniformity rules so all workspaces (`Patch`, `Studio`, `Live`, `Fixtures`, `Monitor`) look, read, and behave as one cohesive lighting console.

---

## 1. Single Canonical Primitive per Control Kind

- **Modals:** Every dialog uses one shared in-app modal shell (centered/clear title, close icon top-right, action buttons bottom-right with primary action far-right, `Esc` to close, focus trap). Never use `window.alert`, `window.confirm`, or `window.prompt`.
- **Boolean Toggles:** Use the shared `<Switch>` primitive for all on/off settings across modals, toolbars, and inspector panels — never build ad-hoc `ON`/`OFF` `<button role="switch">` pills or raw HTML checkboxes for toggle settings.
- **Numeric Parameters:** Use `NumericSlider` (drag, typed value entry, double-click/button reset) for bounded numeric ranges; never build ad-hoc `<input type="range">` controls with divergent formatting or reset behavior.
- **Icons:** Use `lucide-react` icons exclusively across UI chrome. Never place raw emojis or inconsistent Unicode arrow/symbol glyphs (`▶`, `❚`, `●`, `⚡`) as structural UI icons (user-authored scene/fixture names may contain any UTF-8 text).
- **Menus & Popovers:** Keep top-bar dropdowns and context menus uniform in item height, icon column alignment, right-aligned shortcut hints, and red `signal` styling for destructive items.

---

## 2. AGE Design System V1.0 Restraint & Layout Uniformity

- **Neutral Resting Chrome:** Resting buttons, inputs, tabs, and panel headers use neutral AGE surface tokens (`ink`, `slate`, `steel`, `slate-dark`). Reserve accents strictly for meaning:
  - `ember` (`#FF5500`): active state, primary action, live running transport.
  - `pine` (`#1E6B35`): healthy connection / armed-ready positive confirmation.
  - `cobalt` (`#2255AA`) / `plum` (`#8833AA`): secondary selection or category accents.
  - `signal` (`#CC0000`): blackout, E-Stop, destructive actions, and fault/error alerts.
- **Single-Accent Visual Restraint per Panel/Modal:** Within any single panel, card, or modal, use neutral AGE chrome (`void`, `pitch`, `slate-dark`, `ink`, `steel`, `fog`, `mist`) plus **at most one primary active accent** (default `ember` for active/ON, reserving `signal` strictly for faults/destructive actions). Never scatter 3–4 competing accent colors (`cobalt` + `plum` + `ember` + `pine`) across sibling regions in the same dialog or panel.
- **Typography & Strict Fixed-Height Control Ladder:** `font-sans` (`DM Sans`) for labels/headers, `font-mono` (`Fira Code`) for numeric values, DMX addresses, BPM, percentages, and timecodes. Every interactive control must use an explicit fixed height from the 5-tier ladder — never size control height via vertical padding (`py-0.5`, `py-1`, `py-1.5`, `p-1`, `p-1.5`) or `min-h-[28px]`/`min-h-[30px]`:
  - `h-5` (`20px`): micro-controls nested inside an `h-7` container/pill, status-bar micro-actions, and compact sidebar header buttons (`All` / `Clr` / `Reset`).
  - `h-6` (`24px`, `h-6 w-6` icon): compact sub-toolbars (2D Stage canvas toolbar, clip keyframe bar), filter/preset chips, and bank/FX tab strips.
  - `h-7` (`28px`, `h-7 w-7` icon): dense primary toolbars (`TopStatusBar`, `TimelineEditor`, `Studio` group bar, `Live` pad header), modal close (`×`) buttons, compact `<HelpLink>` (`compact=true`), and dense inline form rows.
  - `h-8` (`32px`, `h-8 w-8` icon): standard modal/inspector `<input>`s, `<select>`s, action buttons, modal footer buttons (`Cancel` / primary action), standard `<HelpLink>` (`compact=false`), and I/O sub-tabs.
  - `h-9` (`36px`): primary hero transport controls and sync source cards (with `h-11` reserved strictly for the Live console Tap Tempo pad + BPM readout).
- **Sibling Co-Alignment & Segmented Switchers:** Every sibling control in the same horizontal row — `<button>`, `<select>`, text/number `<input>`, `<HelpLink>`, and adjacent status pills — MUST share the exact same outer `h-*` class, with `inline-flex items-center justify-center` on buttons and badges so no element ever protrudes. Segmented switchers placed alongside `h-7` or `h-8` siblings must set the outer `h-7` (`h-5` inner tabs) or `h-8` (`h-6` inner tabs) class on the wrapper (`inline-flex items-center gap-0.5 px-0.5`) rather than `p-0.5` + `py-0.5`.
- **Zero-Noise Micro-Copy & Single-Phrase Empty States:**
  - Never render small-text (`text-[9px]`–`text-[11px]`) subtitles that restate a label, explain basic pointer/scroll mechanics (`"Scroll for all N groups"`, `"click cell or Esc"`, `"Ctrl+Wheel zoom · Alt+Drag"`), or expose internal paths, host literals, or range bounds in prose (`"(examples/)"`, `"(user/<slug>.json)"`, `"(127.0.0.1 Only)"`, `"(1024..65535)"`).
  - Keep empty states across grids, tables, and inspectors to a single short factual phrase (`"Select a patched fixture."`, `"Select a clip or crossfade."`, `"No scenes in show."`, `"No MIDI bindings in Bank 1."`) — never multi-sentence instructions directing users to other workspaces, and never add decorative "preview" filler boxes in settings modals.
  - Put non-obvious technical or operational details inside `<HelpTooltip>` popovers and `<HelpLink>` buttons (without duplicating native browser `title` attributes inside `<HelpTooltip>` wrappers).
- **Uniform Collapsible Panels:** Resizable/collapsible panes use consistent divider handles, persisted split state, and slim collapsed header strips so primary workspaces can expand cleanly.

---

## 3. Consistent Interaction Patterns & Terminology

- **Canonical Vocabulary:** Use the same terms everywhere in code labels, tooltips, API docs, and manual: `Patch`, `Fixture`, `Cell`, `Group`, `Palette`, `Bank`, `Scene`, `Sequence`, `FX`, `Timeline`, `Auto-Pilot`, `Channel Park`, `Grand Master`, `Blackout`.
- **One Control, One Meaning:**
  - Single-item deletes execute immediately with a non-blocking `[Undo]` toast (and `Ctrl+Z` support). High-blast-radius deletes or overwrites (`Delete Bank`, `Delete non-empty Track`, `MIDI Preset` overwrite) always require an in-app confirmation modal.
  - Inline renaming focuses and selects text once on entry (`Enter` commits, `Esc` cancels) — never re-focus on every render.
  - Global keyboard shortcuts (`Ctrl+Z`/`Ctrl+Y`, `Shift+B`, `T`, `?`, scene bindings) must guard against active text inputs/textareas and respect FOH Show Lock when active.
  - Destructive or show-mutating controls must disable cleanly when FOH Show Lock is enabled.
- **One Canonical Control per Outcome (Strict Anti-Redundancy Rule):** Never create duplicate buttons, switches, sliders, or toggle lists for the same setting — neither across different panels/tabs nor side-by-side inside the same view or modal (for example, never render a toggle list next to an interactive layout preview that toggles the same panels; pick ONE canonical interactive control). The only permitted exceptions are the live-safety global controls documented in `.agents/skills/ui-redundancy-check/SKILL.md` (`TopStatusBar` global `BLACKOUT`, `Grand Master`, and `Clear Parked` / `LOCATE` emergency release pills). When a primary live surface owns transport (such as the Live Auto-Pilot Player Dock), the corresponding Settings panel (`EnergyAutoPilotPanel`) owns configuration only.

---

## 4. Uniform Feature Definition of Done

Every new user-facing feature across any Drop must satisfy the same architectural and verification contract before completion:

1. **Two-Plane Classification:** Authored show mutations go through reversible `ShowCommand` variants (`ShowState` + `RenderPlan`); live performance actions mutate `RuntimeControl` lock-free without dirtying `.takt.xml`.
2. **Schema Compatibility:** New `.takt.xml` fields use `#[serde(default)]` and `skip_serializing_if` when empty/default, with Rust + JS round-trip tests.
3. **Four-Surface Contract Parity:** Keep Tauri IPC, Local HTTP/WS/OpenAPI/JSON Schemas, MCP tools/resources, and `useTaktStore.ts` (including non-Tauri Web Simulation fallback) synchronized.
4. **Contextual Help & Docs:** Wire `<HelpTooltip>` and `<HelpLink>` anchors and update affected docs in `docs/` (`FEATURES.md`, `guide/`, `howto/`, `mkdocs.yml`) and verify with `node scripts/check-docs-links.mjs`.
5. **Verification Gates:** Pass `cargo test`, `npx tsc --noEmit`, `npm run test:coverage` (meeting V8 thresholds), and `npm run build`.
