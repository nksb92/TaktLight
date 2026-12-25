---
description: Binding UI and feature uniformity rules for TaktLight (components, interactions, terminology, AGE Design System restraint, and cross-surface feature completeness).
---

# TaktLight — UI & Feature Uniformity Rules

Every UI change and feature addition in TaktLight must follow these uniformity rules so all workspaces (`Patch`, `Studio`, `Live`, `Fixtures`, `Monitor`) look, read, and behave as one cohesive lighting console.

---

## 1. Single Canonical Primitive per Control Kind

- **Modals:** Every dialog uses one shared in-app modal shell (centered/clear title, close icon top-right, action buttons bottom-right with primary action far-right, `Esc` to close, focus trap). Never use `window.alert`, `window.confirm`, or `window.prompt`.
- **Boolean Toggles:** Use a single shared `Switch` / toggle primitive for all on/off settings — never mix raw HTML checkboxes, unstyled buttons, and switches for the same concept.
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
- **Typography & Sizing:** `font-sans` (`DM Sans`) for labels/headers, `font-mono` (`Fira Code`) for numeric values, DMX addresses, BPM, percentages, and timecodes. Minimum comfortable interactive target height in dense control panels is `28–32 px`.
- **Low Copy Density & No Boilerplate Empty States:** Avoid multi-sentence helper paragraphs inside workspaces or inspectors. Keep labels concise and imperative; place contextual explanations inside `<HelpTooltip>` popovers and `<HelpLink>` buttons. Do not duplicate native browser `title` attributes inside `<HelpTooltip>` wrappers.
- **Uniform Collapsible Panels:** Resizable/collapsible panes use consistent divider handles, persisted split state, and slim collapsed header strips so primary workspaces can expand cleanly.

---

## 3. Consistent Interaction Patterns & Terminology

- **Canonical Vocabulary:** Use the same terms everywhere in code labels, tooltips, API docs, and manual: `Patch`, `Fixture`, `Cell`, `Group`, `Palette`, `Bank`, `Scene`, `Sequence`, `FX`, `Timeline`, `Auto-Pilot`, `Channel Park`, `Grand Master`, `Blackout`.
- **One Control, One Meaning:**
  - Single-item deletes execute immediately with a non-blocking `[Undo]` toast (and `Ctrl+Z` support). High-blast-radius deletes or overwrites (`Delete Bank`, `Delete non-empty Track`, `MIDI Preset` overwrite) always require an in-app confirmation modal.
  - Inline renaming focuses and selects text once on entry (`Enter` commits, `Esc` cancels) — never re-focus on every render.
  - Global keyboard shortcuts (`Ctrl+Z`/`Ctrl+Y`, `Shift+B`, `T`, `?`, scene bindings) must guard against active text inputs/textareas and respect FOH Show Lock when active.
  - Destructive or show-mutating controls must disable cleanly when FOH Show Lock is enabled.
- **One Canonical Control per Outcome:** Never duplicate buttons, sliders, or toggles across panels or tabs unless explicitly permitted by the live-safety exceptions in `.agents/skills/ui-redundancy-check/SKILL.md` (e.g., `TopStatusBar` global `BLACKOUT`, `Grand Master`, `Clear Parked`, and `AUTO` pills). When a primary live surface owns transport (such as the Live Auto-Pilot Player Dock), the corresponding sidebar panel (`EnergyAutoPilotPanel`) owns configuration only.

---

## 4. Uniform Feature Definition of Done

Every new user-facing feature across any Drop must satisfy the same architectural and verification contract before completion:

1. **Two-Plane Classification:** Authored show mutations go through reversible `ShowCommand` variants (`ShowState` + `RenderPlan`); live performance actions mutate `RuntimeControl` lock-free without dirtying `.takt.xml`.
2. **Schema Compatibility:** New `.takt.xml` fields use `#[serde(default)]` and `skip_serializing_if` when empty/default, with Rust + JS round-trip tests.
3. **Four-Surface Contract Parity:** Keep Tauri IPC, Local HTTP/WS/OpenAPI/JSON Schemas, MCP tools/resources, and `useTaktStore.ts` (including non-Tauri Web Simulation fallback) synchronized.
4. **Contextual Help & Docs:** Wire `<HelpTooltip>` and `<HelpLink>` anchors and update affected docs in `docs/` (`FEATURES.md`, `guide/`, `howto/`, `mkdocs.yml`) and verify with `node scripts/check-docs-links.mjs`.
5. **Verification Gates:** Pass `cargo test`, `npx tsc --noEmit`, `npm run test:coverage` (meeting V8 thresholds), and `npm run build`.
