# TaktLight — Complete End-to-End AI Workflow Testing Specification

This document is an exhaustive, self-contained specification of **every user, operator, show-programming, hardware/network, and external-automation workflow** in **TaktLight**. It is designed for an autonomous AI testing agent to execute systematically against the live native Tauri desktop binary (`taktlight-app`, Rust + WebView2/WebKitGTK).

---

## 0. Test Harness, Anti-Cheat Rules & Execution Protocol

When testing TaktLight as an AI model, follow the repository's real-app interactive testing rules (`.agents/skills/real-app-workflow-test/SKILL.md`):

### 0.1 Hard Anti-Cheat Rules
1. **Real Native Tauri Binary Only:** Run against the compiled native Tauri process (`isTauri === true`, `connectedMode === "tauri"`), never Vite-only browser simulation.
2. **Real UI Interactions Only:**
   * Drive all workflows through real UI inputs: mouse clicks, right-clicks, double-clicks, pointer drags (canvases, splitters, sliders, faders, gizmos), mouse wheel zoom, keyboard shortcuts, `<select>` changes, file drops/uploads, and native OS menu dialogs queued via `queue-dialog`.
   * **NEVER** call `invoke(...)`, `useTaktStore.getState().*`, `taktlight-mcp` tools, or HTTP/WebSocket endpoints to set up state or perform UI workflow steps.
   * *Exception:* **Section 13 (Local HTTP/WS API, MCP & Touch Web Remote)** explicitly tests external API/MCP/WebSocket/Remote clients — even then, enabling the Local API and configuring the Bearer Token/PIN **must** be performed through the real `Settings → Automation & API` UI first.
3. **Allowed Passive Read-Only Verification:**
   * Visual screenshots (`ui-driver.mjs screenshot <path>`) inspected by the AI vision model at key workflow milestones.
   * Accessibility/DOM snapshots (`ui-driver.mjs snapshot`).
   * Console & page error monitoring (`0` `console.error` or uncaught `pageerror` tolerated).
   * Read-only test bridge (`ui-driver.mjs read-bridge status|dmx|nonzero-dmx|patch|scenes|fx|timelines|cells|canvas-geometry`).
   * Passive UDP wire sniffing on Art-Net `UDP 6454` and sACN `UDP 5568` (`node scripts/dmx-sniffer-cli.mjs`).

### 0.2 Launch & Driver Quick Reference
```powershell
# 1. Start native Tauri app with WebView2 CDP on 127.0.0.1:9222
npm run dev:debug
# (Wait for stdout: TAKTLIGHT_CDP_READY http://127.0.0.1:9222)

# 2. Verify native Tauri attachment & 44.0 Hz engine loop
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs status

# 3. Core driver actions
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs snapshot
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs screenshot <path.png>
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs click "<locator>" [--right] [--double]
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs hover "<locator>"
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs drag "xy:x1,y1" "xy:x2,y2" --steps 10
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs wheel "<locator>" 0 -240
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs fill "<locator>" "<text>" --enter
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs select "<locator>" "<value>"
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs press "<KeyCombo>"
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs queue-dialog "<filepath>"
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs synth-wav <out.wav> --duration 30 --bpm 128
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs read-bridge <command> [args...]
```

### 0.3 Verdict Categories per Workflow
Record one verdict per workflow ID (`WF-*`):
* `PASS` — UI interaction, visual state, 44 Hz telemetry, and DMX bytes match expected behavior with `0` console errors.
* `FAIL` — Broken control, wrong DMX evaluation, state loss, crash/error, or layout overlap/clipping.
* `FRICTION` — Works functionally, but UX/focus/copy/documentation diverges or requires awkward workarounds.
* `SKIPPED_NO_HARDWARE` — Physical-only step (e.g., physical USB-DMX dongle, physical MIDI controller, physical Stream Deck, or physical RDM responder) when no hardware is attached; all corresponding UI states, presets, and simulated/loopback paths must still be tested.

---

## 1. First Launch, Onboarding & Project Lifecycle (`WF-01`)

### `WF-01.1` — Cold Launch, 44 Hz Engine Boot & Getting Started Tour
* **Precondition:** Fresh project with `0` patched fixtures, FOH Lock OFF.
* **Steps:**
  1. Verify app boots with `isTauri: true`, `44.0 Hz` telemetry pill advancing (`droppedFrames === 0`), `TX OFF` (or passive state), `Grand Master = 100%`, `BLACKOUT = OFF`.
  2. Verify the non-blocking 5-step **Getting Started** drawer auto-opens (`Browse / Add Fixture` → `Patch & Network Output` → `Arrange 2D Stage & Groups` → `Build a Scene / FX in Studio` → `Perform in Live & Monitor DMX`).
  3. Click each step's **`Go there`** button; verify workspace navigation switches and an orange `ember` spotlight ring highlights the target UI region without blocking clicks.
  4. Collapse/expand the drawer, close it (verify `"Don't show again"` switch option), and reopen it via **`Help → Getting Started`**.
  5. Click **`Load Starter Show`** in Step 1 and confirm a starter show loads cleanly and updates checklist progress.

### `WF-01.2` — Curated Starter Shows (Empty-Patch Strip & File Menu)
* **Steps:**
  1. Create a `File → New Project` (`Ctrl+N`).
  2. In `Patch`, verify the **Empty-Patch Quickstart Strip** appears when `0` fixtures are patched.
  3. Test 1-click loading from the Quickstart Strip and via `File → Open Project...` (`queue-dialog`) for all curated shows in `examples/`:
     * `examples/starter_wash_rig.takt.xml` (8× 1-seg washes, palettes, sequences, key bindings)
     * `examples/pixel_bar_fx_showcase.takt.xml` (6× 24-seg pixel bars, 1D orders, cell masks, 2D shaders)
     * `examples/autopilot_club_rig.takt.xml` (role-tagged fixtures, Auto-Pilot banks, `Club Electronic` & `Warm Lounge` profiles)
     * `examples/timeline_automation_demo.takt.xml` (multi-track timeline, Speed/Dimmer Bezier curves, A/B loop, section markers)
     * `examples/moving_head_club_rig.takt.xml` (Position/Beam palettes, mirrored `StageBounds`, `Motion2D` scenes)
     * `examples/live_control_demo.takt.xml` (full-rig live busking & Auto Timeline demo; verify Missing Audio prompt if external MP3s are absent)
  4. Confirm zero missing-fixture errors on the built-in `RLCV3` starter shows and verify triggering scenes drives non-zero DMX bytes.

### `WF-01.3` — New, Save, Save As, Open, Open Recent & Close Project (`.takt.xml`)
* **Steps:**
  1. Patch a fixture and make a scene edit (dirtying the project).
  2. Queue a temporary path and click **`File → Save As...`** (`Ctrl+Shift+S`); verify valid `<TaktLightShow>` XML is written to disk and dirty state clears.
  3. Make another edit and press **`Ctrl+S`** (`File → Save`); verify in-place save updates the file without prompting for a new path.
  4. Click **`File → New Project`** (`Ctrl+N`), then open **`File → Open Recent`** and reload the saved project; verify fixture count and scenes match.
  5. Test **`File → Close Project`** and verify project resets cleanly to an empty untitled show.

### `WF-01.4` — Unsaved-Changes Guard Modal
* **Steps:**
  1. Modify an authored show entity (e.g., patch a fixture or add a scene) so `isDirty` is true.
  2. Trigger `File → New Project` or `File → Open Project...`.
  3. Verify the **Unsaved Changes Confirmation Modal** intercepts the action; test **Cancel** (stays in current show) and **Discard / Continue** (proceeds cleanly).

