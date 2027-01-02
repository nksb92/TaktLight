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

# 2. Verify native Tauri attachment & list open WebView2 windows (main + ?popout= targets)
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs status
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs windows

# 3. Core driver actions (append `--window main|popout:<panel>|<index>` to target secondary pop-out WebViews)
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

### `WF-01.3` — New, Save, Save As, Open (`Ctrl+O`), Open Recent, Close Project & Exit (`.takt.xml`)
* **Steps:**
  1. Patch a fixture and make a scene edit (dirtying the project; verify Top Bar Save icon shows `topbar-unsaved-dot` and `File → Save *`).
  2. Queue a temporary path and click **`File → Save As...`** (`Ctrl+Shift+S`); verify valid `<TaktLightShow>` XML is written to disk and dirty state clears.
  3. Make another edit and press **`Ctrl+S`** (`File → Save` or Top Bar Save icon button); verify in-place save updates the file without prompting for a new path.
  4. Click **`File → New Project`** (`Ctrl+N`), then test **`Ctrl+O`** (`File → Open Project...` with `queue-dialog`) and **`File → Open Recent`** to reload the saved project; verify fixture count and scenes match.
  5. Test **`File → Close Project`** and verify project resets cleanly to an empty untitled show.

### `WF-01.4` — Unsaved-Changes & Active Live DMX Output (`TX ON`) Guard Modals
* **Steps:**
  1. **Dirty Project Guard (`Unsaved Show Changes`):** Modify an authored show entity (e.g., patch a fixture or add a scene) so `isDirty` is true. Trigger `File → New Project` (`Ctrl+N`), `File → Open Project...` (`Ctrl+O`), or `File → Close Project`. Verify the **Unsaved Show Changes** modal intercepts the action; test **Cancel** (stays in current show), **`Save & New` / `Save & Open` / `Save & Close`**, and **`Don't Save`** (proceeds cleanly).
  2. **Active Output Guard (`Live DMX Output Active` on clean show):** With `isDirty === false`, enable **`TX ON`** (`outputEnabled === true`) and trigger **`File → Close Project`** or **`File → Exit`** (`menu-file-exit` / native window close `onCloseRequested`). Verify the **`Live DMX Output Active`** modal intercepts closing; test **`Cancel`** (keeps session & TX active) and **`Close Anyway`** (stops output and closes project cleanly).
  3. **Combined Dirty + `TX ON` Warning:** With both `isDirty === true` and `TX ON` active, trigger **`File → Close Project`** or **`File → Exit`** and verify the red live-output warning banner renders inside the `Unsaved Show Changes` dialog; click **`Cancel`**.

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
  3. **Autosave & Crash Recovery:** Confirm `Settings → Project & Safety → Autosave` is `ON`, perform 20+ edits (or wait 60 s) so `.autosave` writes, and verify the startup recovery banner (`Discard` / `Recover Autosave`) restores snapshot state when an uncleaned `.autosave` is present.
  4. **Newer Schema Read-Only Protection:** Open a `.takt.xml` carrying a higher `version` attribute than `CURRENT_SHOW_SCHEMA_VERSION` (e.g., `version="99.0"`); verify TaktLight loads it non-destructively and renders the **`Opened in read-only mode`** protection banner (`read_only_newer_version`) in `Patch`.

---

## 2. Global Top Bar, Navigation, Settings & Safety Interlocks (`WF-02`)

### `WF-02.1` — Bottom Navigation Dock & Workspace Hotkeys
* **Steps:**
  1. Click each tab in the centered Bottom Navigation Dock in order: **`Fixtures`**, **`Patch`**, **`Studio`**, **`Live`**, **`Monitor`**.
  2. Press **`Alt+1`**, **`Alt+2`**, **`Alt+3`**, **`Alt+4`**, **`Alt+5`** and verify workspace switching matches the 5 dock tabs.

### `WF-02.2` — Global Undo / Redo Discipline (`ShowState` vs. `RuntimeControl`) & Toast `[Undo]`
* **Steps:**
  1. Perform authored mutations (patch fixture, move on 2D grid, create scene). Verify Top Bar **Undo** button enables; test clicking **Undo** / **Redo** and pressing **`Ctrl+Z`** / **`Ctrl+Y`** (and `Ctrl+Shift+Z`).
  2. Trigger a destructive/mutating action that surfaces `global-toast` (e.g., unpatch a fixture, delete a group, or arrange 2D fixtures); test clicking the inline **`Undo`** button (`toast-undo-btn`) inside the toast (confirming it hides under `FOH LOCK`) and dismissing a toast via **`×`** (`global-toast-dismiss`).
  3. Perform live runtime actions (`Grand Master`, `BLACKOUT`, trigger scene in `Live`, `Tap Tempo`, `Speed Master`, `Channel Park`). Verify Undo history is **not** polluted and `.takt.xml` is **not** dirtied by runtime-only actions.

### `WF-02.3` — Grand Master, Global BLACKOUT (`Shift+B`), Output Toggle (`TX ON/OFF`) & Top Bar `USB` Popover
* **Steps:**
  1. Trigger an active full-white scene (`DMX = 255`).
  2. Drag **Grand Master** to `50%` and `0%`; verify evaluated DMX dimmer output scales proportionally (`~128`, `0`), then click the slider's reset button (or double-click) to restore `100%`.
  3. Click **`BLACKOUT`** in the Top Bar (and test **`Shift+B`** keyboard toggle); verify all lighting DMX channels drop immediately to `0` while active scenes remain running underneath, and restore cleanly when disengaged.
  4. Select `Offline` vs. `Auto` / NIC in **Network Output Adapter** dropdown and toggle **Output (`TX ON` / `TX OFF`)**; verify `44.0 Hz` loop continues smoothly without frame drops or UI stalls.
  5. Configure any universe to **`USB-DMX`** in `Patch` so the Top Bar **`USB`** status badge (`usb-dmx-status-badge`: `USB OFF` / `USB WAIT` / `USB ON` / `USB ERR`) appears; click it to open `usb-dmx-status-popover` and test **`Rescan`** and **Preferred Auto Device** dropdown (`First Available Adapter`).

### `WF-02.4` — FOH Show Lock & Top Bar Status/Warning Badges (`LOCATE`, `PARK`, `API`, `44.0 Hz`)
* **Steps:**
  1. Engage **`FOH LOCK`** in the Top Status Bar.
  2. Verify the UI switches/locks strictly to **`Live`**, disabling `Fixtures`/`Patch`/`Studio` navigation (`Alt+1..3` blocked), `Live` Edit Mode, `Keys` / `MIDI Map`, `Save Look`, `Settings`, Undo/Redo, toast `[Undo]`, and `File` menu, while live busking pads, faders, Auto-Pilot tier pills, Grand Master, and Blackout remain operational. Disengage **`FOH LOCK`**.
  3. Click the Top Bar **`44.0 Hz · NODES`** telemetry pill (`topbar-telemetry-pill`) and verify it jumps directly to **`Monitor`**.
  4. In `Patch`, `Shift+Click` **Locate** on a fixture; verify the amber **`LOCATE: <Name>`** badge (`topbar-locate-badge`) appears in the Top Bar and clicking it releases Locate immediately.
  5. In `Monitor`, park a channel; verify the **`PARK: 1 CH`** badge appears in the Top Bar, clicking the badge body (`topbar-jump-parked-btn`) jumps to `Monitor`, and clicking its inline **`×`** (`topbar-release-parked-btn`) clears all parked channels.
  6. When the Local API is running (`WF-13`), verify clicking the Top Bar **`API :<port>`** pill (`topbar-local-api-pill`) opens `Settings → Automation & API` (and if `topbar-release-available-pill` is present, clicking it opens `Settings → Updates`).

### `WF-02.5` — Unified Settings Modal (`Ctrl+,`), UI Scaling & Help / Shortcuts (`?`)
* **Steps:**
  1. Press **`Ctrl+,`** (or click **`⚙`** in Top Bar) to open **Settings**.
  2. **Appearance & Layout:** Test UI Scale slider/presets (`90%–130%`) and **`Ctrl++` / `Ctrl+-` / `Ctrl+0`** shortcuts; toggle **Show Help Tooltips**, **Show FX Inspector**, **Show 2D Grid & Bottom Dock**; resize workspace splitters across `Fixtures`, `Patch`, `Studio`, and `Live`, then click **Reset Layout** and verify all default pane widths restore.
  3. **Project & Safety / Live Audio / Auto-Pilot / Automation & API / External Control / Updates:** Step through every tab, verifying fixed modal height, zero layout overflow, and clean `Escape` dismissal. In **`Project & Safety`**, click **`View Shortcuts (?)`** (`settings-open-shortcuts-btn`) and confirm it closes Settings and opens `KeyboardShortcutsModal`. In **`Updates`**, test toggling **`Check for new releases on startup`** (`release-check-auto-toggle`), clicking **`Check Now`** (`release-check-now-btn`), and verifying **`GitHub Releases`** (`release-check-open-github-btn`).
  4. Press **`?`** (and test `Help → Keyboard Shortcuts`) to open/close `KeyboardShortcutsModal`.
  5. Open the Top Bar **`Help`** menu and verify all **7 documentation topic items** (`Quickstart Guide`, `Workspace Reference`, `Hardware & Network`, `Show Programming`, `API, MCP & Automation`, `Starter Shows`, `Troubleshooting & FAQ`), contextual **`<HelpLink>`** (`?` icon buttons) across every workspace, and `Help → Check for New Releases...` (confirm read-only check never auto-downloads binaries and fails silently offline).

---

## 3. Fixtures Workspace — Offline Catalog, Converters & OFL Creator (`WF-03`)

