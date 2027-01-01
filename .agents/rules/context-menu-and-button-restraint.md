---
description: Binding UI rule governing inline button restraint vs. right-click context menus (`<ContextMenu>`), primary vs. secondary action placement, live-safety exceptions, and touch parity across TaktLight.
---

# TaktLight — Context Menu & Inline Button Restraint Rules

Every workspace (`Fixtures`, `Patch`, `Studio`, `Live`, `Monitor`) must keep repeated UI surfaces clean, scannable, and free of repetitive action-button chrome by separating **1-click primary interactions** from **right-click contextual management**.

---

## 1. Primary Inline Controls vs. Right-Click Context Menus

- **No Repeated Management Button Clusters:** Repeated strips, tiles, pads, pills, tabs, headers, and table rows (Live fader strips, Scene tiles/pads, Bank headers, FX layer tabs, Scene Stack/Sequence rows, Timeline track headers, Palette pills, Group pills, DMX cells, and Patch/Fixtures rows) must **never** render permanent inline `Edit`, `Rename`, `Duplicate`, `Move Up/Down/Left/Right`, `Export`, or `Delete` (`Trash2` / `×`) button clusters.
- **Reserve Inline Chrome for Primary 1-Click Actions Only:** Keep visible per-item controls strictly to the element's primary performance or authoring interaction:
  - Selecting, triggering, or flashing a Scene, Swatch, or Palette
  - Dragging a Fader, Slider, or resize handle
  - Toggling `Mute` on a stack layer or holding `Locate` on a patched fixture
  - Single compact `+` buttons to append a new Bank, Scene, Group, Tab, or FX layer
- **Route Secondary & Destructive Actions to `onContextMenu`:** Place per-item management actions in the element's right-click menu:
  - Authoring & organization: `Rename…`, `Edit…`, `Duplicate`, `Move Earlier / Later` (`Up / Down / Left / Right`), `Update from Current`, `Order Rule`, `Set Track Type`, and `Reset Height / Rotation / Scale`
  - Cross-workspace jumps & bindings: `Bind Key / MIDI…`, `Pop Out Window`, `Send to Tab`, `Inspect Profile in Fixtures`, `Jump to Child Scene`, and `Rig Check…`
  - Destructive actions: `Delete`, `Remove`, and `Unpatch` (always placed last after a `<ContextMenuSeparator />` with `danger` styling)
- **No Duplicate Menu-Trigger Buttons:** When a header, tab, pill, or row already opens a right-click context menu, do not render an extra inline `ChevronDown` or `⋯` button next to it that opens the same menu.
- **Single Hero CTA in Inspector Footers:** Keep inspector footers to at most one primary hero button (e.g., `Patch in Show` in `FixtureBuilder.tsx`); move secondary file/authoring actions (`Edit Fixture / Edit as Template`, `Export JSON`, `Delete`) onto the catalog row and inspector right-click menu.
- **Auto-Hide Idle Detail Sidebars When Right-Click Covers Fast Edits:** When right-clicking cells handles quick in-place actions (such as `Park at Current / 255 / 0`, `Unpark`, and `Inspect in Patch` in `DmxMonitor.tsx`), auto-hide secondary detail sidebars (`Channel Park Inspector`) until an item is explicitly left-clicked so dense grids can use the full width.

---

## 2. Live-Safety & Transport Controls That Must Stay Visible

Never hide time-critical live performance, transport, or physical safety controls behind a right-click menu:

- **Global Safety & Output (`TopStatusBar.tsx`):** `BLACKOUT`, `Grand Master`, `TX` output toggle, `FOH Lock`, and active `LOCATE` / `PARK` emergency release badges must always remain 1-click visible.
- **Live Busking & Show Transport:** Live `Stop All`, `Save Look`, `Tap Tempo / Sync Tap`, `Speed Master` multipliers and `FRZ`, Cue List `BACK / GO / STOP`, Color Mix `Release All`, Timeline `Play / Pause / Return to Start`, Patch `Locate` hold buttons, and Hazer `SAFE / ARMED` + `E-STOP ALL` interlocks must remain direct 1-click targets.
- **FOH Show Lock Guarding:** When `fohShowLock` is active, right-click menus on Live surfaces must hide or disable all show-mutating and destructive items (`Edit`, `Rename`, `Duplicate`, `Move`, `Bind`, `New`, `Delete`), while keeping safe runtime actions (`Reset Level`, `Pop Out Window`) accessible.

---

## 3. Shared `<ContextMenu>` Primitive, Pointer Guards & Touch Parity

- **Use `src/components/ui/ContextMenu.tsx` Exclusively:** Implement all context menus with `<ContextMenu>`, `<ContextMenuItem>`, `<ContextMenuSeparator>`, and `<ContextMenuLabel>` from `src/components/ui` — never hand-roll ad-hoc `fixed z-50` menu `<div>`s with custom row padding, divergent colors, or unclamped screen coordinates.
- **Uniform Menu Anatomy:**
  - `h-7` (`28px`) item rows using native `<button type="button">` semantics (preserving `getByRole("button")` accessibility and test queries)
  - `w-3.5 h-3.5` left icon slot, right-aligned `shortcut` / status hint, and `danger` (`text-signal`) styling for destructive items
  - Automatic viewport-edge clamping (`clampMenuCoords`) and `Escape` / outside-click dismissal (checking `target instanceof Node` before `ref.current.contains(target)`)
- **Right-Click Selection & Canvas Pointer Guards:**
  - On interactive canvases (`FixtureGrid2D.tsx`, `TimelineEditor.tsx`), guard `onPointerDown` with `if (e.button === 2) return;` so right-clicking never clears active selections or starts a marquee/drag before `onContextMenu` fires.
  - Right-clicking an unselected row or canvas fixture should select that target (unless part of an existing multi-selection) before opening its context menu.
- **Touchscreen Parity (`createTouchLongPressHandlers`):** On touch-capable Live controls (such as `LiveFaderBank.tsx`), pair `onContextMenu` with `createTouchLongPressHandlers` (`~450 ms` touch hold, cancelled if pointer moves `> 10 px`) so touchscreen busking setups can open context menus without a mouse.