### `WF-01.5` — Portable Show Bundles (`.takt.zip` Export & Import)
* **Steps:**
  1. Build or load a show containing: (a) a custom user OFL fixture profile (`user/*.json`), (b) patched instances, and (c) a Timeline with a synthesized WAV file (`synth-wav`).
  2. Queue `<scratch>/bundle_test.takt.zip` and click **`File → Export Bundle (.takt.zip)...`**.
  3. Verify the `.takt.zip` archive exists and contains `show.takt.xml`, `fixtures/`, `audio/`, and SHA-256 `manifest.json`.
  4. Reset to `File → New Project`, queue `<scratch>/bundle_test.takt.zip`, and click **`File → Import Bundle (.takt.zip)...`**.
  5. Verify custom fixture, patched rig, scenes, and timeline audio load cleanly in one undoable transaction (`Ctrl+Z`).

### `WF-01.6` — Missing Fixture Recovery, Missing Audio Relinking & `.autosave` Crash Recovery
* **Steps:**
  1. **Missing Fixture Modal:** Open a `.takt.xml` referencing an unbundled fixture ID not in `fixtures/user/`. Verify `MissingFixtureModal` opens; test searching the 2,221-profile catalog to remap, importing a local `.json` profile, or removing orphaned instances cleanly.
  2. **Missing Audio Modal:** Open a `.takt.xml` whose timeline `<AudioClip>` points to a moved WAV file (matching SHA-256 hash in another folder). In `MissingAudioModal`, use **Scan Folder** on the new folder and verify SHA-256 relinking restores waveform & playback.
  3. **Autosave & Crash Recovery:** Confirm `Settings → Project & Safety → Autosave` is `ON`, perform 20+ edits (or wait 60 s) so `.autosave` writes, and verify the startup recovery banner restores snapshot state when an uncleaned `.autosave` is present.

---

## 2. Global Top Bar, Navigation, Settings & Safety Interlocks (`WF-02`)

### `WF-02.1` — Bottom Navigation Dock & Workspace Hotkeys
* **Steps:**
  1. Click each tab in the centered Bottom Navigation Dock in order: **`Fixtures`**, **`Patch`**, **`Studio`**, **`Live`**, **`Monitor`**.
  2. Press **`Alt+1`**, **`Alt+2`**, **`Alt+3`**, **`Alt+4`**, **`Alt+5`** and verify workspace switching matches the 5 dock tabs.

### `WF-02.2` — Global Undo / Redo Discipline (`ShowState` vs. `RuntimeControl`)
* **Steps:**
  1. Perform authored mutations (patch fixture, move on 2D grid, create scene). Verify Top Bar **Undo** button enables; test clicking **Undo** / **Redo** and pressing **`Ctrl+Z`** / **`Ctrl+Y`** (and `Ctrl+Shift+Z`).
  2. Perform live runtime actions (`Grand Master`, `BLACKOUT`, trigger scene in `Live`, `Tap Tempo`, `Speed Master`, `Channel Park`). Verify Undo history is **not** polluted and `.takt.xml` is **not** dirtied by runtime-only actions.

### `WF-02.3` — Grand Master, Global BLACKOUT (`Shift+B`) & Output Toggle (`TX ON/OFF`)
* **Steps:**
  1. Trigger an active full-white scene (`DMX = 255`).
  2. Drag **Grand Master** to `50%` and `0%`; verify evaluated DMX dimmer output scales proportionally (`~128`, `0`), then restore to `100%`.
  3. Click **`BLACKOUT`** in the Top Bar (and test **`Shift+B`** keyboard toggle); verify all lighting DMX channels drop immediately to `0` while active scenes remain running underneath, and restore cleanly when disengaged.
  4. Select `Offline` vs. `Auto` / NIC in **Network Output Adapter** dropdown and toggle **Output (`TX ON` / `TX OFF`)**; verify `44.0 Hz` loop continues smoothly without frame drops or UI stalls.

### `WF-02.4` — FOH Show Lock & Top Bar Warning Badges (`LOCATE`, `PARK`)
* **Steps:**
  1. Engage **`FOH LOCK`** in the Top Status Bar.
  2. Verify the UI switches/locks strictly to **`Live`**, disabling `Fixtures`/`Patch`/`Studio` navigation (`Alt+1..3` blocked), `Live` Edit Mode, `Settings`, and destructive `File` menu items, while live busking pads, faders, Grand Master, and Blackout remain operational. Disengage **`FOH LOCK`**.
  3. In `Patch`, `Shift+Click` **Locate** on a fixture; verify the amber **`LOCATE`** badge appears in the Top Bar and clicking it releases Locate immediately.
  4. In `Monitor`, park a channel; verify the **`PARK: 1 CH`** badge appears in the Top Bar, clicking the badge body jumps to `Monitor`, and clicking its inline **`×`** clears all parked channels.

### `WF-02.5` — Unified Settings Modal (`Ctrl+,`), UI Scaling & Help / Shortcuts (`?`)
* **Steps:**
  1. Press **`Ctrl+,`** (or click **`⚙`** in Top Bar) to open **Settings**.
  2. **Appearance & Layout:** Test UI Scale slider/presets (`90%–130%`) and **`Ctrl++` / `Ctrl+-` / `Ctrl+0`** shortcuts; toggle **Show Help Tooltips**, **Show FX Inspector**, **Show 2D Grid & Bottom Dock**; resize workspace splitters, then click **Reset Layout** and verify default pane widths restore.
  3. **Project & Safety / Live Audio / Auto-Pilot / Automation & API / External Control / Updates:** Step through every tab, verifying fixed modal height, zero layout overflow, and clean `Escape` dismissal.
  4. Press **`?`** (and test `Help → Keyboard Shortcuts`) to open/close `KeyboardShortcutsModal`.
  5. Test contextual **`<HelpLink>`** (`?` icon buttons) across workspaces and `Help → Check for New Releases...` (confirm read-only check never auto-downloads binaries and fails silently offline).

---

## 3. Fixtures Workspace — Offline Catalog, Converters & OFL Creator (`WF-03`)

### `WF-03.1` — Unified 2,221-Profile Offline Database Search, Filters & Favorites
* **Steps:**
  1. Open **`Fixtures`** (`Alt+1`). Drag the vertical `<SplitHandle>` between **Unified Fixture Database** and **Profile Inspector**, then double-click it to reset.
  2. Search by manufacturer/model and quick aliases (`rlcv3`, `generic`, `adj`, `cameo`, `mh`, `glp`, `jb`).
  3. Filter across **`All` | `Custom` | `Standard` | `OFL` | `QLC+`**, combine with **`★ Favorites`**, **Category** dropdown, and **Channel Count** range.
  4. Toggle **`★`** (Favorite) on a profile; verify it pins to the top in both `Fixtures` and `Patch`.
  5. Select a multi-mode fixture in the list; inspect its DMX mode comparison tabs (`Ch 1..N` expanded channel & trait table) in the right **Profile Inspector**.
  6. Click **`Patch in Show`** and verify TaktLight switches to `Patch` with that exact profile and mode preselected (without cluttering `fixtures/user/` with unmodified catalog clones).

### `WF-03.2` — Importing `.json` (OFL), `.qxf` (QLC+) & `.gdtf` Profiles
* **Steps:**
  1. Import/drop a valid Open Fixture Library `.json` file, a QLC+ `.qxf` XML file, and a `.gdtf` archive into **`Fixtures`**.
  2. Verify pure-Rust conversion completes in `< 5 ms`, adds the converted fixture under **`Custom`**, and renders all modes/channels accurately in **Profile Inspector**.
  3. Test **`Export JSON`** and right-click **`Delete`** (confirming confirmation dialog and protection when a custom profile is currently patched in the active show).
  4. Click the **`AI Convert`** header button; verify the popover opens with **`Copy Prompt`** and **`MCP / API`** shortcut.