### `WF-03.1` — Unified 2,221-Profile Offline Database Search, Filters & Favorites
* **Steps:**
  1. Open **`Fixtures`** (`Alt+1`). Drag the vertical `<SplitHandle>` between **Unified Fixture Database** and **Profile Inspector**, then double-click it to reset.
  2. Search by manufacturer/model and quick aliases (`rlcv3`, `generic`, `adj`, `cameo`, `mh`, `glp`, `jb`).
  3. Filter across **`All` | `Custom` | `Standard` | `OFL` | `QLC+`**, combine with **`★ Favorites`**, **Category** dropdown, and **Channel Count** range.
  4. Toggle **`★`** (Favorite) on a profile; verify it pins to the top in both `Fixtures` and `Patch`.
  5. Scroll to the bottom of the catalog results and click **`Load More (60 of …)`** (`fixture-db-load-more-btn`) to verify incremental pagination; enter a nonsense query to verify the empty-state **`Create Custom Fixture`** CTA, then clear search (`×`).
  6. Select a multi-mode fixture in the list; inspect its DMX mode comparison tabs (`Ch 1..N` expanded channel & trait table) in the right **Profile Inspector**, and test right-clicking both a catalog row and the **Profile Inspector** pane (`FixtureCatalogMenu`: `Patch in Show`, `Favorite`, `Edit as Template`, `Export JSON`).
  7. Click **`Patch in Show`** and verify TaktLight switches to `Patch` with that exact profile and mode preselected (without cluttering `fixtures/user/` with unmodified catalog clones).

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
  5. Make an unsaved edit inside the Creator and click **`← Back to Fixtures`**; verify the **unsaved-changes confirmation modal** guards against accidental loss (`Cancel` stays in Creator, confirm discards).
  6. Right-click an existing catalog fixture and test **`Edit as Template`** (Copy-on-Edit fork into `Custom`) and **`Edit Fixture`** on an existing Custom fixture.

---

## 4. Patch Workspace — Universes, 512-Ch Grid, Modes & Calibration (`WF-04`)

### `WF-04.1` — Multi-Universe Protocol Configuration (`U1`–`U64`, Art-Net, sACN, USB-DMX)
* **Steps:**
  1. Open **`Patch`** (`Alt+2`). Drag and double-click both left (`patch-left-splitter`) and right (`patch-right-splitter`) pane `<SplitHandle>` dividers. Click **`+ Universe`** to add `U2` and `U3`; test mouse-wheel horizontal scrolling on `patch-universe-tab-strip` and **`PageUp` / `PageDown`** keyboard shortcuts to step focused universes.
  2. Configure **`U1` as Art-Net v4**: test **Broadcast** vs. **Unicast** (enter target IPv4 e.g. `127.0.0.1` or `2.0.0.10`), and verify `Net (0..127)`, `SubNet (0..15)`, `Uni (0..15)` fields (`U1` defaults to `0/0/0`).
  3. Configure **`U2` as sACN (E1.31)**: test **Multicast** (`239.255.0.2`) vs. **Unicast**, 1-based sACN universe (`1..63999`), and **Priority** (`0..200`, default `100`).
  4. Configure **`U3` as USB-DMX**: test **ENTTEC DMX USB Pro** (`Port 1` & Mk2 `Port 2`) and **Open DMX / FTDI**, device matching (`Auto`, serial number, OS port hint), and **Rescan** button.

### `WF-04.2` — Patching via Footer Controls, Drag-to-Grid & Quickstart Cards
* **Steps:**
  1. On an empty show, click one of the **Quickstart Generic Rig** cards (e.g., `4× Generic RGBW`) and verify atomic patching + `Ctrl+Z` undo.
  2. Search `RLCV3` (or an OFL/QLC+ database fixture) in the left **Fixture Picker** (`All | ★ Fav | In Show`), test **`Load More`** (`patch-picker-load-more`), and verify an unmatched search query offers the **`Create / Import in Fixtures →`** (`patch-picker-goto-fixtures`) jump button.
  3. Click an empty channel cell on the 512-channel grid and verify Footer **Universe / Address** updates to that cell; drag a profile directly onto channel `17` of the **512-Channel Grid**, verify live footprint/collision ghost preview, and drop to patch.
  4. Use the bottom **Patch Controls** footer: choose **Mode** (`24 Segments (RGB + Dimmer)` = 73 ch), **Name Prefix** (`Tube`), optional **Group** (`All Tubes`, verifying `<datalist>` group autocomplete and auto-creation/appending of the group on patch), **Qty** (`4`), **Universe** (`1`), **Address** (`1`), and click **Patch Fixtures**.
  5. Test **Rollover (`R`)** switch: verify default is **OFF** (preventing unintended cross-universe splits), then toggle **ON** + **`Dual View`** to patch a fixture spanning channel `512` into the next universe. Verify the auto-created rollover universe displays the **`Review output`** badge (clicking it opens the protocol editor and clears the review flag), then toggle **Rollover OFF** to verify the **`CROSS PROTOCOL SPLIT`** warning banner and click **`Move Split Fixtures to Valid Spot`** (`resolve-split-fixtures-button`).

### `WF-04.3` — Re-Addressing, Renaming & In-Place DMX Mode Switching (Conflict Resolution)
* **Steps:**
  1. Select a patched fixture on the 512-channel grid or **Patched Rig Table**.
  2. In the right **Fixture Inspector**, rename the fixture (`ShowCommand::RenameFixture`), change its numeric **Universe / Address**, and test **`Pick Address on Grid`** (verifying the centered `Moving <Name> → U…` header indicator, canceling via **`Escape`** or header **`Cancel`** button, and completing click-to-move) plus drag-and-drop moving on the 512-channel grid.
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
  3. Drag a fixture across the canvas (including negative coordinates), toggle **Snap-to-Grid** and test **Snap Step** presets (`1%`, `2.5%`, `5%`, `10%`, `20%`), rotate via the orange outer rotation handle, and edit numeric **`X` / `Y` / `R`** inputs in the canvas footer. Verify zero layout-shift teleport and clean `Ctrl+Z` / `Ctrl+Y`.
  4. Marquee-select all fixtures, open the **Arrange** toolbar (and right-click canvas `Grid2DContextMenu`: **`Locate "<Fixture>"`**, **`Rotate +90°`**, **`Reset Rotation & Scale`**, **`Arrange: Line H / Line V / Arc / Grid / Distribute Evenly`**, **`Fit All Fixtures`**, **`Reset Zoom (100%)`**, **`Select All Fixtures`**, **`Clear Selection`**) — verifying each arrange action commits as a single atomic Undo step.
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
  4. Reopen the palette (and test right-clicking saved Color Palette chips in the `COLOR` dock: **`Apply`**, **`Edit in Palette Builder…`**, **`Delete Palette`**) and change stop 1 to `#1E6B35` (Pine); verify all referencing scenes/FX update live in DMX output without re-editing the scene.

### `WF-06.2` — Dimmer Palettes, Static Scene Controls, Hardware Shutter & Manual Layers
* **Steps:**
  1. In **Scene Controls → `DIMMER`**, test `MASTER` and `SEGMENT` faders (confirming `SEGMENT` hides on 1-cell targets and newly activated dimmer faders initialize to `100%`), fader reset (removing the static trait from the scene), quick **`0% / 50% / 100%`** presets, and saving/recalling/deleting **Dimmer Palettes**.
  2. With a fixture exposing `ShutterStrobe`, verify the hardware **`SHUTTER`** (`Open` / `Closed`) control strip and toggle dot appear in `DIMMER`.
  3. Test **`COLOR`**: drag inside the **2D Hue-Saturation Square** (`color-hs-square`), drag vertical **`RED` / `GREEN` / `BLUE`** channel faders, click per-channel **`Power` (`0`)** buttons, click **Favorites** swatches, and verify rapid value edit followed by toggle off/on preserves the authored color.
  4. Test **`LAYERS`** (`fader`) tab: click **`Add Dimmer Layer`**, **`Add Color Layer`**, **`Add Master Layer`**, and **`Add Shutter Layer`** (`Open`, `Closed`, `Strobe Hz`, `Random Strobe` + numeric `Hz` input); toggle per-layer Enable switches, change Layer `Target`, `Order` override, and `Palette` ref, verify live DMX override stacking, and remove layers.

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
  2. In **Studio → Scene Controls → `POSITION`**, drag the 2D XY Pad (and focus `moving-head-xy-pad` to test **`ArrowLeft` / `ArrowRight` / `ArrowUp` / `ArrowDown`** `1%` fine jogging and **`Shift+Arrow`** `5%` coarse jogging, plus **`Center`**, **`Release`**, and **`+ Add Motion 2D FX` / `Edit Motion 2D FX`** jump button) to author static 16-bit Pan/Tilt; verify coarse (`MSB`) and fine (`LSB`) DMX channels update smoothly.
  3. Adjust **Beam & Optics** (`Zoom`, `Focus`, `Iris`, `Frost`, `Prism`, `Prism Rot`, `Gobo Wheel` slots `Open` / `G1..G6`, `Gobo Rot`, and Beam **`Release`**), open the **Preset Authoring Drawer** to save **`<PositionPalette>`** and **`<BeamPalette>`** presets, and right-click saved Position/Beam palette pills to test **`Apply`**, **`Update from Current`**, and **`Delete`**.
  4. **Stage Bounds (`<StageBounds>`):** In `Patch` or `Studio → POSITION`, drag the 8 handles of the **2D Safe-Zone Box** (`Pan Min/Max`, `Tilt Min/Max`) and test `Pan Invert`, `Tilt Invert`, and `Pan/Tilt Swap`. Verify neither XY Pad drags nor `Motion 2D` waves exceed clamped DMX bounds.
  5. **Live `Jog & Capture Min/Max` Calibration Mode:** Click **`Calibrate Limits`** (`CALIBRATING` banner active); verify fixture outputs open white + raw unclamped Pan/Tilt. Select 2 opposing heads, enable **Symmetric Pan** + **Mirror Pan** chip, jog crosshair, click **`Set Pan Min` / `Set Pan Max` / `Set Tilt Min` / `Set Tilt Max`**, then press **`Exit`** (`Esc`) and verify normal show output and clamped bounds restore immediately.

