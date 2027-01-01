---
description: Binding behavioral uniformity rules for TaktLight covering pointer/modifier-key gestures, anchored `<Popover>` overlays, draft-commit & undo-coalesced inputs, and the 3-tier user feedback hierarchy.
---

# TaktLight — Interaction Grammar, Popovers, Input Commit & Feedback Rules

All workspaces (`Fixtures`, `Patch`, `Studio`, `Live`, `Monitor`) must share the same pointer/modifier-key semantics, anchored popover behavior, input Undo discipline, and feedback lifespan tiers.

---

## 1. Canonical Pointer & Modifier-Key Grammar

Identical mouse, touch, and modifier gestures must produce predictable results in every view:

- **`Click` (Left / Primary Tap):**
  - *Authoring views (`Fixtures`, `Patch`, `Studio`, `Timeline`, `Monitor`):* Select target for inspection/editing without unexpectedly firing live stage output (unless `Studio BLIND` preview or an explicit play-edge strip is clicked).
  - *Live performance views (`Live` Pads, Color Mix swatches, Quick-Color bar):* Immediately trigger, toggle, or release the live look.
- **`Double-Click`:**
  - *On editable text titles (Bank names, Scene names, Track/Tab titles):* Enter inline rename (`Enter` commits, `Escape` cancels and restores original text).
  - *On continuous controls (`<NumericSlider>`, Live Faders, `<SplitHandle>` dividers, Track height handles, 2D Zoom badge):* Reset the parameter or layout split to its canonical default value.
- **`Ctrl/Cmd+Click` & `Shift+Click`:**
  - Reserve `Ctrl/Cmd+Click` (additive toggle) and `Shift+Click` (contiguous range selection) consistently for multi-selection across tables, tile grids, and 2D canvases.
  - Place secondary trigger modes (such as Scene play/stop in Studio or `Locate` latching) on dedicated click zones (e.g., tile play-edge strips), right-click context menus, or explicit mode toggles rather than overloading multi-select modifiers inconsistently across views.

---

## 2. Shared Anchored Popover Contract

- **Single Shared `<Popover>` Primitive:** Build all anchored non-modal dropdowns and tool popovers (such as `TopStatusBar` menus, Timeline `BPM` / `Kicks` / `Tools` popovers, `+ Group` creation popovers, Universe protocol popovers, and `AI Convert` / `AI Migration` popovers) through a shared `<Popover>` primitive in `src/components/ui/` (creating `src/components/ui/Popover.tsx` alongside `Modal.tsx` and `ContextMenu.tsx` when touching or adding popovers) rather than hand-rolling per-component outside-click effects.
- **Uniform Overlay Behavior & Chrome:**
  - Frame anchored popovers with `z-50 bg-slate-dark border border-steel rounded-panel shadow-2xl p-2.5` (never mix `z-20`/`z-30`/`z-40` stacking across competing overlays).
  - Clamp popover coordinates to the viewport edges (`>= 8px` margin, matching `clampMenuCoords` in `src/components/ui/ContextMenu.tsx`) so popovers near window borders never clip or cause scrollbars.
  - Dismiss cleanly on `Escape` and outside `mousedown`/`click` (guarding `e.target instanceof Node` before `.contains()`), and expose `aria-expanded` on the trigger button.

---

## 3. Input Draft-Commit, Drag Undo-Coalescing & Primitive Enforcement

- **Typed Text & Numeric Inputs (`Draft -> Commit`):**
  - While focused, text and number inputs must hold local draft state so typing intermediate characters never fires partial `ShowCommand` mutations on every keystroke or fights the user's cursor.
  - Commit **one** atomic `ShowCommand` (or runtime action) on `Enter` or `onBlur`; pressing `Escape` must discard the draft, restore the committed store value, and blur the input.
- **Continuous Pointer Drags (`44 Hz Live Preview + Single Undo Step`):**
  - Dragging sliders (`<NumericSlider>`), 2D stage fixtures, shader gizmos, XY pads, or timeline clip edges may preview smoothly during pointer move, but authored `ShowState` mutations must coalesce into **one** Undo history entry per pointer-down..pointer-up gesture (via `coalesceKey` or commit-on-release).
- **Zero Raw Checkboxes or Range Sliders:**
  - Never introduce raw `<input type="checkbox">` or `<input type="range">` in feature components—use `<Switch>` (`src/components/Switch.tsx`) and `<NumericSlider>` (`src/components/NumericSlider.tsx`) exclusively.

---

## 4. Three-Tier User Feedback Hierarchy

Route status, warnings, and confirmations by their operational lifespan:

1. **Persistent Top-Bar Pills (`TopStatusBar.tsx`):** Reserved strictly for active live overrides and hardware/transport faults that affect stage output right now (`BLACKOUT`, `LOCATE`, `PARK: N CH`, `FOH LOCK`, `NET ERR`, `USB ERR`).
2. **Inline Panel / Modal Validation Badges:** Use compact inline error/warning strips inside forms, inspectors, and modals (e.g., OFL schema issues, DMX address collisions, dark-output hints) for actionable pre-save or context-local guidance.
3. **Transient Non-Blocking Bottom Toasts:** Use auto-dismissing severity-aware bottom toasts (with an inline `[Undo]` button for single-item deletes, unpatches, and quick-arranges) for completed reversible actions—never modal alerts or permanent banner clutter.