### `WF-03.3` — Rust-Backed OFL Fixture Creator (Wash, Multi-Cell Matrix & 16-Bit Moving Head)
* **Steps:**
  1. Click **`+ Create Custom Fixture`**.
  2. **Template 1 — Static Wash:** Pick `RGBW Wash`, reorder channels via drag-and-drop, verify modes auto-sync, check **`OFL VALID`** badge and **Live DMX Channel Map**, and save.
  3. **Template 2 — Multi-Cell Pixel Bar:** Pick `8-Cell Pixel Bar` (or enable **Multi-Cell Matrix**), test `Pixels X × Y` (`Z` under *Advanced*), toggle **`Per Pixel`** vs. **`Per Channel`** grouping, mark per-cell channels (`Px` / `$pixelKey`), verify expanded cell count in the live map, and save.
  4. **Template 3 — 16-Bit Moving Head:** Pick `Moving Head Spot`, verify 16-bit coarse/fine (`16b`) Pan & Tilt pairing, add/edit **Color Wheel** slots (with hex colors) and **Gobo Wheel** slots, add capability ranges (`[0..255]`, `ShutterStrobe`, `Zoom`, `Focus`, `Prism`), toggle **Raw OFL JSON** view and back (verifying lossless round-trip), then click **`Save & Patch`** to jump directly into `Patch`.
  5. Right-click an existing catalog fixture and test **`Edit as Template`** (Copy-on-Edit fork into `Custom`) and **`Edit Fixture`** on an existing Custom fixture.

---

## 4. Patch Workspace — Universes, 512-Ch Grid, Modes & Calibration (`WF-04`)

### `WF-04.1` — Multi-Universe Protocol Configuration (`U1`–`U64`, Art-Net, sACN, USB-DMX)
* **Steps:**
  1. Open **`Patch`** (`Alt+2`). Click **`+ Universe`** to add `U2` and `U3`; verify universe tabs scroll cleanly.
  2. Configure **`U1` as Art-Net v4**: test **Broadcast** vs. **Unicast** (enter target IPv4 e.g. `127.0.0.1` or `2.0.0.10`), and verify `Net (0..127)`, `SubNet (0..15)`, `Uni (0..15)` fields (`U1` defaults to `0/0/0`).
  3. Configure **`U2` as sACN (E1.31)**: test **Multicast** (`239.255.0.2`) vs. **Unicast**, 1-based sACN universe (`1..63999`), and **Priority** (`0..200`, default `100`).
  4. Configure **`U3` as USB-DMX**: test **ENTTEC DMX USB Pro** (`Port 1` & Mk2 `Port 2`) and **Open DMX / FTDI**, device matching (`Auto`, serial number, OS port hint), and **Rescan** button.

### `WF-04.2` — Patching via Footer Controls, Drag-to-Grid & Quickstart Cards
* **Steps:**
  1. On an empty show, click one of the **Quickstart Generic Rig** cards (e.g., `4× Generic RGBW`) and verify atomic patching + `Ctrl+Z` undo.
  2. Search `RLCV3` (or an OFL/QLC+ database fixture) in the left **Fixture Picker** (`All | ★ Fav | In Show`).
  3. Drag the profile directly onto channel `17` of the **512-Channel Grid**; verify live footprint/collision ghost preview and drop to patch.
  4. Use the bottom **Patch Controls** footer: choose **Mode** (`24 Segments (RGB + Dimmer)` = 73 ch), **Name Prefix** (`Tube`), optional **Group** (`All Tubes`), **Qty** (`4`), **Universe** (`1`), **Address** (`1`), and click **Patch Fixtures**.
  5. Test **Rollover (`R`)** switch: verify default is **OFF** (preventing unintended cross-universe splits), then toggle **ON** + **`Dual View`** to inspect cross-universe rollover behavior near channel `512`.

### `WF-04.3` — Re-Addressing, Renaming & In-Place DMX Mode Switching (Conflict Resolution)
* **Steps:**
  1. Select a patched fixture on the 512-channel grid or **Patched Rig Table**.
  2. In the right **Fixture Inspector**, rename the fixture (`ShowCommand::RenameFixture`), change its numeric **Universe / Address**, and test **`Pick Address on Grid`** (click-to-move with header status pill) plus drag-and-drop moving on the 512-channel grid.
  3. **In-Place DMX Mode Switch:** Select Fixture 1 when Fixture 2 is patched immediately after it, and switch Fixture 1 to a wider DMX mode (e.g., `4ch` → `10ch` or `73ch`).
  4. Verify collision prompt offers **`Shift Following Fixtures`** and **`Move to Next Free Spot`**; execute each and confirm single-step **`Ctrl+Z`** atomically restores both mode and neighbor addresses.

### `WF-04.4` — Multi-Select Batch Editing, Calibration & Exact-Zero Deadzone Bypass
* **Steps:**
  1. In the **Patched Rig Table**, switch between **`This Universe`** and **`All Universes`**, then **`Ctrl+Click` / `Shift+Click`** multiple fixtures.
  2. Batch-update **Auto-Pilot Category** (`Wash`, `Pixel Bar`, `Blinder`, `Strobe`) and test header **`Auto-Detect Categories`**.
  3. Configure **Dimmer & White Calibration**: set **Gamma ($\gamma$)** = `2.4`, **`Min Dimmer DMX`** = `10`, **`Max Dimmer DMX`** = `240`, and **RGBW White Extraction** (`Off`, `Replace`, `Add` + `White Gain`).
  4. Verify in `Monitor` / `read-bridge dmx`: when linear dimmer is `0.0`, DMX output is **exact `0`** (bypassing `min_dimmer_dmx = 10`); when dimmer is `> 0.0`, DMX clamps cleanly into `10..240`.
  5. Test batch **Unpatch** and right-click context menu (`Locate`, `Move Fixture`, `Inspect Profile in Fixtures`, `Rig Check`, `Unpatch`) + Undo.

### `WF-04.5` — Momentary/Latched Locate, Rig Check Stepper, Patch Sheet Export & Art-Net RDM
* **Steps:**
  1. Hold **Locate** on a fixture (momentary full open white `255` while held, `0` on release); `Shift+Click` **Locate** to latch and release via Top Bar `LOCATE` badge.
  2. Click **`Rig Check`** in the Patch header: step through fixtures with `←` / `→` (and fixture jump dropdown), press **`Space`** to cycle `White → Red → Green → Blue`, mark a fixture **`Issue`** (verifying persisted `ISSUE` badge in Patched Rig Table) and **`Pass`**, then close modal and confirm Locate/color overrides clear automatically.
  3. Click **`Export ▾`** → test **`CSV`** export and **`Print / PDF`** HTML Patch Sheet generation; open **`AI Migration`** popover and verify `Copy Prompt`.
  4. Click **`RDM`** to open the **Art-Net RDM Discovery & Remote Management** modal; test **Discover RDM**, verify focus trap and `Esc` close (mark physical responder addressing/personality/identify `SKIPPED_NO_HARDWARE` if no RDM hardware node is attached).

---

## 5. Studio — 2D Spatial Stage Grid & Fixture/Cell Grouping (`WF-05`)

### `WF-05.1` — 2D Canvas Navigation, Transform & Quick-Arrange Presets
* **Steps:**
  1. Open **`Studio`** (`Alt+3`) with 4+ multi-cell fixtures patched.
  2. Test mouse-wheel zoom (`15%–1200%` — zoom in to confirm individual pixel cells and cell index numbers render legibly), middle-drag / `Alt+Drag` / `Space+Drag` pan, and **`Fit All`** (`grid-zoom-reset`).
  3. Drag a fixture across the canvas (including negative coordinates), toggle **Snap-to-Grid**, rotate via the orange outer rotation handle, and edit numeric **`X` / `Y` / `R`** inputs in the canvas footer. Verify zero layout-shift teleport and clean `Ctrl+Z` / `Ctrl+Y`.
  4. Marquee-select all fixtures, open the **Arrange** toolbar (and right-click canvas context menu), and test **`Line H`**, **`Line V`**, **`Arc / Circle`**, **`Grid`**, **`Distribute Evenly`**, **`Rotate +90°`**, and **`Reset Rotation & Scale`** — verifying each commits as a single atomic Undo step.
  5. Click empty canvas space to verify clean deselection.