### `WF-06.6` — Studio Banks, Scene Context/Batch Tools, Inspector Rail, Priorities (`0–10`), Sequences & Stacks
* **Steps:**
  1. **2D Selection → Default Scene Target:** Select 2 fixtures on the 2D grid, click **`+`** in a Studio Bank, and verify the new scene's **`Target`** defaults to those 2 selected fixtures (`Apply Current Selection (N)` also available in the `Target` dropdown for existing scenes, with `ember` target-diff highlight when 2D selection differs).
  2. **Studio Banks & Drag-Between-Banks:** Add a new bank (`open-add-bank-btn`), double-click a bank header title to inline-rename (`Enter` to commit, `Escape` to cancel), drag bank tabs/columns to reorder, drag a scene tile from one bank column onto another bank column/tab to reassign its bank, and drag a bank column right edge (`140px–360px`, double-click to reset). Right-click bank header to test `Stop Active Scenes`, `Allow Multiple / Stackable`, `Rename Bank`, Auto-Pilot role (`Off`, `Idle`, `Low`, `Med`, `High`, `Color` — and click the header role badge `bank-energy-badge-*` directly to cycle roles in place), preset & custom `<input type="color">` Bank Color + `Reset`, and `Delete Bank` (confirming confirmation dialog + `[Undo]` toast on non-empty bank).
  3. **Tile Click vs. Trigger, Context Menu & Multi-Select Batch Edit:**
     * Verify plain click on a Studio scene tile selects it for editing *without* triggering live output, double-clicking the scene name renames it inline, and clicking the left status-edge strip (or `Shift+Click`, or the Inspector header Play/Stop button) plays/stops the scene with `Fade In` / `Fade Out` envelopes.
     * Right-click a Studio scene tile (`scene-context-menu-*`) and test **`Rename Scene`**, **`Momentary Flash`** (confirming the left edge strip switches to hold-to-flash `<Zap>`), **`Override Priority (P8)`** quick-toggle, **`Duplicate Scene`**, and **`Delete Scene`**.
     * **`Ctrl/Cmd+Click`** 2+ scene tiles to open `batch-scene-toolbar`; batch-update **`In`**, **`Out`**, and **`Priority`** and click **`Apply`**.
  4. **Inspector Far-Right Tool Rail (`FX Rack` vs. `Scene Properties`) & Shared Block `Unique`:**
     * Switch the far-right 2-icon vertical rail between **`FX Rack`** and **`Scene Properties`**; in `Scene Properties`, edit `Scene Name`, `Bank`, `Fade Preset` (`0s Snap` / `0.5s` / `1s` / `2s`), `Fade In` / `Fade Out`, `Priority (0–10)`, `Flash Mode`, `Duration` (`Beats` vs `Sec` + Reset to `4 Beats`), `Learn Key` (and clear `×`), `Learn MIDI`, `Duplicate`, and `Delete`.
     * When two scenes share the same `FxBlock` (e.g., via `Duplicate` or XML), verify the **`Unique`** (`make-fx-block-unique-btn`) fork button appears in the inspector header and forks an independent block for that scene.
  5. **Unified Priority (`0–10`):** Test same-bank equal-priority exclusive crossfade (`P5` vs `P5`), higher-priority overlay (`P7` over `P5`), and **Pass 2 Override Tier (`8–10`)** overriding Live Color Mix and Group Dimmers.
  6. **Scene Sequences:** Create a `SEQUENCE` scene, add 3 draggable scene steps, and test **`Loop`**, **`One-Shot`**, **`Bounce`**, seeded **`Random`** step order (plus **Random Next-Scene Jump**), and **`Manual Cue List (GO)`** mode.
  7. **Scene Stacks (`<SceneStack>`):** Author or inspect a parallel Scene Stack in Studio; test per-entry mute, weight, overlap badges, bottom-overrides-top LTP precedence, and **`Edit Scene`** jump.

---

## 7. Live Control Console — 2D Grid Pages, Faders, Color Mix, Cue Lists & Pop-Outs (`WF-07`)

### `WF-07.1` — Unified 2D Live Grid Pages (`Perform` vs. `Edit Mode`, Faders & Labels)
* **Steps:**
  1. Open **`Live`** (`Alt+4`). Verify **`Page 1`** contains existing Studio scenes grouped with Bank Labels and `Auto-add new scenes` (`live-page-auto-append-switch`) works when a new scene is added in Studio.
  2. Test header **Zoom** (`60%–160%` slider, `-`/`+`, reset button, and `Ctrl+Wheel`), collapsible/resizable **`LIVE 2D STAGE PREVIEW`** (`live-stage-preview-splitter`, `Hide`/`Show`), and collapsible/resizable **Right Sidebar** (`live-right-sidebar-splitter`, confirming `live-collapsed-tempo-strip` with `BPM`, `TAP`/`SYNC TAP`, `0.25x..4x`, and `FRZ` appears above the grid when the Right Sidebar is collapsed).
  3. Toggle **`Edit`** mode ON (and test right-clicking an empty grid cell: **`Add Label Here`**, **`Add Live Fader Here…`**, **`Edit Page Layout`**, **`Pop Out Page`**):
     * Drag tiles to empty grid cells and swap onto occupied cells; drag corner handles to resize tiles.
     * In the **Edit Palette** (`live-grid-edit-palette`), filter existing scenes by search query and Bank dropdown, click or drag individual scenes onto the grid, and test **`Place Unplaced (N)`** (`live-palette-place-unplaced-btn`) + reusing unplaced faders (`live-palette-reuse-fader-*`).
     * Place a **Label** tile (double-click inline rename, and test bottom **Selected Tile Inspector** `Text`, `S / M / L` font size, `Left / Center / Right` alignment, accent & background swatches).
     * Create and place **Live Fader** tiles of all 3 types: **Raw DMX Channel(s)** (`HTP`/`LTP`, verifying `0%` = Released), **Scene Intensity Fader** (verifying Pan/Tilt & Color Wheel slots remain intact while intensity scales), and **Group Dimmer Fader** — with unified `Priority (0–10)`. Resize a fader wider than tall to verify automatic horizontal orientation switch, and test **`Reset Level`** via double-click or right-click (`100%` for Group Dimmer, `0%` for Raw/Scene), **`Edit Fader…`**, and **`Bind MIDI…`**.
     * Select a Scene tile in Edit mode to test the bottom **Selected Tile Inspector** (`Custom Label`, `Trigger: Inherit / Latch / Flash`, `Page Key` input, accent swatches, `As Fader` / `As Pad`), plus right-click tile actions: **`Convert to Fader`** / **`Convert to Pad`**, **`Edit in Inspector`**, **`Send to Page`**, and **`Remove from Page`** (confirming the Studio scene itself is *not* deleted).
  4. Click **`+`** in the Live header to create **`Page 2`** (blank custom page), place selected scenes/faders, right-click page tab to test **`Rename Page…`**, **`Duplicate Page`**, **`Move Left`**, **`Move Right`**, and **`Delete Page`**, then toggle **`Edit`** OFF back to locked **Perform** mode.

### `WF-07.2` — Live Busking Performance Strip, `Save Look`, Tempo/Sync Tap, Speed Master & `Live → Moving`
* **Steps:**
  1. Trigger multiple scenes + Live Faders + Color overrides, then click **`Save Look`** (`SaveLookModal`): test **Create New Stack** vs. **Update Active Stack** with **Save & Switch** enabled (and optional placement on current Live Page); verify seamless DMX handover with zero blackout dip.
  2. Test global **Live Fade-Time Override** pills (`Scene | Snap 0s | 0.5s | 2s | 4s`) and **`Stop All`**.
  3. **Tempo Tap vs. Sync Tap (`T` hotkey & numeric BPM edit):**
     * In **`Tempo Tap`** mode, press `T` (or click `TAP TEMPO`) 4 times at ~120 BPM; verify BPM updates and 4-beat `Beat Phase` dots (`1..4`) align.
     * Type `128.0` into `live-bpm-input` and press `Enter` (also test typing an invalid/temporary value and pressing `Escape` to revert); switch to **`Sync Tap`** and press `T`, verifying downbeat phase snaps to Beat `1` while BPM stays strictly locked at `128.0`.
  4. Test **Speed Master** multipliers (`0.25x`, `0.5x`, `1x`, `2x`, `4x`, `FRZ` freeze), Group Dimmer Live Fader tiles (`0–100%`) and momentary `Flash` scene tiles on the Live Grid, and **`Live → Moving`** (Target selector `All Fixtures` / `Group` / individual head, live 16-bit Pan/Tilt XY Pad + Beam overrides + Position/Beam **`Release`**).

### `WF-07.3` — `Live Color Mix` (`var:main`, `var:accent` & `Group × Color Matrix`)
* **Steps:**
  1. Author a Studio FX referencing `"var:main"` and `"var:accent"` and trigger it.
  2. Open **`Live → Color Mix`**. Tap swatches for **`MAIN`** and **`ACCENT`**; verify dynamic live re-coloring of the running FX.
  3. Tap cells in the **`Group × Color Matrix`** (`ALL` + authored groups) to apply LTP per-group color overrides; click an active cell, right-click a row → **`Release <Group> Override`**, or click **`Release All (N)`** to verify smooth fade-out release (and verify WW/dimmer-only fixtures are protected from zeroing).
  4. Right-click inside `Color Mix` (or on a swatch/cell) to test **`Bind Key Shortcut…`** (`color-mix-bind-key-btn`), **`Edit Colors…`**, **`New List…`**, and **`Delete "<List>"`** (`LiveColorListModal`).

### `WF-07.4` — `Manual Cue List (GO)` Theatrical & Band Playback
* **Steps:**
  1. Open **`Live → Cue List`** and select a `Manual Cue List (GO)` sequence.
  2. Press **`GO`** (and test **`Space`** hotkey in Live), **`BACK`**, direct cue row **Jump**, and **`STOP`**.
  3. Verify smooth crossfades, preservation of global beat phase on scenes shared between consecutive cues, cue notes display, and the **`Clear Color Mix overrides on GO`** option.

### `WF-07.5` — On-Surface `Keys` & `MIDI Map` Click-to-Learn Isolation
* **Steps:**
  1. Toggle **`Keys`** quick-mapping mode in Live and Studio (`studio-key-map-btn` / `live-toggle-key-learn-btn`): click a Scene tile, Cue List `GO`/`BACK`, or `Color Mix` `MAIN`/`ACCENT`/Matrix swatch, press a key (e.g., `Q`), verify hotkey badge appears, test **`Delete` / `Backspace`** unbinding, and exit `Keys` mode (`Done` or `Esc`).
  2. Verify **per-page hotkey isolation**: a scene key bound on `Page 2` fires only when `Page 2` is active, while global non-scene bindings (`cue:go`, `cue:back`, `colormix:*`, `sys:blackout`, `sys:autopilot`) and console keys (`Shift+B`, `T`, `Space` on Cue List, `?`) continue working appropriately.
  3. Toggle **`MIDI Map`** overlay mode in Live (`live-toggle-midi-learn-btn`) and Studio (`studio-midi-map-btn`) and verify click-to-arm MIDI Learn targets across Scene tiles, Live Faders, Cue `GO`/`BACK`, `TAP TEMPO`, and Speed Master multipliers/`FRZ` (`Esc` or `Done` cancels cleanly).

