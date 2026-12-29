---
name: ui-redundancy-check
description: >-
  Audit TaktLight's UI across all workspaces, menus, popovers, and modals to find
  duplicate buttons, sliders, toggles, or menus producing the same result, present
  a gated REMOVE vs. KEEP argumentation table, and cleanly remove unapproved
  redundancies alongside Vitest coverage, E2E locators, and docs/screenshots. Use
  whenever asked to check UI redundancy, deduplicate controls, simplify workspace
  panels, or review new UI changes for duplicate controls.
---

# TaktLight UI Redundancy Check & Control Deduplication

Enforce TaktLight's **One Canonical Control Per Outcome** rule alongside `.agents/rules/ui-and-feature-uniformity.md`: whenever a button, `NumericSlider`, toggle, dropdown, menu item, or action trigger produces the same user result in more than one place, remove the duplicate unless it satisfies the strict live-operation exception bar below.

---

## Phase 1: Dual-Pass Redundancy Discovery

Never rely on grep or memory alone. Execute **both** discovery passes so neither shared-handler duplicates nor differently-wired duplicates slip through.

### Pass 1A — Code-Level Action & Command Call-Graph Matrix

Map every interactive user outcome across `src/components/*.tsx` and `src/store/useTaktStore.ts`:

1. Enumerate all store actions (`useTaktStore((s) => s.<action>)`), direct `invoke("<command>")` calls, file inputs (`<input type="file">`), and custom window events (`takt:*`) across:
   - **Global Chrome:** `TopStatusBar.tsx`, `BottomNavBar.tsx`
   - **5 Bottom-Dock Workspaces:**
     - `Patch`: `PatchView.tsx`
     - `Studio`: `StudioWorkspace.tsx`, `FixtureGrid2D.tsx`, `PalettesAndControls.tsx`, `SceneAndFxManager.tsx`, `TimelineEditor.tsx`, `TimelineRightInspector.tsx`, `AutoTimelinePanel.tsx`, `ClipAutomationDrawer.tsx`
     - `Live`: `LiveControlView.tsx`, `LiveStagePreview2D.tsx`, `EnergyAutoPilotPanel.tsx`, `HazerSafetyPanel.tsx`
     - `Fixtures`: `FixtureBuilder.tsx`
     - `Monitor`: `DmxMonitor.tsx`, `JitterHistogram.tsx`
   - **Modals:** `AutomationSettingsModal.tsx`, `ColorPaletteBuilderModal.tsx`, `KeyboardShortcutsModal.tsx`, `MissingAudioModal.tsx`, `MissingFixtureModal.tsx`, `ReleaseCheckModal.tsx`
2. Flag every state mutation or user outcome bound to **two or more** distinct visible UI controls (either across different views or within the same view, such as a panel button + redundant header/context button).

### Pass 1B — Live WebView2 DOM & Visual Sweep

Inspect the running native Tauri desktop application via CDP to catch controls wired through separate local handlers that achieve the same user-facing outcome:

1. Start TaktLight with CDP enabled (`npm run dev:debug:prebuilt` or `npm run dev:debug`).
2. Use [ui-driver.mjs](../real-app-workflow-test/scripts/ui-driver.mjs) to walk all 5 bottom-dock tabs (`Patch`, `Studio`, `Live`, `Fixtures`, `Monitor`), open `TopStatusBar` menus (`File`, `View`, `Help`, USB-DMX popover), and open modals:
   ```powershell
   node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs status
   node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs snapshot
   node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs screenshot C:/Users/<user>/.../scratch/tab-audit.png
   ```
3. Inspect screenshots with `read_file` to spot visual or functional control duplication within toolbars, headers, empty states, and inspector sidebars.
4. Shut down `dev:debug` cleanly when finished if you launched it for the sweep.

---

## Phase 2: Canonical Ownership & Strict Exception Policy

Evaluate every multi-location control against TaktLight's canonical workspace architecture:

| Surface | Canonical Responsibilities (Exclusive Owner) |
| :--- | :--- |
| **`TopStatusBar`** | Global safety (`BLACKOUT`, `Grand Master`), Ethernet NIC & TX output toggle, USB-DMX quick-status popover, `44.0 Hz` telemetry pill, global `File` / `View` / `Help` menus, global `Undo` / `Redo`, and 1-click live emergency release badges (`Clear Parked`, `LOCATE`). |
| **`Patch`** | Fixture library selection, DMX patching, 512-channel collision grid, per-universe Art-Net / sACN / USB-DMX routing, fixture roles, calibration, and benchtop Locate/Identify. |
| **`Studio`** | 2D Stage Grid spatial layout, fixture/cell Groups, Color & Dimmer Palettes, Bank/Scene/FX authoring, and Timeline / Auto-Timeline editing. |
| **`Live`** | Multi-scene live busking pads, `Release All`, Tempo Tap / Sync Tap, live BPM & Speed Master / Freeze, momentary Flash / Strobe, Group Dimmer Masters, 2D Live Stage Preview, Live Audio / External Sync, MIDI Learn & Banking, Hazer Safety, and Energy Auto-Pilot configuration. |
| **`Fixtures`** | OFL fixture profile visual authoring, schema validation, and user `.json` profile import/management. |
| **`Monitor`** | Live 512-channel DMX byte matrix, Channel Park inspector, ArtPoll discovered node table, and 44 Hz jitter histogram. |

### Allowed "Strong Argumentation" Exceptions (High Bar)

Mark a multi-location control **`KEEP (Justified Exception)`** **only** when it satisfies one of these strict operational criteria:

1. **Zero-Tab-Switch Live Safety & Status Pills in `TopStatusBar`:**
   - `BLACKOUT`, `Grand Master`, and 1-click `Clear Parked` / `LOCATE` on active override badges in `TopStatusBar` **may** coexist with deep inspection panels in `Monitor` (`park-inspector`) and `Patch`, because a live operator cannot switch tabs during an emergency override release.
   - **One-way rule:** Workspace views must **never** duplicate `BLACKOUT` or `Grand Master`, and `TopStatusBar` must not duplicate workspace-local transport like `Live`'s Energy Auto-Pilot player.
2. **Minimal Single-Scene Authoring Preview in `Studio`:**
   - `Studio` may retain a minimal single-scene authoring preview so an author immediately sees FX/color edits on the 2D Stage Grid without flipping to `Live` after every slider adjustment.
   - Multi-scene busking decks, `Release All`, Tempo/Sync Tap, Speed Master, Flash/Strobe, and live performance controls belong **exclusively** in `Live` and must be removed from `Studio`.
3. **Complementary Non-Visual Modalities:**
   - Keyboard shortcuts (`Ctrl+N`, `Ctrl+O`, `Ctrl+S`, `Ctrl+Z`, `Ctrl+Y`, `T`, mapped scene keys) and hardware MIDI bindings paired with **one** canonical visible UI control are complementary input modalities, **not** UI redundancy.

### Mandatory `REMOVE` Categories (Reject Weak Justifications)

Never accept "convenience", "saving one click during setup", or "existing test uses that selector" as justification:

- **Duplicate global File / Project / Undo controls inside workspace views:** Sub-views (such as `PatchView` or `StudioWorkspace`) must **not** render duplicate `Undo`, `Redo`, `Save`, `Export .takt.xml`, `Import .takt.xml`, or bundle buttons already owned by `TopStatusBar`.
- **Duplicate parameter sliders/buttons across or within panels:** Two visible buttons, toggles, or `NumericSlider` controls mutating the same authored field or runtime parameter in the same view (or across authoring views) must be consolidated to a single canonical control.
- **Duplicate navigation buttons** that merely mirror `BottomNavBar` tabs without carrying unique status/telemetry context.

---

## Phase 3: Mandatory Audit Gate (Present Before Deleting)

Unless the user explicitly instructed immediate removal of a specific pre-approved control, **pause after Phase 2** and present the complete Redundancy Audit Table for user sign-off before editing production components:

| Outcome / Store Action | Current UI Locations (`file://` + lines) | Canonical Home | Verdict | Argumentation & Downstream Impact |
| :--- | :--- | :--- | :--- | :--- |
| *Example: Undo Show (`undoShow`)* | [TopStatusBar.tsx](file:///.../TopStatusBar.tsx) (global toolbar)<br>[PatchView.tsx](file:///.../PatchView.tsx) (patch header) | `TopStatusBar` | **REMOVE** (`PatchView`) | `TopStatusBar` Undo/Redo is visible on every tab including `Patch`; sub-view duplicate adds clutter. Update `e2e/tauri.smoke.spec.ts` & `PatchView.test.tsx`. |
| *Example: Clear Parked (`clearParkedChannels`)* | [TopStatusBar.tsx](file:///.../TopStatusBar.tsx) (active park badge)<br>[DmxMonitor.tsx](file:///.../DmxMonitor.tsx) (`park-inspector`) | `Monitor` + `TopStatusBar` emergency badge | **KEEP** | Badge only appears while channels are actively overriding DMX; live operator on `Live` needs 1-click emergency unpark without tab switch. |

Ask the user to confirm which `REMOVE` items (or disputed `KEEP` items) to execute before proceeding to Phase 4.

---

## Phase 4: Clean Removal & Mandatory Downstream Verification

Once the user approves the removal list, execute all cleanup steps completely:

1. **Component & State Cleanup:**
   - Remove the redundant JSX elements, orphaned local state/refs, unused event handlers, unused Lucide icon imports, and dead CSS/test-id hooks.
   - Preserve AGE Design System V1.0 layout spacing, tokens (`void`, `pitch`, `slate-dark`, `ink`, `slate`, `steel`, `fog`, `mist`, `frost`, `ember`, `burnt`, `cobalt`, `plum`, `pine`, `signal`), and keyboard shortcuts.
2. **Unit, Component & Coverage Gate:**
   - Update affected component tests in `src/components/__tests__/*.test.tsx` to test the canonical control and remove assertions targeting deleted duplicates.
   - Run TypeScript and the V8 coverage gate (`src/components/*.tsx >= 95%` lines/statements & `>= 80%` branches; `src/lib/*.ts >= 85%` lines & `>= 78%` branches):
     ```powershell
     npx tsc --noEmit
     npm run test:coverage
     ```
3. **E2E Selector Migration:**
   - Search `e2e/**/*.ts` and `scripts/capture-doc-screenshots.mjs` for any `data-testid`, `aria-label`, or role/text locator referencing removed controls, and point them to the canonical control (e.g., `TopStatusBar` `Undo` or `File` menu).
   - Run affected Playwright suites (`npm run test:e2e`, `npm run test:ui-layout`, and `npm run test:e2e:tauri` against `dev:debug`).
4. **Documentation, Help Links & Screenshots:**
   - Update `docs/guide/{quickstart,workspaces,starter-shows}.md`, `docs/howto/{show-programming,hardware-and-network,troubleshooting}.md`, and `docs/FEATURES.md` wherever removed controls were mentioned.
   - Verify contextual `<HelpLink>` anchors (`src/lib/helpLinks.ts`) and run:
     ```powershell
     node scripts/check-docs-links.mjs
     ```
   - Regenerate any affected screenshots under `docs/assets/screenshots/*.png` (`node scripts/capture-doc-screenshots.mjs` or live CDP capture) and inspect them with `read_file` to confirm the removed duplicate is gone visually.