### `WF-05.2` — Whole-Fixture & Partial-Cell Grouping + 1D Spatial Orders
* **Steps:**
  1. Click **`Select`** on the 2D Stage Grid to open the selection & pattern rail.
  2. **Fixtures Mode:** Select a subset of fixtures and click **`+`** on the **`GROUPS`** bar (verifying the `(N)` selection count badge) to create a named group (`Front Truss`).
  3. **Cells Mode:** Switch from **`Fixtures`** to **`Cells`** mode on 24-segment pixel bars; test pattern buttons (**`All`**, **`1/2`**, **`1/3`**, **`1/4`**, **`Invert`**, **`Shift ◂`**, **`Shift ▸`**, **`None`**) and save partial-cell groups (`Odd Pixels`, `Upper Halves`).
  4. Select a Group pill: verify non-member fixtures dim (`opacity: 0.25`) with a `GROUP: name (M / N)` canvas badge.
  5. Right-click a Group pill: test **`Select Members`** (`Shift+Click`), **`Update Targets from Selection`**, switching **1D Spatial Order** (**`Linear`**, **`Reverse`**, **`Center Out`**, **`Mirror`**, **`Odd/Even`**, **`Blocks`**), and **`Delete Group`**.

---

## 6. Studio — Palettes, Procedural FX Engine, Moving Heads & Scene Stacks (`WF-06`)

### `WF-06.1` — Multi-Stop OKLAB Color Palettes & Live Show-Wide Propagation
* **Steps:**
  1. In **Studio → Palettes & Controls**, open **`+ Palette Builder`** (`ColorPaletteBuilderModal`).
  2. Create a 3-stop palette (`Cyberpunk`: `#FF5500` → `#8833AA` → `#2255AA`), reorder stops, verify perceptual OKLAB gradient preview, and save.
  3. Assign this palette to an active scene targeting multi-cell bars and verify DMX RGB output across cells.
  4. Reopen the palette and change stop 1 to `#1E6B35` (Pine); verify all referencing scenes/FX update live in DMX output without re-editing the scene.

### `WF-06.2` — Dimmer Palettes, Static Scene Controls, Hardware Shutter & Manual Layers
* **Steps:**
  1. In **Scene Controls → `DIMMER`**, test `MASTER` and `SEGMENT` faders (confirming `SEGMENT` hides on 1-cell targets and newly activated dimmer faders initialize to `100%`), quick **`0% / 50% / 100%`** presets, and saving/recalling/deleting **Dimmer Palettes**.
  2. With a fixture exposing `ShutterStrobe`, verify the hardware **`SHUTTER`** (`Open` / `Closed`) control appears in `DIMMER`.
  3. Test **`COLOR`** static RGB/wheel picker & favorites (including rapid value edit followed by toggle off/on preservation).
  4. Test **`LAYERS`** tab manual dimmer/color/shutter override stacking.

### `WF-06.3` — Studio `BLIND` Mode & Honest WYSIWYG Dark-Output Hint
* **Steps:**
  1. Create a new scene where Color is black or Dimmer is `0%` and play it in Studio.
  2. Verify the 2D Stage Grid stays honestly dark (WYSIWYG) and displays the inline **Dark-Output Hint** banner (`[+ Set White]` / `[+ Set Dimmer 100%]`); click the quick-fix action and confirm light appears.
  3. Enable `TX ON`, toggle **`BLIND`** ON in Studio, and preview/edit another scene; verify local Studio 2D preview animates while live outgoing DMX remains unaffected until `BLIND` is turned OFF.

### `WF-06.4` — Unified FX Rack: Every Procedural Generator & Live Animated Previews
Test creating, stacking (`+` layer), reordering/removing (right-click layer pill), non-destructively switching (**`Change FX ▾`**), and inspecting live `requestAnimationFrame` previews + real 44 Hz DMX output for every Studio FX type:
1. **`COLOR FX` (`2D Stage` mode):** Test `Linear Sweep`, `Radial Wave`, `Pinwheel`, and `Plasma`. Drag, scale, and rotate the **on-canvas 2D Shader Gizmo** on the 2D Stage Grid; test **`Fit`**, **`Auto-Fit`**, `mirror_x`, and `mirror_y`.
2. **`COLOR FX` (`1D Order` mode):** Test `Sine`, `Triangle`, `Saw`, `ReverseSaw`, `ExpDecay`, `Square`, `Pulse` across group orders (`1..N` canvas order badges visible), `BPM / Beats` vs. `Hz / Seconds` timing, `phase_spread_deg`, and `duty`.
3. **`DIMMER WAVE` (`2D Stage` & `1D Order`):** Verify 2D spatial dimmer waves and 1D dimmer oscillators (including `ReverseSaw` & `ExpDecay` unipolar impulses) layer via `HTP` / `Relative (Add)` over color beds, showing **`FX`** badges on modulated channel strips.
4. **`STEP CHASER`:** Test normalized Trait-Space **Chase Color + Background Color** across RGB-only, RGB+Dimmer, RGBW, and pixel-bar fixtures; test `One-Way`, `Bounce`, and **`Random`** (32-bit seeded hash) order; discrete multi-color list (`Cycle` / `Random per Step` / `Random per Fixture`); asymmetric Comet `Lead Fade` / `Tail Fade`; and live 1–8 animated inspector strip.
5. **`DIMMER STEP`:** Test stepped dimmer chasers with active ratio and fade tails.
6. **`STROBE`:** Test Software Phase-Synced strobe (verifying **`11 Hz` safety cap** on fixtures without hardware `ShutterStrobe` and 44 Hz divisor snapping above 11 Hz when hardware shutter opt-in is enabled) and Async Random strobe.
7. **`AUDIO METER`:** Test `Bass`, `RMS`, `Mid`, `High`, and `24-Band Spectrum` VU/bar mapping onto multi-cell bars with symmetric `u`-space peak hold.
8. **`STEP PHASER`:** Build a multi-step phaser modulating multiple attributes simultaneously (`Dimmer`, `Color` including `var:main`/`var:accent`, `Pan/Tilt`, `Zoom`/`Focus`/`Shutter`) and verify active step highlight preview.
9. **`MOTION 2D`:** Test `Circle`, `Figure-8`, and `Lissajous` 16-bit Pan/Tilt oscillators (`pan_amp`, `tilt_amp`, `phase_spread_deg`, center sync with XY Pad trajectory overlay).

### `WF-06.5` — Moving Heads: 16-Bit XY Pad, Beam/Optics, Stage Bounds & Live Limit Calibration
* **Steps:**
  1. Patch 2+ 16-bit Moving Head fixtures (from `WF-03.3` or catalog).
  2. In **Studio → Scene Controls → `POSITION`**, drag the 2D XY Pad to author static 16-bit Pan/Tilt; verify coarse (`MSB`) and fine (`LSB`) DMX channels update smoothly.
  3. Adjust **Beam & Optics** (`Zoom`, `Focus`, `Iris`, `Frost`, `Prism`, `Prism Rot`, `Gobo Wheel` slot, `Gobo Rot`), and save/recall **`<PositionPalette>`** and **`<BeamPalette>`** presets.
  4. **Stage Bounds (`<StageBounds>`):** In `Patch` or `Studio → POSITION`, drag the 8 handles of the **2D Safe-Zone Box** (`Pan Min/Max`, `Tilt Min/Max`) and test `Pan Invert`, `Tilt Invert`, and `Pan/Tilt Swap`. Verify neither XY Pad drags nor `Motion 2D` waves exceed clamped DMX bounds.
  5. **Live `Jog & Capture Min/Max` Calibration Mode:** Click **`Calibrate Limits`** (`CALIBRATING` banner active); verify fixture outputs open white + raw unclamped Pan/Tilt. Select 2 opposing heads, enable **Symmetric Pan** + **Mirror Pan** chip, jog crosshair, click **`Set Pan Min` / `Set Pan Max` / `Set Tilt Min` / `Set Tilt Max`**, then press **`Exit`** (`Esc`) and verify normal show output and clamped bounds restore immediately.