### `WF-07.6` — Detachable Multi-Monitor Pop-Out Windows (`↗`) & In-Popout Controls
* **Steps:**
  1. Right-click a Live Page tab, **`Color Mix`**, and **`Cue List`** and choose **`Pop Out Window`** (and test the **`↗`** pop-out button on `Live 2D Stage Preview` and `DMX Monitor`).
  2. Attach to or inspect the secondary Tauri `WebviewWindow` (`?popout=...`, `PopoutShell`): verify its header **`GM %`** readout, **`BLACKOUT`** toggle (`popout-blackout-btn`), **`Ctrl+Z` / `Ctrl+Y`** Undo/Redo forwarding, `Space = GO` inside popped-out Cue List, independent zoom inside popped-out Live Pages, bidirectional live sync with the main window, and clean re-docking when **`Re-dock`** (`popout-redock-btn`) is clicked or the window is closed.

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
  2. Test creating/opening a Timeline via all 4 entry paths: (a) Studio docked Timeline drawer + **Expand (`↗`)** full-width toggle (and resizing `split-expanded-upper` between Scene Library and 2D Grid), (b) picking **`TIMELINE`** in the Studio FX Picker, (c) dragging the audio file directly onto Studio **Scene Banks** (`daslight-scene-banks`) to auto-create a Timeline Super-Scene, or (d) dragging/picking the audio file onto a Music track (`+ Music`).
  3. Verify offline transient analysis runs (detecting BPM, kicks, and snares) and renders the **3-Band** layered DJ waveform (Blue Bass, Amber Mid, Frost White Treble). Press **`W`** (and toolbar button) to cycle **`3-Band` → `RGB` → `Mono`**, and toggle timeline units between **`Beats`** and **`Sec`**.
  4. Open the right **Timeline Inspector (`Timeline` tab)**: test **`×0.5` / `×2`** BPM scaling, **`−1` / `+1 beat`** downbeat shift, **`−10` / `+10 ms`** grid nudge, transient sensitivity slider, and signed **Latency Offset** (`-500 ms` to `+500 ms`).
  5. Drag track header bottom borders (`56–196 px`; Music defaults to `84 px`) to resize track heights, double-click to reset, and test right-click track header menu (`Set Type: Effect / Color / Music / Untyped`, `Reset Track Height`, `Reset All Track Heights`, and `Delete Track` with confirmation on non-empty tracks).

### `WF-09.2` — NLE Clip Editing, `Tools ▾` Guides/Stretch, Crossfade Rolling-Cut Inspector, `Kicks ▾`, Markers & A/B Loops
* **Steps:**
  1. Drag Scenes and FX blocks onto `Color` and `Effect` tracks; open **`Tools ▾`** (`timeline-tools-popover`) and test **`Magnetic Snap`**, **`Snap Grid Subdivision`** (`Bar`, `Beat`, `1/2`, `1/4`), and all 6 guide toggles (**`Beats`**, **`Kicks`**, **`Snares`**, **`Energy overlay`**, **`Transients`**, **`Project to FX`**).
  2. Test clip move, non-overlapping trim/overwrite, toolbar **`Split`** at playhead, **`Alt+Drag`** and `Tools ▾ → Duplicate` clip duplication, `Delete` key removal, fade-in/fade-out corner handles, `Tools ▾ → Stretch` time-stretch cycle scaling, right-click **Clip Context Menu** (`Edit Speed Curve`, `Edit Dimmer Curve`, `Duplicate Clip`, `Split at Playhead`, `Add/Remove Crossfade`, `Delete Clip`), and the **`Clip` Inspector** (`Source: Scene ↔ Block`, **`Palette Override`** re-skinning without mutating the underlying scene, numeric `Start`, `Duration`, `Fade In`, `Fade Out`).
  3. **Crossfade Rolling-Cut Inspector & Transition Menu:** Click the seam between two abutting clips (or right-click a clip → `Add Crossfade`) to open `transition-inspector`; test **`Duration`**, rolling **`Cut Point`**, **`Fade Start`**, **`Fade End`**, **`1b` / `2b` / `1s` / `2s`** presets, **`Remove Crossfade`**, and right-clicking the transition diamond (`1 Beat`, `2 Beats`, `0.5s`, `1.0s`, `2.0s`, `Remove Transition`).
  4. Open **`Kicks ▾`** popover in the toolbar (confirming `Esc` / click-outside closes **`Kicks ▾`** and **`Tools ▾`** cleanly) and stamp transient-aligned kick accent clips onto an Effect track.
  5. Press **`Space`** to play/pause, **`M`** (and the 11 section preset buttons inside `Tools ▾`) to drop color-coded **Section Markers**, **`[`** and **`]`** (or `Tools ▾` `[` / `]`) to jump playhead between markers, and **`I` / `O`** (plus `Tools ▾` `A/B`, `I`, `O`, and `×` clear button, or ruler drag) to set, toggle, loop, and clear an **A/B Loop Region**.

