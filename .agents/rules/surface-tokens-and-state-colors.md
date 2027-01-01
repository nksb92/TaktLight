---
description: Binding visual uniformity rules for TaktLight covering semantic state colors (`Selected` vs. `Live` vs. `Fault`), zero stock-Tailwind hues, 3-tier surface elevation/borders, and `focus-visible` keyboard rings.
---

# TaktLight — Surface Elevation, Token Purity & State-Color Rules

Every workspace (`Fixtures`, `Patch`, `Studio`, `Live`, `Monitor`), inspector, and modal must use the exact same visual state grammar, AGE Design System V1.0 color tokens, surface depth hierarchy, and focus indicators.

---

## 1. Unified Semantic State-Color Grammar

An entity's state must look identical whether viewed in `Studio`, `Live`, `Patch`, `Timeline`, or `Monitor`:

- **Live / Outputting DMX (`ACTIVE`):** `ember` (`border-ember`, `bg-ember/20`–`bg-ember/25`, and/or `bg-ember` live status dot). Never style normal running scenes in `signal` red.
- **Selected for Inspection or Editing (Authoring Focus):** `frost` or `cobalt` outline/ring on a `slate` surface (`bg-slate border-frost` or `border-cobalt ring-1 ring-cobalt/70`), keeping authoring selection visually distinct from live DMX output (`ember`). When an item is **both** live and selected for editing, combine `ember` active fill/border with a crisp `frost` selection ring.
- **Healthy / Armed-Ready / Validated:** `pine` (`border-pine`, `bg-pine/20`, or `bg-pine` indicator dot).
- **Secondary Category / Spatial / Group Accents:** `cobalt` and `plum` (e.g., Groups, 2D Gizmos, blind preview, or category badges—respecting the single-accent-per-panel rule in `.agents/rules/ui-and-feature-uniformity.md`).
- **Emergency, Override, Fault & Destructive Only:** Reserve `signal` (`#CC0000`) strictly for `BLACKOUT`, `E-STOP`, `Channel Park` overrides, hardware/network/validation errors (`NET ERR`, `USB ERR`, address collisions), and destructive actions (`Delete`, `Remove`, `Unpatch`).

---

## 2. Zero Stock-Tailwind Color Scales in UI Chrome

- **AGE Tokens Exclusively:** All UI chrome, borders, text, badges, sliders, menus, and timelines must use configured AGE tokens (`void`, `pitch`, `slate-dark`, `ink`, `slate`, `steel`, `fog`, `mist`, `frost`, `ember`, `burnt`, `cobalt`, `plum`, `pine`, `signal`).
- **Prohibited Default Tailwind Scales:** Never use stock Tailwind color classes (`*-amber-*`, `*-yellow-*`, `*-orange-*`, `*-red-*`, `*-rose-*`, `*-pink-*`, `*-sky-*`, `*-blue-*`, `*-indigo-*`, `*-purple-*`, `*-violet-*`, `*-emerald-*`, `*-green-*`, `*-teal-*`, `*-cyan-*`, `*-gray-*`, `*-zinc-*`, `*-neutral-*`, `*-stone-*`) in UI chrome.
- **Narrow Literal-Color Exception:** Raw hex or RGB values are permitted **only** when rendering literal lighting/DMX color data (color picker canvases, RGBW channel fader indicators, 3-band audio waveform crossovers, and user-authored palette/bank color swatches).

---

## 3. Three-Tier Surface Elevation, Border & Radius Hierarchy

Maintain a consistent 3-layer depth model across all five workspaces:

1. **Layer 0 — Recessed Canvas, Matrix & Waveform Wells:**
   - Use `bg-void` (2D stage canvases, vertical fader tracks) or `bg-pitch` (512-channel DMX matrices, timeline lanes, scrollable data wells).
2. **Layer 1 — Primary Workspace Pane Shells:**
   - Use `bg-slate-dark border border-steel rounded-panel` with a standard `1px` `border` everywhere (never mix `border-[1.5px]` or `border-2` on pane shells).
   - Pane headers use a uniform `h-8 bg-slate border-b border-steel px-2.5 flex items-center justify-between` bar.
3. **Layer 2 — Interactive Controls, Cards, Tiles & Inputs Inside Panes:**
   - Use `bg-ink border border-steel rounded` (`hover:border-fog` at rest; semantic accent border when active).

---

## 4. Uniform `focus-visible` Keyboard Focus Rings

- **Keyboard-Visible, Pointer-Clean:** Apply `focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember` across interactive controls (`<button>`, `<input>`, `<select>`, `<textarea>`, `<Switch>`, `<ContextMenuItem>`).
- **Never Strip Focus Without a `focus-visible` Replacement:** Do not place bare `outline-none` or `focus:outline-none` on interactive elements without a `focus-visible:*` border/ring indicator, and prefer `focus-visible:*` over `focus:*` on buttons/tabs so mouse and touch clicks do not leave sticky focus rings behind.