### `WF-06.6` — Studio Banks, Selection-to-Target, Priorities (`0–10`), Sequences & Scene Stacks
* **Steps:**
  1. **2D Selection → Default Scene Target:** Select 2 fixtures on the 2D grid, click **`+`** in a Studio Bank, and verify the new scene's **`Target`** defaults to those 2 selected fixtures (`Apply Current Selection (N)` also available in the `Target` dropdown for existing scenes).
  2. **Studio Banks:** Add a new bank (`open-add-bank-btn`), drag bank tabs to reorder, drag bank column right edge (`140px–360px`) and double-click to reset. Right-click bank header to rename, recolor, toggle `Stackable`, assign Auto-Pilot role (`Idle`, `Low`, `Medium`, `High`, `Color`), stop active scenes in bank, or delete bank (confirming confirmation dialog + `[Undo]` toast on non-empty bank).
  3. **Tile Click vs. Trigger:** Verify plain click on a Studio scene tile selects it for editing *without* triggering live output, while clicking the left status-edge strip or `Shift+Click` plays/stops the scene with `Fade In` / `Fade Out` envelopes.
  4. **Unified Priority (`0–10`):** Test same-bank equal-priority exclusive crossfade (`P5` vs `P5`), higher-priority overlay (`P7` over `P5`), and **Pass 2 Override Tier (`8–10`)** overriding Live Color Mix and Group Dimmers.
  5. **Scene Sequences:** Create a `SEQUENCE` scene, add 3 draggable scene steps, and test **`Loop`**, **`One-Shot`**, **`Bounce`**, seeded **`Random`** step order (plus **Random Next-Scene Jump**), and **`Manual Cue List (GO)`** mode.
  6. **Scene Stacks (`<SceneStack>`):** Author or inspect a parallel Scene Stack in Studio; test per-entry mute, weight, overlap badges, bottom-overrides-top LTP precedence, and **`Edit Scene`** jump.

---

## 7. Live Control Console — 2D Grid Pages, Faders, Color Mix, Cue Lists & Pop-Outs (`WF-07`)

### `WF-07.1` — Unified 2D Live Grid Pages (`Perform` vs. `Edit Mode`, Faders & Labels)
* **Steps:**
  1. Open **`Live`** (`Alt+4`). Verify **`Page 1`** contains existing Studio scenes grouped with Bank Labels and `Auto-add new scenes` works when a new scene is added in Studio.
  2. Test header **Zoom** (`60%–160%` slider and `Ctrl+Wheel`) and collapsible/resizable **Right Sidebar** and **`LIVE 2D STAGE PREVIEW`** (confirming slim `BPM / Tap / Speed` header strip remains when preview is collapsed).
  3. Toggle **`Edit`** mode ON:
     * Drag tiles to empty grid cells and swap onto occupied cells; drag corner handles to resize tiles.
     * From the **Edit Palette**, place a **Label** tile (double-click inline rename, test `S / M / L` font size, alignment, accent & background swatches).
     * Create and place **Live Fader** tiles of all 3 types: **Raw DMX Channel(s)** (`HTP`/`LTP`, verifying `0%` = Released), **Scene Intensity Fader** (verifying Pan/Tilt & Color Wheel slots remain intact while intensity scales), and **Group Dimmer Fader** — with unified `Priority (0–10)`. Resize a fader wider than tall to verify automatic horizontal orientation switch.
     * Right-click a Scene tile → **`Convert to Fader`** (and convert back); right-click a tile → **`Send to Page`**, change trigger override (`Inherit` / `Latch` / `Flash`), or remove tile from page (confirming the Studio scene itself is *not* deleted).
  4. Click **`+`** in the Live header to create **`Page 2`** (blank custom page), place selected scenes/faders, right-click page tab to **Rename**, **Duplicate**, or **Delete**, and toggle **`Edit`** OFF back to locked **Perform** mode.

### `WF-07.2` — Live Busking Performance Strip, `Save Look`, Tempo/Sync Tap & Speed Master
* **Steps:**
  1. Trigger multiple scenes + Live Faders + Color overrides, then click **`Save Look`** (`SaveLookModal`): test **Create New Stack** vs. **Update Active Stack** with **Save & Switch** enabled (and optional placement on current Live Page); verify seamless DMX handover with zero blackout dip.
  2. Test global **Live Fade-Time Override** pills (`Scene | Snap 0s | 0.5s | 2s | 4s`) and **`Stop All`**.
  3. **Tempo Tap vs. Sync Tap (`T` hotkey):**
     * In **`Tempo Tap`** mode, press `T` 4 times at ~120 BPM; verify BPM updates and beat phase aligns.
     * Set numeric BPM to `128.0`, switch to **`Sync Tap`**, and press `T`; verify beat downbeat phase snaps to `0` while BPM stays strictly locked at `128.0`.
  4. Test **Speed Master** multipliers (`0.25x`, `0.5x`, `1x`, `2x`, `4x`, `Freeze`), per-group **Group Dimmers** (`0–100%`), momentary **`FLASH / STROBE`**, and **`Live → Moving`** live Pan/Tilt XY + Beam busking overrides + **`Release`**.

### `WF-07.3` — `Live Color Mix` (`var:main`, `var:accent` & `Group × Color Matrix`)
* **Steps:**
  1. Author a Studio FX referencing `"var:main"` and `"var:accent"` and trigger it.
  2. Open **`Live → Color Mix`**. Tap swatches for **`MAIN`** and **`ACCENT`**; verify dynamic live re-coloring of the running FX.
  3. Tap cells in the **`Group × Color Matrix`** to apply LTP per-group color overrides; click an active cell or `Rel [×]` to verify smooth fade-out release (and verify WW/dimmer-only fixtures are protected from zeroing).
  4. Right-click Color List picker to create/edit custom named Color Lists (`LiveColorListModal`).

### `WF-07.4` — `Manual Cue List (GO)` Theatrical & Band Playback
* **Steps:**
  1. Open **`Live → Cue List`** and select a `Manual Cue List (GO)` sequence.
  2. Press **`GO`** (and test **`Space`** hotkey in Live), **`BACK`**, direct cue row **Jump**, and **`STOP`**.
  3. Verify smooth crossfades, preservation of global beat phase on scenes shared between consecutive cues, cue notes display, and the **`Clear Color Mix overrides on GO`** option.

### `WF-07.5` — On-Surface `Keys` & `MIDI Map` Click-to-Learn Isolation
* **Steps:**
  1. Toggle **`Keys`** quick-mapping mode in Live (or Studio): click a Scene tile, Live Fader, `GO`/`BACK`, or Tap Tempo, press a key (e.g., `Q`), verify hotkey badge appears, test **`Delete` / `Backspace`** unbinding, and exit `Keys` mode.
  2. Verify **per-page hotkey isolation**: a key bound on `Page 2` fires only when `Page 2` is active, while global console keys (`Shift+B`, `T`, `Space` on Cue List, `?`) continue working appropriately.
  3. Toggle **`MIDI Map`** overlay mode and verify click-to-arm MIDI Learn targets across pads, faders, and transport controls (`Esc` cancels cleanly).

### `WF-07.6` — Detachable Multi-Monitor Pop-Out Windows (`↗`)
* **Steps:**
  1. Right-click a Live Page tab, **`Color Mix`**, and **`Cue List`** and choose **`Pop Out Window`** (and test the **`↗`** pop-out button on `Live 2D Stage Preview` and `DMX Monitor`).
  2. Verify secondary Tauri `WebviewWindow` (`?popout=...`) opens, stays synchronized live with main-window state changes, and re-docks cleanly into the main window when closed or when **Re-dock** is clicked.

---

## 8. Live Audio DSP & Energy Auto-Pilot (`WF-08`)

### `WF-08.1` — Live Audio Capture, Loopback, AGC & 24-Band FFT Spectrum
* **Steps:**
  1. Open **`Settings → Live Audio`** (and the quick **Audio** popover on the Live Auto-Pilot dock).
  2. Select an audio input or toggle **System Loopback** (Windows WASAPI loopback / Linux PipeWire `*.monitor`), verify **Auto-Gain (AGC)**, **Beat Sync**, **Kick Flash**, **RMS Dimmer Mod**, **FX Speed Mod**, and **Advanced Tuning** (`Reaction`, `Phase Lead`) controls.
  3. In `Live`, verify the **24-Band Real-Time FFT Spectrum Display** renders and toggles cleanly between FFT spectrum bars and classic 4-band meters (`Sub`, `Low-Mid`, `Mid`, `High`).