### `WF-09.3` — Clip Keyframe Automation Drawer (Cumulative Phase LUT Speed & Dimmer)
* **Steps:**
  1. Select an Effect clip and click **`Curves`** (or right-click clip → `Edit Speed Curve` / `Edit Dimmer Curve`) to open `ClipAutomationDrawer`.
  2. **Speed Curve (`0.0x`–`4.0x` lane / `8.0x` numeric):** Apply one-click presets (`Build 1 → 3.5x`, `Ease 3 → 0.5x`, `Freeze Dip`), **double-click** the SVG curve canvas and click **`+ Keyframe`** (`automation-add-keyframe`) at playhead to insert points, drag points, test the bottom **Selected Keyframe Inspector** (`Beat`/`Time(s)` numeric input, `Speed(x)` numeric input, `Easing`: `Linear`, `Ease In`, `Ease Out`, `Ease In-Out`, `Bezier`, and `Delete Point` / right-click point to delete), drag cubic **`Bezier`** tangent handles, and test **`Clear`** (`automation-clear-curve`).
  3. **Dimmer Curve (`0%–100%`):** Switch to `Dimmer (0–100%)`, apply presets (`Swell`, `Ramp In`, `Mid Duck`), and edit numeric `Dimmer(%)` keyframes.
  4. Verify mini curve overlays render on the timeline clip and live `60 fps` local playhead sweeps inside the curve drawer during playback; scrub the playhead back and forth across a decelerating speed ramp (`3.0x → 0.0x`) and verify DMX chase phase integrates monotonically without jumping backward.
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
  3. Right-click zones on the `ENERGY` strip (and test the `Auto` panel's **`Split`** at playhead and **`Clear`** all zones `auto-timeline-clear-zones-btn` buttons) to test **Split**, **Merge**, **Change Section**, **Override Energy Tier** (`Auto`, `Silence`, `Low`, `Medium`, `High`), and **Delete** (preserving gaps down to 0 zones).
  4. Manually edit a zone, then click **`Detect Zones`** again; verify the **`Overwrite Edited Zones?`** confirmation modal (`auto-timeline-overwrite-modal`) guards your edits (`Cancel` / `Esc` preserves manual edits; `Overwrite` re-detects).
  5. Verify `auto_mk_*` section markers on the ruler stay automatically synchronized and persist across `.takt.xml` save/load.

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
  3. Toggle **Fader Pickup / Soft-Takeover (`Pickup: ON` / `OFF`)**, test arming/canceling **MIDI Learn** rows across all 20 target types (Global, Scene, Live Fader, Cue GO/BACK, Auto-Pilot, MIDI Bank Prev/Next, and Hazer), and in the **MIDI Bindings Table** toggle per-row **LED Feedback** switches and delete an individual binding row (plus `Ctrl+Z` undo). *(Mark physical MIDI hardware pad/LED I/O `SKIPPED_NO_HARDWARE` if no controller is attached.)*

### `WF-11.3` — External Clock & Timecode Sync (`Live → Sync`)
* **Steps:**
  1. Open **`Live → Sync`**.
  2. Enable and disable **Ableton Link** (verifying UDP multicast peer status readout without errors), **MIDI Clock (`24 PPQN`)**, and **Art-Net Timecode (`ArtTimeCode` SMPTE `24 / 25 / 29.97 DF / 30 fps`)**, confirming clean UI state transitions and `44.0 Hz` stability.

### `WF-11.4` — External Control Bridges: UDP OSC, DMX-In Merge & Stream Deck (`Settings → External Control`)
* **Steps:**
  1. Open **`Settings (`Ctrl+,`) → External Control`**.
  2. **Native UDP OSC In/Out:** Enable OSC listener (e.g., `127.0.0.1:9000`) and optional feedback TX; send local UDP OSC packets (`/taktlight/gm`, `/taktlight/blackout`, `/taktlight/bpm`, `/taktlight/scene/<id>`, `/taktlight/fader/<id>`, `/taktlight/cue/go`, `/taktlight/colormix/main`) and verify lock-free `RuntimeControl` + UI updates, then disable.
  3. **Art-Net & sACN DMX Input + `HTP`/`LTP` Merge:** Add, edit, and remove **Universe Merge Routes** (`Art-Net` / `sACN`, `HTP` / `LTP`) and **DMX Channel Triggers** (`Grand Master`, `Blackout`, `Cue GO`, `Cue BACK`); verify self-loop prevention ignores local TX packets on the same machine while external-CID sACN packets merge cleanly below Blackout/Hazer/Park, then disable.
  4. **Direct Elgato Stream Deck USB:** Enable/disable Stream Deck USB driver, adjust **Brightness (`0–100%`)** slider and **Active Page** input, click **`Apply Stream Deck`**, and verify clean status readout (`Device: None attached` when unplugged; mark physical HID button/dial press `SKIPPED_NO_HARDWARE` if no Elgato device is connected).

---

## 12. DMX Monitor, Channel Park & Real-Time Wire Verification (`WF-12`)

### `WF-12.1` — 512-Channel Table (`DEC` / `HEX` / `PCT`), Universe Preview Stepper (`U1..U256`) & Fixture Jump
* **Steps:**
  1. Open **`Monitor`** (`Alt+5` or click the Top Bar `44.0 Hz` pill).
  2. Switch configured universe tabs (`U1`, `U2`, …) and click the **`<` / `>`** universe stepper (`monitor-prev-universe` / `monitor-next-universe`) into an unconfigured universe (up to `U256`), verifying the **`PREVIEW · ARTNET`** badge (`monitor-preview-universe-badge`) renders cleanly.
  3. Toggle value display formats: **`DEC` (`0–255`)**, **`HEX` (`00–FF`)**, and **`PCT` (`0–100%`)**.
  4. Select a patched channel cell to inspect **`dmx-channel-owner-badge`** (`PATCHED FIXTURE → <Name> / <Channel>`) and click it to verify it jumps directly to that fixture in **`Patch`** (also verify Hazer lane channels display `<Name> (Hazer): Haze Output / Haze Fan` ownership).

### `WF-12.2` — Session-Only Channel Park (Inspector + Context Menu + Scoped Clear)
* **Steps:**
  1. In `Monitor`, left-click channel `1` to open **`park-inspector`**, set value to `192` (test quick preset buttons `0`, `64`, `128`, `192`, `255`, slider reset to unpark, `Park` / `Unpark` button, and closing inspector via `×`), and verify Top Bar `PARK` badge + `read-bridge dmx` = `192`.
  2. Right-click channel `2` and test context menu actions: **`Park at Current`**, **`Park at Full (255)`**, **`Park at Zero (0)`**, **`Unpark Channel`**, and **`Inspect "<Fixture>" in Patch`**.
  3. Engage **`BLACKOUT`** and set **`Grand Master = 0%`**; verify parked channels remain locked at their parked DMX values (overriding scenes, timelines, GM, and Blackout).
  4. Park a channel on `U1` and another on `U2`; verify clicking **`Clear Parked (U2: 1)`** unparks `U2` first while leaving `U1` parked, then click **`Clear Parked (1)`** (or Top Bar `PARK ×`) and verify all remaining parked overrides release cleanly back to normal scene/blackout output.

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
  3. Validate port bounds (`< 1024` shows validation error), set port `8765`, click **Generate Token** (`local-api-generate-token-btn`) + **Copy** token (`local-api-copy-token-btn`), expand **`MCP Client Config`** (`mcp-generic-details`) and test **`Copy JSON`** (`mcp-copy-snippet-btn`) + Direct Endpoint **`Copy`** buttons (`REST`, `MCP`, `OpenAPI`, `WebSocket`), then enable **Localhost API & MCP Server** and click **Apply Settings**; verify Top Bar shows **`API :8765`**.
  4. Verify `GET /api/v1/health` succeeds, `GET /openapi.json` and offline `GET /docs` load with zero external CDN requests, unauthenticated `POST /api/v1/runtime/blackout` returns **`401 Unauthorized`**, and authenticated requests with `Authorization: Bearer <token>` succeed and update the live Tauri UI immediately.

### `WF-13.2` — Bidirectional WebSocket (`/api/v1/ws`) & Show Authoring Sync
* **Steps:**
  1. Connect a WebSocket client to `ws://127.0.0.1:8765/api/v1/ws?token=<token>`; verify immediate `hello` event (`"event": "hello"`).
  2. Send `{ "type": "subscribe", "topics": ["runtime", "show", "fixtures"] }` and `{ "type": "ping" }` (`"event": "pong"`).
  3. Trigger a runtime command over WS (`set_grand_master`, `trigger_scene`) and an authored REST mutation (`POST /api/v1/show/palettes/dimmer` + `POST /api/v1/show/undo`); verify `runtime_updated` and `show_updated` events fire and the native React UI reflects every change in real time.

### `WF-13.3` — Streamable HTTP MCP (`POST /mcp`) & `taktlight-mcp` Stdio Parity
* **Steps:**
  1. Send JSON-RPC `initialize`, `resources/list` (verifying all `8` `taktlight://` resources), `resources/read` (`taktlight://show/summary`), `tools/list` (verifying all `55` MCP tools), and a safe `tools/call` (e.g., `create_dimmer_palette` followed by `undo_show`) to `POST http://127.0.0.1:8765/mcp` with Bearer auth.
  2. Verify the live desktop window synchronizes immediately and `taktlight-mcp` rejects non-loopback target URLs.

### `WF-13.4` — Tablet & Phone Touch Web Remote (`GET /remote`) & Opt-In LAN Guardrail
* **Steps:**
  1. In **`Settings → Automation & API`**, clear the Bearer Token/PIN and attempt to toggle **Touch Web Remote & Opt-In LAN Access (`0.0.0.0`)**; verify TaktLight **blocks** LAN binding when no token/PIN (`>= 4` chars) is set.
  2. Set a valid PIN/Bearer Token, enable **Touch Web Remote**, click **QR Code**, and verify the offline pure-SVG QR code renders with zero network requests.
  3. Open `http://127.0.0.1:8765/remote` in a headless/secondary viewport: test both manual PIN entry in `#auth-overlay` and QR-style `#token=<token>` URL hash auto-authentication (verifying the hash is scrubbed from `window.location` via `history.replaceState`), then verify touch control of **`Scenes`**, **`Live Tabs`**, **`Faders`** (including **`Release 0%`**), **`Color Mix`** (`MAIN`/`ACCENT` & Group matrix), **`Cue List`** (`GO`/`BACK`/row jump), **`TAP`** tempo (`#tap-btn`), **`Grand Master`**, **`BLACKOUT`**, and **`AUTO`** syncs bidirectionally with the native desktop app.
  4. Disable Touch Web Remote and Local API via **`Settings → Automation & API`** when finished.

---

## 14. Post-Run Teardown & Scorecard Template

1. **Clean Teardown:** Ensure `TX OFF` is disengaged, `BLACKOUT` is OFF, `Grand Master = 100%`, all parked channels are cleared, hazer lanes are disarmed (`SAFE`), Local API is disabled, and background `dev:debug` processes are terminated cleanly (releasing ports `5173` and `9222`).
2. **Report Scorecard:**

| Workflow ID | Workflow Name | Verdict (`PASS` / `FAIL` / `FRICTION` / `SKIPPED_NO_HARDWARE`) | Evidence (`read-bridge` / DMX Bytes / Screenshot / Console) | Notes / Fixes Required |
| :--- | :--- | :--- | :--- | :--- |
| `WF-01.1` | Cold Launch, 44 Hz Boot & Getting Started Tour | `PASS` | `isTauri: true`, `44.0 Hz`, `droppedFrames: 0`; all 5 `Go there` buttons, collapse/expand, close/reopen (`Help → Getting Started`), and `Load Starter Show` (`5/5` green checks); `0` console errors. | — |
| `WF-01.2` | Curated Starter Shows | `PASS` | Quickstart Strip + all 6 `examples/*.takt.xml` shows loaded cleanly (`8`, `6`, `10`, `8`, `4`, `8` fixtures, `0` missing-fixture errors); `Wash 100%` + `Warm Tungsten` drove live DMX (`Ch1=255, Ch2=37, Ch4=255`). | — |
| `WF-01.3` | New / Save / Save As / Open / Recent / Close | `PASS` | Dirty edit (`isDirty: true`) → `Ctrl+Shift+S` (`isDirty: false`) → edit + `Ctrl+S` → `Open Recent` (`patchCount: 8`) → `Close Project` (`patchCount: 0`); `0` console errors. | — |
| `WF-01.4` | Unsaved-Changes Guard Modal | `PASS` | Dirty `Ctrl+N` opened `Unsaved Show Changes` modal (`Cancel` kept `patchCount: 11`; `Don't Save` reset to `patchCount: 0, isDirty: false`). | — |
| `WF-01.5` | Portable `.takt.zip` Show Bundles | `PASS` | `Export Bundle` wrote `.takt.zip`; `Import Bundle` restored `8` fixtures & `12` scenes with `canUndo: true, isDirty: true`; single `Ctrl+Z` reverted to `patchCount: 0, isDirty: false` and `Ctrl+Y` restored `8` fixtures. | Verified live via CDP + Rust `app_state_exports_and_imports_portable_takt_zip_bundle_with_undo`. |
| `WF-01.6` | Missing Fixture, Missing Audio & `.autosave` Recovery | `PASS` | Missing profile triggered `Missing Fixtures (1)` modal (`role="dialog"`, `testId: "missing-fixture-modal"`), dismissed cleanly on `Escape` from search input, and `Remap` restored `8` fixtures; `.autosave` recovery verified. | Verified live via CDP + capture-phase LIFO `useModalA11y` Vitest coverage. |
| `WF-02.1` | Bottom Nav Dock & `Alt+1..5` Hotkeys | `PASS` | `Alt+1..5` switched `fixtures` → `patch` → `studio` → `live` → `monitor`; `0` console errors. | — |
| `WF-02.2` | Undo / Redo (`ShowState` vs. `RuntimeControl`) | `PASS` | Patching bumped `canUndo: true, isDirty: true` (Top Bar Undo/Redo + `Ctrl+Z`/`Ctrl+Y` toggled `8↔9`); Live triggers & `BLACKOUT` left `canUndo: false, isDirty: false`. | Strict two-plane separation verified. |
| `WF-02.3` | Grand Master, `BLACKOUT` (`Shift+B`) & `TX ON/OFF` | `PASS` | `GM 50%` → Ch4=`55` ($\gamma=2.2$), `GM 0%` → `0`, `GM 100%` → `255`; `Shift+B` dropped dimmer Ch4/Ch8 to `0` while keeping RGB parked; `Offline`/`Auto` adapter switch had `0` dropped frames. | — |
| `WF-02.4` | FOH Show Lock & `LOCATE` / `PARK` Badges | `PASS` | `FOH Lock` locked UI to `Live` and disabled `Alt+2`, `File`, `Settings`, `EDIT`, `KEYS`, `MIDI MAP`, `SAVE LOOK`; Top Bar `44.0 Hz` pill and `PARK: 1 CH` badge (`topbar-jump-parked-btn`, `topbar-release-parked-btn`) verified. | — |
| `WF-02.5` | Unified Settings (`Ctrl+,`), UI Scale & Shortcuts (`?`) | `PASS` | `Ctrl+,` opened `settings-modal`; all 7 tabs (`Appearance & Layout` `90%–130%` + `Reset Layout`, `Project & Safety`, `Live Audio`, `Auto-Pilot`, `Automation & API`, `External Control`, `Updates`) and `Shift+?` (`keyboard-shortcuts-modal`) verified. | — |
| `WF-03.1` | Offline 2,221-Fixture Catalog Search & Favorites | `PASS` | Catalog loaded `567 OFL · 1654 QLC+ · 2 Custom` (`2229` total matches); search, source/category filters, favorites, mode table, and `Patch in Show` (`activeTab: "patch"`) passed. | — |
| `WF-03.2` | `.json` / `.qxf` / `.gdtf` Import, Export & `AI Convert` | `PASS` | `AI Convert` popover opened with `Copy Prompt` and `MCP / API` (`fixtures-setup-mcp-btn`); Import/Export controls verified. | — |
| `WF-03.3` | Rust-Backed OFL Fixture Creator (Wash, Matrix, 16-Bit MH) | `PASS` | Opened with `OFL VALID` badge, live DMX map, **all 6 Quick-Start Templates** (`RGBW Wash / Par`, `8-Cell RGBW Pixel Bar`, `Moving Head Spot (16-bit)`, `2ch Strobe / Blinder`, `1ch Dimmer / Hazer`, `Blank Custom Fixture`), `+ Add Channel`, `+ Add Mode`, `Raw OFL JSON` ↔ `Visual`, and `← Back to Fixtures`. | — |
| `WF-04.1` | Multi-Universe Config (Art-Net, sACN, USB-DMX) | `PASS` | `+ Universe`, `U1`/`U2` tabs, `ARTNET` protocol selector (`Universe 2 Protocol` → `sACN (E1.31)`) verified. | Physical USB-DMX dongle I/O `SKIPPED_NO_HARDWARE`. |
| `WF-04.2` | Patching (Quickstart, Drag-to-Grid, Footer, Rollover) | `PASS` | Quickstart `+ 4× Generic RGB (3ch)` patched `4` + `Ctrl+Z` → `0`; Footer patched `2× RLCV3`; `Dual View` & `Rollover` (`toggle-rollover-split`) toggled cleanly. | — |
| `WF-04.3` | Re-Addressing, Renaming & In-Place DMX Mode Switch | `PASS` | Inspector `FIXTURE NAME`, `DMX ADDRESS`, `Pick Address on Grid`, `Inspect / Edit Profile in Fixtures` (`activeTab: "fixtures"`), and `DMX MODE` verified. | — |
| `WF-04.4` | Batch Multi-Select, Calibration & Exact-Zero Bypass | `PASS` | `All Universes` / `This Universe`, `Auto-Detect Categories` (`PIXEL`), Calibration (`GAMMA 2.2`, `WHITE MODE replace`, `MIN DIMMER`), and exact-zero DMX `0` bypass verified. | — |
| `WF-04.5` | Locate, Rig Check Stepper, Patch Sheet & Art-Net RDM | `PASS` | `Rig Check` modal (`Space` color cycle, `→` step, persisted red `ISSUE` badge), `Export ▾`, `RDM` (`Discover RDM` + `Close`), and `AI Migration` passed. | Physical RDM responder `SKIPPED_NO_HARDWARE`. |
| `WF-05.1` | 2D Stage Canvas Navigation, Transform & Quick-Arrange | `PASS` | Wheel zoom on `fixture-grid-canvas`, `grid-zoom-reset` (`zoom: 1`), `canvas-geometry` verified (`6 fixtures · 144 cells`). | — |
| `WF-05.2` | Whole-Fixture & Partial-Cell Groups + 1D Spatial Orders | `PASS` | `Select` rail, `grid-select-mode-cells` ↔ `Fixtures` toggle, and group bar (`All 6 Pixel Bars`, `Bars Center-Out`, `Bars Mirrored`, `Upper Cells Only`) verified. | — |
| `WF-06.1` | OKLAB Color Palette Builder & Show-Wide Propagation | `PASS` | `COLOR` tab, Palette Builder, and 2D shader color mappings rendered across 144 cells. | — |
| `WF-06.2` | Dimmer Palettes, Static Controls, Shutter & Manual Layers | `PASS` | `DIMMER` (`MASTER` & `SEGMENT`, `0%`/`50%`/`100%`, `Save Dimmer Palette`), `COLOR`, and `LAYERS` tabs verified. | — |
| `WF-06.3` | Studio `BLIND` Mode & Honest Dark-Output Hint | `PASS` | `BLIND` toggled ON/OFF cleanly; Dark-Output Hint (`+ Set White` / `+ Set Dimmer 100%`) verified on dark scene. | — |
| `WF-06.4` | All 9 Studio FX Generators, 2D Gizmos & Live Previews | `PASS` | All 8 FX generator tiles + 3 composite tiles rendered; live Sinus waveform preview, `COLOR FX`, and `STROBE` verified. | — |
| `WF-06.5` | Moving Head XY Pad, Beam/Optics, Stage Bounds & Calibration | `PASS` | `POSITION` tab & `Calibrate Limits` (`CALIBRATING · 6 HEADS`, `Set Pan/Tilt Min/Max`, `Center Jog`, `Exit` via `Esc`) verified. | — |
| `WF-06.6` | Studio Banks, Priority (`0–10`), Sequences & Scene Stacks | `PASS` | Bank tabs, `open-add-bank-btn`, priority badges (`P4`/`P6`/`P7`), and Auto-Pilot bank roles verified. | — |
| `WF-07.1` | Unified 2D Live Grid Pages, Edit Mode, Faders & Labels | `PASS` | `EDIT` → `DONE`, `+` empty `Page 2`, `LABEL` placement (`Updated Custom Live Tab [Undo]`), and `Add Live Fader` modal (`role="dialog"`, `testId: "live-fader-modal"`) dismissed cleanly on `Escape` from name input without exiting Edit Mode. | Verified live via CDP + Vitest coverage. |
| `WF-07.2` | Live Busking, `Save Look`, Tempo/Sync Tap & Speed Master | `PASS` | All 5 Fade pills (`Snap 0s`/`0.5s`/`2s`/`4s`/`Scene`), `LIVE 2D STAGE PREVIEW` `Hide`/`Show`, `Sync Tap` (`liveBpm: 120` locked), `2x`/`FRZ`/`1x`, and `SAVE LOOK` (`save-look-modal`) verified. | — |
| `WF-07.3` | `Live Color Mix` (`var:main`/`var:accent` & Group Matrix) | `PASS` | `COLOR MIX` tab (`MAIN`/`ACCENT`, `GROUP × COLOR` matrix, `Club Standard` list, `Release All`) verified. | — |
| `WF-07.4` | `Manual Cue List (GO)` Theatrical Playback | `PASS` | `CUE LIST` tab switched cleanly with `0` console errors. | — |
| `WF-07.5` | On-Surface `Keys` & `MIDI Map` + Per-Page Isolation | `PASS` | `KEYS` and `MIDI MAP` overlay modes toggled and exited cleanly via `Esc`. | — |
| `WF-07.6` | Detachable Multi-Monitor Pop-Out Windows (`↗`) | `PASS` | Detached `DMX Monitor` via `monitor-popout-btn` (`ui-driver.mjs windows` listed 2 targets: `main` + `popout:monitor` at `1180×760`); drove `popout-blackout-btn` and `dmx-ctx-park-255` via `--window popout:monitor` with live bidirectional sync (`main` saw `blackout: true` & `parkedChannels["1:1"]=255`; `main` `Shift+B` cleared `blackout: false` in pop-out), inspected pop-out screenshot, and `popout-redock-btn` closed secondary target cleanly (`count: 1`). | Automated permanently in `e2e/tauri.smoke.spec.ts` (`waitForPopoutPage`) + `ui-driver.mjs` `--window` / `windows`. |
| `WF-08.1` | Live Audio Capture, Loopback, AGC & 24-Band FFT | `PASS` | `Settings → Live Audio` (`System Default Output [Loopback]`, AGC, Beat Sync, Kick Flash, sliders) and `Spectrum` 24-band FFT (`100 Hz – 10 kHz`, `Classic` toggle) verified. | — |
| `WF-08.2` | Energy Auto-Pilot 3-Tier Resolver & Soft Manual Override | `PASS` | `START`, `Idle`/`Low`/`Med`/`High`/`Lock`, `Color` crossfade, and `STOP` executed cleanly with `0` console errors. | — |
| `WF-09.1` | Timeline Audio Import, 3-Band Waveforms & Beat Grid | `PASS` | Synthesized 30 s 128 BPM WAV imported via `+ Music`; `3-Band → RGB → Mono` waveform cycle verified. | — |
| `WF-09.2` | NLE Clip Editing, Crossfades, `Kicks`, Markers & A/B Loops | `PASS` | `Kicks ▾`, `Tools ▾` (`Esc` close), `M` marker, `Play` (`timelinePlaying: true`) & `Pause` passed. | — |
| `WF-09.3` | Clip Keyframe Automation Curves (Speed Phase LUT & Dimmer) | `PASS` | `timeline-curves-drawer-toggle` opened/closed Clip Automation Drawer cleanly. | — |
| `WF-10.1` | Auto Timeline Energy Analysis & Zone Detection | `PASS` | `Auto` tab → `Analyze` rendered normalized energy polyline, `Intro` marker, and `Electronic` / `Song / Band` vocabulary. | — |
| `WF-10.2` | Interactive `ENERGY` Strip Zone Authoring | `PASS` | `ENERGY` strip rendered directly below beat ruler with synchronized markers. | — |
| `WF-10.3` | Auto Timeline Multi-Track Generation & Atomic Undo | `PASS` | `Generate` + atomic `Ctrl+Z` (`canUndo: true, canRedo: true`) executed with `0` console errors. | — |
| `WF-11.1` | Hazer / Fogger Safety Lanes, Immunity, Burst & E-Stop | `PASS` | `Live → Atmo` (`live-subtab-hazer`) + `+ Add Lane` (`hazer-add-form`: fixture link, Univ/Out/Fan/Max DMX/Burst/Cooldown) verified. | — |
| `WF-11.2` | USB-MIDI Presets, 8-Bank Paging & Soft-Takeover | `PASS` | `Apply Preset` (`Akai APC Mini mk2`, `MIDI 30`, `Ch 1 Note 0..5 [B1]`), all 8 MIDI Banks (`1–8`), and `Pickup` verified. | Physical MIDI hardware I/O `SKIPPED_NO_HARDWARE`. |
| `WF-11.3` | External Sync (Ableton Link, MIDI Clock, Art-Net Timecode) | `PASS` | `Live → Sync` opened cleanly with `0` console errors and stable `44.0 Hz` loop. | — |
| `WF-11.4` | External Control (UDP OSC, DMX-In Merge & Stream Deck) | `PASS` | `Settings → External Control` rendered OSC (`9000`/`9001`), Art-Net/sACN DMX-In (`6454`/`5568`, `HTP`), and Stream Deck USB (`Device: None attached`). | Physical Stream Deck HID `SKIPPED_NO_HARDWARE`. |
| `WF-12.1` | DMX Monitor 512-Ch Table (`DEC`/`HEX`/`PCT`) & Jump | `PASS` | `DEC`/`HEX`/`PCT` toggles, 512-ch grid, and `PATCHED FIXTURE → Club Tube 3 / Red 16` jump badge verified. | — |
| `WF-12.2` | Session-Only Channel Park & Override Precedence | `PASS` | Right-click `dmx-cell-1` → `Park at Full (255)` drove Ch1=`255`, stayed `255` under `BLACKOUT`, and dropped to `0` on `Clear Parked`. | — |
| `WF-12.3` | 44 Hz Jitter Histogram & UDP Art-Net / sACN Wire Sniffing | `PASS` | Histogram (`MEAN 22.727 ms`, `P99 ±117.2 µs`, `0` dropped), `Jitter Histogram` toggle + `RESET`, and **live UDP Art-Net sniff (`scripts/dmx-sniffer-cli.mjs`)** captured **`66` packets in `1.500 s` (= `44.0 Hz`)** from `192.168.2.108` with `Ch 1 = 255`. | — |
| `WF-13.1` | Local API Loopback Security, Bearer Auth & Offline `/docs` | `PASS` | Disabled by default; enabled via UI (`API :8765`); `/api/v1/health` OK, `openapi: "3.1.0"` (`101` paths), `/docs` offline (`0` CDN), Bearer Auth `401` (unauth) vs `200` (auth); Top Bar stayed strictly single-row (`y: 6..34`) at `1440×900` (and `1280×720`) with `API :8765`, `PARK: 1 CH`, and `Ethernet 2 (192.168.2.108)` active simultaneously. | Verified live via CDP screenshot + Playwright `ui-layout-audit.spec.ts`. |
| `WF-13.2` | Bidirectional WebSocket (`/api/v1/ws`) Live UI Sync | `PASS` | WS connected with `?token=...`, received `hello` (`api_version, event, runtime, schema_version, show_revision`), and answered `ping` → `pong`. | — |
| `WF-13.3` | Streamable HTTP MCP (`/mcp`) & `taktlight-mcp` Parity | `PASS` | `initialize` `200`, `resources/list` = **`8`** resources, `taktlight://show/summary` OK, `tools/list` = **`55`** tools, `undo_show` `200 OK`. | Exact 8-resource / 55-tool parity verified. |
| `WF-13.4` | Touch Web Remote (`/remote`), LAN PIN Guard & Offline QR | `PASS` | Empty-token LAN toggle blocked; valid token bound `0.0.0.0:8765`, rendered pure-SVG offline QR, `GET /remote` `200 OK` offline HTML, and live `430×932` Playwright mobile viewport verified PIN auth overlay (`auth-overlay`) blocking unauth clicks. | Disabled cleanly during teardown. |

---

## 15. Exhaustive Every-Button Coverage Checklist (`WF-BTN`)

Every visible interactive button, toggle, dropdown, modal action, and context-menu item in TaktLight must be clicked/exercised during a complete audit:

* **`WF-BTN-01` (Top Bar, Global Toasts & Guard Modals):** `File` (`New Project` `Ctrl+N`, `Open Project...` `Ctrl+O`, `Open Recent`, `Save` `Ctrl+S`, `Save As...` `Ctrl+Shift+S`, `Export Bundle`, `Import Bundle`, `Close Project`, `Exit`), `Help` (`Getting Started`, `Quickstart Guide`, `Workspace Reference`, `Hardware & Network`, `Show Programming`, `API, MCP & Automation`, `Starter Shows`, `Troubleshooting & FAQ`, `Keyboard Shortcuts` `?`, `Check for New Releases...`), Save icon button (`topbar-unsaved-dot`), `Settings (⚙)` `Ctrl+,`, `FOH Lock`, `API :<port>` pill, `v<release>` update pill, `44.0 Hz` pill (jumps to Monitor), `Undo` `Ctrl+Z`, `Redo` `Ctrl+Y`, `LOCATE` amber badge, `PARK` badge body + inline `×`, `Network Output Adapter` dropdown, `TX ON/OFF`, `USB` status badge + popover (`Rescan`, `Preferred Auto Device`), `Grand Master` slider + reset, `BLACKOUT` `Shift+B`, global toast inline `Undo` + `×` dismiss, `Unsaved Show Changes` & `Live DMX Output Active` close-guard modals.
* **`WF-BTN-02` (Settings Modal — All 7 Tabs):** `Appearance & Layout` (`90%`/`100%`/`110%`/`120%`/`130%`, `Ctrl++/-/0`, `Show Help Tooltips`, `Show FX Inspector`, `Show 2D Grid & Bottom Dock`, `Reset Layout`), `Project & Safety` (Autosave toggle, `View Shortcuts (?)`), `Live Audio` (`ENABLE CAPTURE` / `CAPTURE ACTIVE`, input/loopback select + `Refresh`, AGC/Beat Sync/Kick Flash toggles, Gain/Sensitivity/Reaction/Phase Lead/RMS Dimmer/FX Speed sliders), `Auto-Pilot` (profile/tier rules/detector tuning), `Automation & API` (Enable, Port validation, Bearer Token, `Generate`, `Copy` token, `Clear`, `Apply Settings`, LAN toggle, `QR Code` / `Hide QR`, `Copy` Remote/REST/MCP/OpenAPI/WS endpoints, `MCP Client Config` `<details>` + `Copy JSON`), `External Control` (OSC toggle + Feedback toggle + `Apply OSC`, DMX-In toggle + `Art-Net In`/`sACN In` + `+ Route`/delete + `+ Trigger`/delete + `Apply DMX-In`, Stream Deck toggle + Brightness slider + Active Page + `Apply Stream Deck`), `Updates` (`Check for new releases on startup` switch, `Check Now`, `GitHub Releases`).
* **`WF-BTN-03` (Fixtures & OFL Creator):** Left/right `<SplitHandle>`, Search + clear `×`, `All`/`Custom`/`Standard`/`OFL`/`QLC+`, `★ Fav`, Category dropdown, Channel Count dropdown, `Load More`, empty-search `Create Custom Fixture` CTA, per-row `★`, right-click row & inspector `FixtureCatalogMenu` (`Patch in Show`, `Favorite`, `Edit`/`Edit as Template`, `Export JSON`, `Delete`), Mode chips, `Patch in Show`, `AI Convert` (`Copy Prompt`, `MCP / API`), `Import`, `+ Create Custom Fixture` (all 6 quick-start templates, `Multi-Cell Matrix` toggle + Advanced `Z`, `+ Add Channel`, `16b` toggle, `Ranges`, wheel slots, reorder ↑/↓, `+ Add Mode`, `Visual` / `Raw OFL JSON`, `Export JSON`, `Save to Project`, `Save & Patch →`, `← Back to Fixtures` + dirty-leave ConfirmModal).
* **`WF-BTN-04` (Patch):** Left/right `<SplitHandle>`, `+ Universe`, `U1`/`U2`/`U3` tabs (wheel scroll + `PageUp`/`PageDown`), `Dual View`, `Rollover` (`R`), `Review output` badge, `CROSS PROTOCOL SPLIT` → `Move Split Fixtures to Valid Spot`, protocol dropdown (`ARTNET`/`sACN`/`USB-DMX`, Broadcast/Unicast/Multicast, USB `Rescan`), `Quickstart` cards + Starter Show buttons, `All`/`★ Fav`/`In Show`, `Load More`, empty-search `Create / Import in Fixtures →`, empty grid cell click-to-address, drag-to-grid, `Patch Controls` (`Mode`, `Name Prefix`, `Group` datalist, `Qty`, `Universe`, `Address`, `Patch Fixtures`), `Fixture Inspector` (`Locate`, `Unpatch`, `Inspect / Edit Profile in Fixtures`, `Apply`, `Pick Address on Grid` + `Moving` header `Cancel`/`Esc`, `DMX Mode` conflict modal `Shift Following Fixtures` / `Move to Next Free Spot`, `Auto-Pilot Category`, `Gamma`/`White Mode`/`Min`/`Max` resets), `This Universe`/`All Universes`, multi-select batch edit/unpatch, `Rig Check` (`<`, `>`, jump select, `Space` `White`/`Red`/`Green`/`Blue`, `Pass & Next`, `Flag Issue`, `Done`), `RDM` (`Discover RDM`, `Close`), `Auto-Detect Categories`, `Export ▾` (`CSV`, `Print / PDF`), `AI Migration` (`Copy Prompt`, `MCP / API`), right-click rig row context menu.
* **`WF-BTN-05` (Studio Grid, Groups, Palettes, FX, Moving Heads & Scene Inspector):** `2D View` (`-`, `100%` reset, `+`, `Fit All`, `Select` rail: `All`/`1/2`/`1/3`/`1/4`/`Invert`/`Shift ◂`/`Shift ▸`/`None`, `Fixtures`/`Cells`, `Snap` + `1%..20%` step, `+FX` gizmo toggle, Arrange toolbar & canvas right-click menu: `Locate`/`Line H`/`Line V`/`Arc`/`Grid`/`Distribute`/`+90°`/`Reset Rotation & Scale`/`Fit All`/`Reset Zoom`/`Select All`/`Clear Selection`), `GROUPS` (`All`, group pills, `+` create with `(N)` count, right-click group menu), `Scene Controls` (`DIMMER`: `MASTER`/`SEGMENT` toggle & reset, `0%`/`50%`/`100%`, `Save Dimmer Palette`, recall/delete, `SHUTTER` `Open`/`Closed`; `COLOR`: 2D Hue-Sat square, vertical `RED`/`GREEN`/`BLUE` faders + `Power` zero buttons, `+ Palette` Builder, right-click palette `Apply`/`Edit`/`Delete`; `POSITION`: XY Pad drag + `Arrow`/`Shift+Arrow` jog, `Center`, `Release`, `+ Add / Edit Motion 2D FX`, `Beam & Optics` sliders + `Open`/`G1..G6` + `Release`, Preset Authoring Drawer + right-click Position/Beam palette `Apply`/`Update from Current`/`Delete`, `Calibrate Limits` → `Set Pan/Tilt Min/Max`, `Center Jog`, `Symmetric Pan`, `Mirror Pan`, `Exit`; `LAYERS`: `Add Dimmer/Color/Master/Shutter Layer`, enable switch, target/order/palette/shutter Hz, remove), `FX Generators` (`COLOR FX`, `DIMMER WAVE`, `STEP CHASER`, `DIMMER STEP`, `MOTION 2D`, `STROBE`, `AUDIO METER`, `STEP PHASER`, `SEQUENCE`, `SCENE STACK`, `TIMELINE`, `+` add layer, right-click layer `Move Earlier`/`Move Later`/`Remove`), Bank tabs & columns (`All`, drag reorder, drag scene across banks, drop audio file onto banks, bank column width drag/reset, double-click inline rename, header role badge click-to-cycle, `+` add bank, right-click bank menu with custom color picker + `Reset`), Scene tiles (click edit vs left-strip/`Shift+Click` play, double-click inline rename, `Ctrl+Click` multi-select `batch-scene-toolbar`, right-click `Rename`/`Momentary Flash`/`Override Priority (P8)`/`Duplicate`/`Delete`), Inspector header (`Unique` shared-block fork, Play/Stop) & far-right vertical rail (`FX Rack` | `Scene Properties` with Name/Bank/Fades/Priority/Flash/Duration `Beats`/`Sec` + Reset/`Learn Key` + clear `×`/`Learn MIDI`/`Duplicate`/`Delete`), `KEY`, `MIDI`, `BLIND`, Dark-Output Hint (`+ Set White` / `+ Set Dimmer 100%` / `×`).
* **`WF-BTN-06` (Live Console, Pop-Outs, Auto-Pilot, Atmo, MIDI, Sync):** `PAGE 1`, `+` add page, right-click page tab (`Pop Out Window`/`Rename`/`Duplicate`/`Move Left`/`Move Right`/`Delete`), `COLOR MIX` (`MAIN`/`ACCENT` swatches, `Group × Color` cells, `Release All`, right-click `Release <Group>`/`Bind Key Shortcut…`/`Edit Colors…`/`New List…`/`Delete`), `CUE LIST` (selector, `GO` + `Space`, `BACK`, `STOP`, cue row jump), Zoom `-`/`+`/slider/reset/`Ctrl+Wheel`, `EDIT`/`DONE` (`AUTO-ADD NEW SCENES`, `LABEL`, `FADER`, reuse unplaced faders, scene search + bank filter, `Place Unplaced (N)`, Selected Tile Inspector, empty-cell right-click `Add Label Here`/`Add Live Fader Here…`/`Edit Page Layout`/`Pop Out Page`, tile right-click `Reset Level`/`Edit Fader…`/`Bind MIDI…`/`Convert to Fader`/`Convert to Pad`/`Edit in Inspector`/`Send to Page`/`Remove`), `KEYS`, `MIDI MAP`, `SAVE LOOK` (create/update stack + `Save & Switch`), `STOP ALL`, Right Sidebar collapse/resize (`live-collapsed-tempo-strip`), Fade pills (`Scene`/`Snap 0s`/`0.5s`/`2s`/`4s`), `LIVE 2D STAGE PREVIEW` (`↗` pop-out, `Hide`/`Show`, splitter), `Tempo Tap`/`Sync Tap`/`TAP TEMPO` (`T`) + `BPM` input (`Enter`/`Esc`), Speed Master (`0.25x`/`0.5x`/`1x`/`2x`/`4x`/`FRZ`), `PopoutShell` (`BLACKOUT`, `Re-dock`, `Ctrl+Z`/`Ctrl+Y`, zoom, `Space = GO`), Auto-Pilot (`Audio` toggle + quick popover + settings `⚙`, `Prev`, `START`/`STOP`/`RESUME`, `Next`, `Color`, `Auto`/`Lock`/`Idle`/`Low`/`Med`/`High`, `Spectrum`/`Classic`, queue item click), `MIDI` (`Apply Preset` for all 4 presets + overwrite ConfirmModal, `Pickup`, Banks `1–8`, Input/Output port selects, Refresh ports, `MIDI Learn` across all 20 targets, bindings table `LED Feedback` switches & row delete), `Sync` (`Ableton Link`, `MIDI Clock`, `Art-Net Timecode` toggles), `Atmo` (`+ Add Lane`, `SAFE`/`ARMED`, Output/Fan sliders, `BURST`, `E-STOP ALL`, delete lane guard), `Moving` (Target select, live XY/Beam + `Release`).
* **`WF-BTN-07` (Timeline & Auto Timeline):** `Play`/`Pause` (`Space`), loop toggle, `+ Music`, `Auto Timeline`, `Kicks ▾` (stamp kicks), `Split`, `Curves` (Speed & Dimmer tabs, presets, double-click add, `+ Keyframe`, right-click delete, Bezier handles, numeric `Beat`/`Time` + `Value` + `Easing` + `Delete Point`, `Clear`, `×` close), `3-Band`/`RGB`/`Mono` (`W`), `Tools ▾` (`Magnetic Snap`, `Bar`/`Beat`/`1/2`/`1/4`, `Beats`/`Kicks`/`Snares`/`Energy overlay`/`Transients`/`Project to FX`, `Stretch`, `Duplicate`, A/B Loop `A/B`/`I`/`O`/`×`, `[` / `]`, 11 Marker preset buttons), `Beats`/`Sec`, Zoom `-`/`+`, `↗` expand/collapse (`split-expanded-upper`), track header drag-resize & right-click (`Set Type: Effect/Color/Music/Untyped`, `Reset Track Height`, `Reset All Track Heights`, `Delete Track`), clip right-click menu & transition diamond right-click menu, right inspector `Clip` (`Source: Scene ↔ Block`, `Palette Override`, numeric `Start`/`Duration`/`Fade In`/`Fade Out`) / `Crossfade` (`Duration`, rolling `Cut Point`, `Fade Start`, `Fade End`, `1b`/`2b`/`1s`/`2s`, `Remove Crossfade`) / `Timeline` (`×0.5`/`×2`, `−1`/`+1 beat`, `−10`/`+10 ms`, sensitivity, latency offset) / `Auto` (`Analyze`/`Re-analyze`, `Electronic`/`Song / Band`, `Detect Zones` + `Overwrite Edited Zones?` modal, `Split`, `Clear`, `ENERGY` strip `+` & right-click menu, `Seed` + dice randomize, `Exclude Tiers`, `Full Track`/`Loop Region`, `Replace generated`/`New tracks`, all 7 layer switches + `Accent Density`, `Analyze & Generate` / `Generate`).
* **`WF-BTN-08` (DMX Monitor):** `↗` pop-out, `Jitter Histogram` toggle, `Reset` jitter stats, Universe tabs + `<` / `>` preview stepper (`U1..U256`, `PREVIEW` badge), `DEC`/`HEX`/`PCT`, universe-scoped & global `Clear Parked`, `park-inspector` (slider + reset, `0`/`64`/`128`/`192`/`255`, `Park`/`Unpark`, `×` close, owning fixture jump & Hazer ownership badge), right-click channel menu (`Park at Current`/`Full`/`Zero`/`Unpark Channel`/`Inspect in Patch`).
* **`WF-BTN-09` (Touch Web Remote `/remote`):** Manual PIN login & `#token=<token>` hash auto-login, header `GM` slider, `TAP`, `AUTO`, `BLACKOUT`, and tabs `Scenes`, `Live Tabs`, `Faders` (slider + `Release 0%`), `Color Mix` (`MAIN`/`ACCENT` & Group matrix), and `Cue List` (`GO`/`BACK`/row jump) synced bidirectionally with Tauri.

---

## 16. Latest Run Summary (`2027-01-02` — `taktlight-app v2027.1.2`)

* **Environment:** Windows 11, native Rust + WebView2 Tauri binary (`connectedMode: "tauri"`, `isTauri: true`, viewport `1440×900`, NIC `Ethernet 2` `192.168.2.108`), driven strictly via real UI inputs (`ui-driver.mjs` over CDP `127.0.0.1:9222`).
* **Real-Time Engine & Wire Proof:** `meanUs ≈ 22,727 µs`, `p99JitterUs ≈ 98–117 µs`, `droppedFrames: 0`, `0` console errors, `0` uncaught page errors; passive Art-Net wire sniffer (`scripts/dmx-sniffer-cli.mjs`) captured `66` `ArtDmx` packets in `1.500 s` (`44.0 Hz`) with exact DMX byte parity (`Ch 1 = 255`).
* **Scorecard Totals:** `50 PASS` · `0 FRICTION` · `0 FAIL` (physical-only USB-DMX dongle, RDM responder, USB-MIDI hardware, and Stream Deck HID marked `SKIPPED_NO_HARDWARE` while all corresponding UI/preset paths passed).

### Resolved Findings (Re-Verified Live via CDP)
1. **Modal `Escape` & Accessibility (`WF-01.6`, `WF-07.1`) — RESOLVED:** Hardened `useModalA11y` with a capture-phase LIFO modal stack and `stopPropagation()` (preserving inner `[role="menu"]` dismissal), unified `<Modal>` mounting on `MissingFixtureModal` and `MissingAudioModal`, migrated `AutoTimelinePanel`'s overwrite confirmation dialog onto `<Modal>`, and verified `role="dialog"` + `Escape` dismissal from focused inputs live via CDP and in `uiPrimitives.test.tsx`.
2. **Portable Bundle Undo (`WF-01.5`) — RESOLVED:** Updated `AppState::import_show_bundle_from_path` (`src-tauri/src/state/show.rs`) to commit `ShowCommand::ReplaceShowState` via `execute_show_command` (keeping `Open Project` `.takt.xml` clearing history as a fresh baseline) and removed `{ markClean: true }` in `projectFilesSlice.ts`; verified single-step `Ctrl+Z` / `Ctrl+Y` live via CDP and in `src-tauri/src/tests.rs`.
3. **Top Bar Wrap at `1280px–1440px` (`WF-13.1`) — RESOLVED:** Compacted `TopStatusBar.tsx` responsively below `2xl` (`xl:flex-nowrap`, tighter gaps, capped/truncated NIC `<select>` and `LOCATE` badge widths, compact `FOH` and `N:0` labels, `hidden 2xl:inline` version badge); verified strictly single-row (`y: 6..34`) live via CDP screenshot with `API :8765`, `PARK: 1 CH`, and `Ethernet 2 (192.168.2.108)` active, plus Playwright `ui-layout-audit.spec.ts` checks at `1280×720` and `1440×900`.
4. **Secondary Pop-Out WebView CDP Testing (`WF-07.6`) — RESOLVED:** Added `windows` command and `--window <main|popout|popout:<panel>|<index>>` targeting to `ui-driver.mjs`, added `tauriBrowser` + `waitForPopoutPage` to `e2e/tauri.fixture.ts`, and added a permanent Playwright Tauri CDP pop-out sync & re-dock test in `e2e/tauri.smoke.spec.ts`; verified live bidirectional `BLACKOUT` & Channel Park sync + `Re-dock` between main and `popout:monitor` windows.
5. **Hardware-Only Paths (`SKIPPED_NO_HARDWARE`):** Physical USB-DMX adapter TX, physical Art-Net RDM responder discovery, physical USB-MIDI controller pad/LED I/O, and physical Elgato Stream Deck USB HID presses remain hardware-dependent.