### `WF-08.2` — Energy Auto-Pilot 3-Tier Fallback Resolver & Live Steering
* **Steps:**
  1. **Tier 3 Zero-Config Test:** On a freshly patched rig with **zero authored scenes**, click **`START`** on the **Auto-Pilot Player** in `Live`; verify Auto-Pilot automatically enables audio capture and synthesizes procedural `__auto_*` looks + OKLAB palettes producing live DMX output.
  2. **Tier 2 Heuristic Test:** On a show with untagged scenes, start Auto-Pilot and verify scenes distribute across energy tiers.
  3. **Tier 1 Role-Aware Club Rig Test:** Load `examples/autopilot_club_rig.takt.xml`, start Auto-Pilot, and test:
     * Switching `<EnergyProfile>` presets (`Club Electronic` vs. `Warm Lounge`) and tuning `Settings → Auto-Pilot` Tier Rules (`Auto` / `Hold` / `Fixed` beat rotation) & Detector Thresholds.
     * Live tier override pills (**`Auto | Lock | Idle | Low | Med | High`**).
     * Transport buttons: **`Prev`**, **`Next`**, **`Color`** (smooth OKLAB crossfade without resetting chase phase), and clicking an item in the **3–5 upcoming effects queue** to promote it next.
  4. **Soft Manual Override:** While Auto-Pilot is running, trigger a manual scene in the managed FX bank → verify status switches to **`AUTO · PAUSED`** without fighting the operator; trigger only a `Colors` bank scene → verify **`Color Manual`** indicator while FX Auto-Pilot keeps running; click **`RESUME`** to hand control back smoothly.

---

## 9. Multi-Track Audio Timeline & Keyframe Automation (`WF-09`)

### `WF-09.1` — Timeline Entry, Audio Import, DJ Waveforms & Beat-Grid Alignment
* **Steps:**
  1. Synthesize a test WAV (`ui-driver.mjs synth-wav <scratch>/test_128.wav --duration 30 --bpm 128`).
  2. Test creating/opening a Timeline via: (a) Studio docked Timeline drawer + **Expand** full-width toggle, (b) picking **`TIMELINE`** in the Studio FX Picker, or (c) dragging the audio file onto a Music track (`+ Add Music`).
  3. Verify offline transient analysis runs (detecting BPM, kicks, and snares) and renders the **3-Band** layered DJ waveform (Blue Bass, Amber Mid, Frost White Treble). Press **`W`** (and toolbar button) to cycle **`3-Band` → `RGB` → `Mono`**.
  4. Open the right **Timeline Inspector (`Timeline` tab)**: test **`×0.5` / `×2`** BPM scaling, **`−1` / `+1 beat`** downbeat shift, **`−10` / `+10 ms`** grid nudge, and signed **Latency Offset** (`-500 ms` to `+500 ms`).
  5. Drag track header bottom borders (`56–196 px`; Music defaults to `84 px`) to resize track heights, double-click to reset, and test right-click track header menu (`Set Type: Music / Color / Effect`, `Reset Track Height`, `Delete Track` with confirmation on non-empty tracks).

### `WF-09.2` — NLE Clip Editing, Crossfades, `Kicks` Auto-Fill, Markers & A/B Loops
* **Steps:**
  1. Drag Scenes and FX blocks onto `Color` and `Effect` tracks; verify magnetic snapping to beats, bars, transients, markers, and clip edges.
  2. Test clip move, non-overlapping trim/overwrite, toolbar **`Split`** at playhead, **`Alt+Drag`** clip duplication, `Delete` key removal, fade-in/fade-out corner handles, time-stretch cycle scaling, and clicking the seam between two abutting clips to adjust centered **crossfades** (`transition_in_sec`).
  3. Open **`Kicks ▾`** popover in the toolbar (confirming `Esc` / click-outside closes **`Kicks ▾`** and **`Tools ▾`** cleanly) and stamp transient-aligned kick accent clips onto an Effect track.
  4. Press **`Space`** to play/pause, **`M`** to drop color-coded **Section Markers** across the 11 categories, **`[`** and **`]`** to jump playhead between markers, and **`I` / `O`** (or ruler drag) to set and loop an **A/B Loop Region**.

### `WF-09.3` — Clip Keyframe Automation Drawer (Cumulative Phase LUT Speed & Dimmer)
* **Steps:**
  1. Select an Effect clip and click **`Curves`** (or `Edit Speed / Dimmer Curves` in the `Clip` inspector) to open `ClipAutomationDrawer`.
  2. **Speed Curve (`0.0x`–`8.0x`):** Apply one-click presets (`Build Up`, `Ease Down`, `Freeze Dip`), add/drag custom keyframes, test `Linear`, `Ease In`, `Ease Out`, `Ease In-Out`, and draggable cubic **`Bezier`** tangent handles.
  3. **Dimmer Curve (`0%–100%`):** Apply presets (`Swell`, `Ramp In`, `Duck Mid`) and edit keyframes.
  4. Verify mini curve overlays render on the timeline clip, scrub the playhead back and forth across a decelerating speed ramp (`3.0x → 0.0x`), and verify DMX chase phase integrates monotonically without jumping backward.
  5. Split a keyframed clip and verify clip-local keyframes slice cleanly across both halves.

---

## 10. Auto Timeline — Offline Energy Analysis, Zone Authoring & Generation (`WF-10`)

### `WF-10.1` — Whole-Track Energy Analysis & Structural Zone Detection
* **Steps:**
  1. With an audio track loaded in Timeline, open the **`Auto`** tab in the right **Timeline Inspector** (or click **`Auto Timeline`** in the toolbar).
  2. Click **`Analyze`** (and separately test 1-click **`Analyze & Generate`** on a fresh timeline); verify the p5/p95 normalized energy polyline and 4-tier color ribbon overlay on the audio waveform.
  3. Test **Detect Zones** using both **`Electronic`** (`Intro`, `Build`, `Drop`, `Breakdown`, `Outro`) and **`Song / Band`** (`Intro`, `Verse`, `Pre-Chorus`, `Chorus`, `Bridge`, `Outro`) vocabularies.

### `WF-10.2` — Interactive `ENERGY` Strip Zone Authoring
* **Steps:**
  1. Hover a 4-beat bar on the **`ENERGY`** strip below the ruler and click **`+`** to create or punch in a zone (e.g., a 4-beat `Fill / Riser` inside a `Build`); pick section category (all 11 categories) and energy tier in the anchored Quick-Picker popover.
  2. Drag free zone edges and shared seams between adjacent zones on the beat grid.
  3. Right-click zones on the `ENERGY` strip to test **Split**, **Merge**, **Change Section**, **Override Energy Tier** (e.g., `Silence` → `Low`), and **Delete** (preserving gaps down to 0 zones).
  4. Verify `auto_mk_*` section markers on the ruler stay automatically synchronized and persist across `.takt.xml` save/load.

### `WF-10.3` — Deterministic Lightshow Generation, Scoping, Re-Roll & Atomic Undo
* **Steps:**
  1. Configure generation options: select **Energy Profile**, change/randomize **Seed**, toggle **Exclude Tiers** (exclude `Silence`), test **`Full Track`** vs. **`Loop Region`** scope, test **`Replace generated`** vs. **`New tracks`** mode, and toggle layers (`Color underlay`, `Role split`, `Markers`, `Curves`, `Accents` + `Accent Density`, `Snare accents`, `Drop hits`).
  2. Click **`Generate`**: verify Color underlay track (dimmer-stripped so HTP chases are never clamped), role-split FX tracks (`Wash`, `PixelBar`, `Blinder`, `Strobe`), Speed/Dimmer automation curves, and Drop Hit clips populate cleanly (including Tier 3 `at_*` starter scene materialization if no user scenes existed).
  3. Press **`Ctrl+Z`** once and verify the **entire multi-track Auto Timeline generation reverses atomically in a single Undo step** (`ShowCommand::Batch`).

---

## 11. Hardware Safety, MIDI, External Sync & External Control (`WF-11`)

### `WF-11.1` — Hazer / Fogger Atmospheric Safety Lanes (`Live → Atmo`)
* **Steps:**
  1. Open **`Live → Atmo`**. Create a Hazer Safety Lane (test **`Link Patched Fixture`** auto-fill and manual Universe / Output Ch `500` / Fan Ch `501`, `Max DMX = 200`, `Max Burst = 3 s`, `Cooldown = 5 s`).
  2. Verify lane boots **`SAFE` (disarmed)** with sliders locked and DMX ch `500`/`501` forced to `0`.
  3. Click **`ARMED`**, raise Output to `50%`, and verify DMX ch `500` outputs `100` (clamped by `Max DMX = 200`).
  4. **Immunity Check:** Engage global **`BLACKOUT`** (`Shift+B`) and pull **`Grand Master`** to `0%`; verify lighting channels drop to `0` while the armed Hazer lane **continues outputting `100` undisturbed**. Restore Blackout/GM.
  5. **Bounded Burst & Cooldown:** Click **`BURST`**; verify output jumps to ceiling (`200`), automatically cuts off after `max_burst_sec` (`3 s`), and rejects re-triggering until `cooldown_sec` (`5 s`) elapses.
  6. Test confirmation guard when attempting to delete an armed lane, then click **`E-STOP ALL`** and verify all hazer lanes immediately disarm and drop to DMX `0`.

### `WF-11.2` — USB-MIDI Presets, 8-Bank Paging & Fader Soft-Takeover (`Live → MIDI`)
* **Steps:**
  1. Open **`Live → MIDI`**. Click **Refresh** ports, inspect Input/Output dropdowns, and test applying built-in presets (**`Akai APC Mini (mk1)`**, **`Akai APC Mini mk2`**, **`Novation Launchpad`**, **`Behringer X-Touch Mini`** — verifying overwrite confirmation modal when mappings already exist and single-step `Ctrl+Z` undo).
  2. Switch **MIDI Banks `1–8`** via UI buttons and keys **`1`–`8`** (while MIDI tab is open).
  3. Toggle **Fader Pickup / Soft-Takeover (`Pickup: ON` / `OFF`)** and test arming/canceling **MIDI Learn** rows across Global, Scene, Live Fader, Cue GO/BACK, Auto-Pilot, and Hazer targets. *(Mark physical MIDI hardware pad/LED I/O `SKIPPED_NO_HARDWARE` if no controller is attached.)*

### `WF-11.3` — External Clock & Timecode Sync (`Live → Sync`)
* **Steps:**
  1. Open **`Live → Sync`**.
  2. Enable and disable **Ableton Link** (verifying UDP multicast peer status readout without errors), **MIDI Clock (`24 PPQN`)**, and **Art-Net Timecode (`ArtTimeCode` SMPTE `24 / 25 / 29.97 DF / 30 fps`)**, confirming clean UI state transitions and `44.0 Hz` stability.

### `WF-11.4` — External Control Bridges: UDP OSC, DMX-In Merge & Stream Deck (`Settings → External Control`)
* **Steps:**
  1. Open **`Settings (`Ctrl+,`) → External Control`**.
  2. **Native UDP OSC In/Out:** Enable OSC listener (e.g., `127.0.0.1:9000`) and optional feedback TX; send local UDP OSC packets (`/taktlight/gm`, `/taktlight/blackout`, `/taktlight/bpm`, `/taktlight/scene/<id>`, `/taktlight/fader/<id>`, `/taktlight/cue/go`, `/taktlight/colormix/main`) and verify lock-free `RuntimeControl` + UI updates, then disable.
  3. **Art-Net & sACN DMX Input + `HTP`/`LTP` Merge:** Configure a Universe Merge Route (`HTP` and `LTP`) and a DMX Channel Trigger (e.g., `Grand Master` or `Cue GO`); verify self-loop prevention ignores local TX packets on the same machine while external-CID sACN packets merge cleanly below Blackout/Hazer/Park.
  4. **Direct Elgato Stream Deck USB:** Enable/scan Stream Deck USB status UI (mark physical HID button/dial press `SKIPPED_NO_HARDWARE` if no Elgato device is connected).

---

## 12. DMX Monitor, Channel Park & Real-Time Wire Verification (`WF-12`)

### `WF-12.1` — 512-Channel Table (`DEC` / `HEX` / `PCT`) & Fixture Jump
* **Steps:**
  1. Open **`Monitor`** (`Alt+5` or click the Top Bar `44.0 Hz` pill).
  2. Switch universe tabs (`U1`, `U2`, …) and toggle value display formats: **`DEC` (`0–255`)**, **`HEX` (`00–FF`)**, and **`PCT` (`0–100%`)**.
  3. Click an owning fixture badge on a patched channel cell and verify it jumps directly to that fixture in **`Patch`**.

### `WF-12.2` — Session-Only Channel Park (Inspector + Context Menu)
* **Steps:**
  1. In `Monitor`, left-click channel `1` to open **`park-inspector`**, set value to `192` (and test preset buttons `0`, `128`, `192`, `255`), and verify Top Bar `PARK` badge + `read-bridge dmx` = `192`.
  2. Right-click channel `2` and test context menu actions: **`Park at Current`**, **`Park at Full (255)`**, **`Park at Zero (0)`**, **`Unpark`**, and **`Inspect in Patch`**.
  3. Engage **`BLACKOUT`** and set **`Grand Master = 0%`**; verify parked channels remain locked at their parked DMX values (overriding scenes, timelines, GM, and Blackout).
  4. Click **`Clear Parked`** and verify all parked overrides release cleanly back to normal scene/blackout output.

### `WF-12.3` — Frame Timing Jitter Histogram & UDP Art-Net / sACN Wire Sniffing
* **Steps:**
  1. Inspect the **Frame Timing Jitter Histogram** in `Monitor`: confirm `mean` near `22,727 µs`, low `p99` jitter, `0` dropped frames, and test the window stats **Reset** button.
  2. If an IPv4 NIC is active: start `node scripts/dmx-sniffer-cli.mjs`, configure `U1` as Art-Net (`UDP 6454`) and `U2` as sACN (`UDP 5568`), toggle Top Bar **`TX ON`**, park or drive known channel values (e.g., `Ch 1 = 255`), and verify real `ArtDmx` and E1.31 `sACN` UDP packets arrive on the wire with exact byte parity — plus 3-frame Art-Net zero-clearing bursts / sACN `Stream_Terminated` packets on stop. Toggle **`TX OFF`**.

---

## 13. Local HTTP/WebSocket API, MCP Server & Touch Web Remote (`WF-13`)

### `WF-13.1` — Default-Disabled Loopback Security & Bearer Token Auth
* **Steps:**
  1. Before enabling the API, confirm `http://127.0.0.1:8765/api/v1/health` refuses connection (disabled by default).
  2. Open **`Settings (`Ctrl+,`) → Automation & API`** via real UI clicks.
  3. Enable **Local HTTP / WebSocket Server** on port `8765`, click **Generate Token** to create a Bearer Token, and click **Apply**; verify Top Bar shows **`API :8765`**.
  4. Verify `GET /api/v1/health` succeeds, `GET /openapi.json` and offline `GET /docs` load with zero external CDN requests, unauthenticated `POST /api/v1/runtime/blackout` returns **`401 Unauthorized`**, and authenticated requests with `Authorization: Bearer <token>` succeed and update the live Tauri UI immediately.

### `WF-13.2` — Bidirectional WebSocket (`/api/v1/ws`) & Show Authoring Sync
* **Steps:**
  1. Connect a WebSocket client to `ws://127.0.0.1:8765/api/v1/ws?token=<token>`; verify immediate `hello` event.
  2. Send `{ "type": "subscribe", "topics": ["runtime", "show", "fixtures"] }` and `{ "type": "ping" }` (`pong`).
  3. Trigger a runtime command over WS (`set_grand_master`, `trigger_scene`) and an authored REST mutation (`POST /api/v1/show/palettes/dimmer` + `POST /api/v1/show/undo`); verify `runtime_updated` and `show_updated` events fire and the native React UI reflects every change in real time.

### `WF-13.3` — Streamable HTTP MCP (`POST /mcp`) & `taktlight-mcp` Stdio Parity
* **Steps:**
  1. Send JSON-RPC `initialize`, `resources/list` (verifying all `8` `taktlight://` resources), `resources/read` (`taktlight://show/summary`), `tools/list` (verifying all `55` MCP tools), and a safe `tools/call` (e.g., `create_dimmer_palette` followed by `undo_show`) to `POST http://127.0.0.1:8765/mcp` with Bearer auth.
  2. Verify the live desktop window synchronizes immediately and `taktlight-mcp` rejects non-loopback target URLs.

### `WF-13.4` — Tablet & Phone Touch Web Remote (`GET /remote`) & Opt-In LAN Guardrail
* **Steps:**
  1. In **`Settings → Automation & API`**, clear the Bearer Token/PIN and attempt to toggle **Touch Web Remote & Opt-In LAN Access (`0.0.0.0`)**; verify TaktLight **blocks** LAN binding when no token/PIN (`>= 4` chars) is set.
  2. Set a valid PIN/Bearer Token, enable **Touch Web Remote**, click **QR Code**, and verify the offline pure-SVG QR code renders with zero network requests.
  3. Open `http://127.0.0.1:8765/remote` in a headless/secondary viewport, authenticate with the PIN, and verify touch control of Scenes, Live Pages, Live Faders, Color Mix, Cue List (`GO`/`BACK`), Grand Master, Blackout, and Auto-Pilot syncs bidirectionally with the native desktop app.
  4. Disable Touch Web Remote and Local API via **`Settings → Automation & API`** when finished.

---

## 14. Post-Run Teardown & Scorecard Template

1. **Clean Teardown:** Ensure `TX OFF` is disengaged, `BLACKOUT` is OFF, `Grand Master = 100%`, all parked channels are cleared, hazer lanes are disarmed (`SAFE`), Local API is disabled, and background `dev:debug` processes are terminated cleanly (releasing ports `5173` and `9222`).
2. **Report Scorecard:**

| Workflow ID | Workflow Name | Verdict (`PASS` / `FAIL` / `FRICTION` / `SKIPPED_NO_HARDWARE`) | Evidence (`read-bridge` / DMX Bytes / Screenshot / Console) | Notes / Fixes Required |
| :--- | :--- | :--- | :--- | :--- |
| `WF-01.1` | Cold Launch, 44 Hz Boot & Getting Started Tour | | | |
| `WF-01.2` | Curated Starter Shows | | | |
| `WF-01.3` | New / Save / Save As / Open / Recent / Close | | | |
| `WF-01.4` | Unsaved-Changes Guard Modal | | | |
| `WF-01.5` | Portable `.takt.zip` Show Bundles | | | |
| `WF-01.6` | Missing Fixture, Missing Audio & `.autosave` Recovery | | | |
| `WF-02.1` | Bottom Nav Dock & `Alt+1..5` Hotkeys | | | |
| `WF-02.2` | Undo / Redo (`ShowState` vs. `RuntimeControl`) | | | |
| `WF-02.3` | Grand Master, `BLACKOUT` (`Shift+B`) & `TX ON/OFF` | | | |
| `WF-02.4` | FOH Show Lock & `LOCATE` / `PARK` Badges | | | |
| `WF-02.5` | Unified Settings (`Ctrl+,`), UI Scale & Shortcuts (`?`) | | | |
| `WF-03.1` | Offline 2,221-Fixture Catalog Search & Favorites | | | |
| `WF-03.2` | `.json` / `.qxf` / `.gdtf` Import, Export & `AI Convert` | | | |
| `WF-03.3` | Rust-Backed OFL Fixture Creator (Wash, Matrix, 16-Bit MH) | | | |
| `WF-04.1` | Multi-Universe Config (Art-Net, sACN, USB-DMX) | | | |
| `WF-04.2` | Patching (Quickstart, Drag-to-Grid, Footer, Rollover) | | | |
| `WF-04.3` | Re-Addressing, Renaming & In-Place DMX Mode Switch | | | |
| `WF-04.4` | Batch Multi-Select, Calibration & Exact-Zero Bypass | | | |
| `WF-04.5` | Locate, Rig Check Stepper, Patch Sheet & Art-Net RDM | | | |
| `WF-05.1` | 2D Stage Canvas Navigation, Transform & Quick-Arrange | | | |
| `WF-05.2` | Whole-Fixture & Partial-Cell Groups + 1D Spatial Orders | | | |
| `WF-06.1` | OKLAB Color Palette Builder & Show-Wide Propagation | | | |
| `WF-06.2` | Dimmer Palettes, Static Controls, Shutter & Manual Layers | | | |
| `WF-06.3` | Studio `BLIND` Mode & Honest Dark-Output Hint | | | |
| `WF-06.4` | All 9 Studio FX Generators, 2D Gizmos & Live Previews | | | |
| `WF-06.5` | Moving Head XY Pad, Beam/Optics, Stage Bounds & Calibration | | | |
| `WF-06.6` | Studio Banks, Priority (`0–10`), Sequences & Scene Stacks | | | |
| `WF-07.1` | Unified 2D Live Grid Pages, Edit Mode, Faders & Labels | | | |
| `WF-07.2` | Live Busking, `Save Look`, Tempo/Sync Tap & Speed Master | | | |
| `WF-07.3` | `Live Color Mix` (`var:main`/`var:accent` & Group Matrix) | | | |
| `WF-07.4` | `Manual Cue List (GO)` Theatrical Playback | | | |
| `WF-07.5` | On-Surface `Keys` & `MIDI Map` + Per-Page Isolation | | | |
| `WF-07.6` | Detachable Multi-Monitor Pop-Out Windows (`↗`) | | | |
| `WF-08.1` | Live Audio Capture, Loopback, AGC & 24-Band FFT | | | |
| `WF-08.2` | Energy Auto-Pilot 3-Tier Resolver & Soft Manual Override | | | |
| `WF-09.1` | Timeline Audio Import, 3-Band Waveforms & Beat Grid | | | |
| `WF-09.2` | NLE Clip Editing, Crossfades, `Kicks`, Markers & A/B Loops | | | |
| `WF-09.3` | Clip Keyframe Automation Curves (Speed Phase LUT & Dimmer) | | | |
| `WF-10.1` | Auto Timeline Energy Analysis & Zone Detection | | | |
| `WF-10.2` | Interactive `ENERGY` Strip Zone Authoring | | | |
| `WF-10.3` | Auto Timeline Multi-Track Generation & Atomic Undo | | | |
| `WF-11.1` | Hazer / Fogger Safety Lanes, Immunity, Burst & E-Stop | | | |
| `WF-11.2` | USB-MIDI Presets, 8-Bank Paging & Soft-Takeover | | | |
| `WF-11.3` | External Sync (Ableton Link, MIDI Clock, Art-Net Timecode) | | | |
| `WF-11.4` | External Control (UDP OSC, DMX-In Merge & Stream Deck) | | | |
| `WF-12.1` | DMX Monitor 512-Ch Table (`DEC`/`HEX`/`PCT`) & Jump | | | |
| `WF-12.2` | Session-Only Channel Park & Override Precedence | | | |
| `WF-12.3` | 44 Hz Jitter Histogram & UDP Art-Net / sACN Wire Sniffing | | | |
| `WF-13.1` | Local API Loopback Security, Bearer Auth & Offline `/docs` | | | |
| `WF-13.2` | Bidirectional WebSocket (`/api/v1/ws`) Live UI Sync | | | |
| `WF-13.3` | Streamable HTTP MCP (`/mcp`) & `taktlight-mcp` Parity | | | |
| `WF-13.4` | Touch Web Remote (`/remote`), LAN PIN Guard & Offline QR | | | |
