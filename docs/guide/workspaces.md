# Workspace Reference

TaktLight organizes show design and live operation into a fixed **Top Status Bar**, a centered **Bottom Navigation Dock** (`Fixtures`, `Patch`, `Studio`, `Live`, `Monitor`), and contextual panels (including the docked/expandable **Timeline** and **Auto Timeline** inside Studio). This reference documents every workspace view, primary control, and keyboard shortcut.

---

## Top Bar and Menus

The Top Status Bar remains visible across all workspaces and is reserved strictly for global file/view actions, output safety, and `44.0 Hz` engine telemetry.

* **File Menu:**
  * `New Project` (`Ctrl+N`), `Open Project...` (`Ctrl+O`), `Open Recent`, `Save` (`Ctrl+S`), `Save As...` (`Ctrl+Shift+S`), `Close Project`, and `Exit` (desktop).
  * `Export Bundle (.takt.zip)...` / `Import Bundle (.takt.zip)...` for self-contained portable show archives (XML + custom OFL fixtures + deduplicated audio + SHA-256 manifest).
* **Settings Modal (`⚙` / `Ctrl+,`):** Unified 6-tab settings dialog covering **Appearance & Layout** (persistent **UI Scale `90%–130%`**, `Ctrl++`/`Ctrl+-`/`Ctrl+0`, global **Show Help Tooltips** toggle, Studio panel visibility switches, and **Reset Layout**), **Project & Safety** (`Autosave` — `ON` by default, writing `.autosave` snapshots every 20 revisions or 60 seconds — plus Keyboard Shortcuts reference), **Live Audio**, **Auto-Pilot**, **Automation & API** (Local HTTP/WS/MCP server & copyable endpoint URLs), and **Updates** (read-only GitHub release check).
* **FOH Show Lock, `LOCATE` & `PARK` Badges:** One-click **FOH Lock** restricts operation to `Live` only (locking out Patch/Studio edits, destructive menus, Settings, and file loading during live gigs). When a fixture's Locate override is latched (`Shift+Click`), a prominent **`LOCATE`** warning badge appears in the Top Bar for instant one-click release; when DMX channels are parked, a clickable **`PARK: N CH`** badge jumps directly to **Monitor** with an inline **`×`** emergency unpark button.
* **Help Menu:** Direct links to the interactive **Getting Started** 5-step walkthrough (auto-opens on first launch with `0` fixtures, dismissible with *"Don't show again"*), Quickstart Guide, Workspace Reference, Hardware & Network Recipes, Show Programming Workflows, API & MCP Reference, Troubleshooting & FAQ, Starter Shows, **Keyboard Shortcuts (`?`)**, and **Check for New Releases...** (read-only GitHub release notifier, enabled by default and silent when offline; never downloads or executes installers automatically).
* **44 Hz Telemetry & Nodes Pill:** Shows live engine frame rate (`44.0 Hz`) and discovered online Art-Net `ArtPoll` nodes. Turns red if frame drops occur; clicking opens the **DMX Monitor**.
* **Undo / Redo:** Reverses or reapplies authored `ShowState` mutations (`Ctrl+Z` / `Ctrl+Y`). Live runtime changes (Grand Master, Blackout, scene triggers, tempo) never clutter Undo history or dirty `.takt.xml`.
* **Network Adapter, USB-DMX Badge & Output Toggle:** Select `Auto`, `Offline`, or a specific IPv4 NIC, inspect/select your preferred USB-DMX dongle when present (`USB ON` / `USB WAIT` / `USB ERR`), and enable/disable live Ethernet and USB-DMX transmission (`TX ON` / `TX OFF`).
* **Grand Master & BLACKOUT:** Global dimmer scaling (`0%–100%`) and instant all-zero blackout override (`Shift+B`, bypassed only by armed Hazer safety lanes and explicitly parked channels in DMX Monitor).

---

## Patch

Open **Patch** (`Alt+2`) from the bottom dock to work in a full-viewport **3-pane Patch Console** (resizable via `<SplitHandle>` dividers, resettable under **Settings → Reset Layout**) covering fixture patching, universe protocol configuration, DMX mode switching, calibration, and Art-Net RDM.

![Patch View — Full-Viewport 3-Pane Console with Unified Picker, 512-Channel Grid and Fixture Inspector](../assets/screenshots/patch-view.png)

* **Slim Header Bar & Modals:** Shows live fixture/universe counts alongside **`Rig Check`** (step through every fixture with `←`/`→`, jump to any fixture via dropdown, cycle White/Red/Green/Blue with `Space`, and surface persisted **`ISSUE`** badges in the Patched Rig table), **`RDM`** (opens the **Art-Net RDM Discovery & Remote Management** modal with auto-discovery on open, `ArtTodRequest` / `ArtTodData` / `ArtRdm` addressing, personality switching, Identify, and 1-click **`Patch`** on unpatched responders), **`Auto-Detect Categories`**, **`Export ▾`** (`CSV` & printable HTML/`PDF` DMX Patch Sheet), and a compact **`AI Migration`** popover with `Copy Prompt` and `MCP / API` link.
* **Left Pane (`Fixture Picker & Patch Dock`):** Search all **2,200+ bundled offline OFL & QLC+ profiles**, standard profiles, and custom profiles with **`All` | `★ Fav` | `In Show`** quick filters (plus a **`+ Create / Import in Fixtures`** jump link on zero matches). Drag any profile directly onto a 512-channel grid cell with live collision/rollover ghost previews, or use the bottom **Patch Controls** footer (`Mode`, `Name Prefix`, optional `Group`, `Qty`, `Universe`, `Address`) to patch natively without copying unmodified database profiles into `fixtures/user/`.
* **Center Pane (Attached Universe Tab Bar, 512-Channel Grid & Multi-Select Rig Table):**
  * **Attached Universe Bar & Protocol Config:** Add universes from the stationary **`+ Universe`** button on the far left, scroll across universe tabs (`U1`, `U2`, …) with generous scrollbar clearance and mouse-wheel scrolling, toggle **`Dual View`** when checking cross-universe rollover splits, and configure each universe independently as **Art-Net v4** (`Broadcast` / `Unicast`), **sACN E1.31** (`Multicast` / `Unicast`), or **USB-DMX** (**ENTTEC Pro / Mk2** or **Open DMX / FTDI**). **Rollover** (`R`) defaults to **OFF** so fixtures remain whole on a single universe.
  * **512-Channel Grid & Empty-State Quickstart:** Visual map of all 512 channels with drag-and-drop moves, click-to-move (with a zero-layout-shift move status pill centered in the Patch header bar), and ghost footprint previews. When `0` fixtures are patched, the center pane shows the **Quickstart** generic-rig buttons and **Starter Shows** picker.
  * **Patched Rig Table:** Below the grid, filter **`This Universe`** vs. **`All Universes`**, hold **Locate** (momentary by default; `Shift+Click` to latch with a Top Bar `LOCATE` badge), right-click any row to **Locate**, **Move Fixture**, **Inspect Profile in Fixtures**, run **Rig Check**, or **Unpatch** with 1-click Undo, or use **`Ctrl`/`Shift+Click`** multi-select for atomic batch `Auto-Pilot Category`, `Calibration`, or `Unpatch`.
* **Right Pane (Canonical `Fixture Inspector` & In-Place DMX Mode Switching):**
  * Edit **Fixture Name**, jump to **`Inspect / Edit Profile in Fixtures`**, move **Universe / Address** numerically or via **`Pick Address on Grid`**, and switch **DMX Mode** in place — widening cleanly when channels are free, or offering 1-click **`Shift Following Fixtures`** / **`Move to Next Free Spot`** atomic Undo resolution when adjacent fixtures overlap.
  * Configure **Auto-Pilot Category** (`Wash`, `Pixel Bar`, `Blinder`, `Strobe`), **Dimmer & White Calibration** (`Gamma`, `Min/Max Dimmer DMX`, `White Mode`, `White Gain`), and **Stage Bounds** (`Pan/Tilt` invert, swap, min/max limits with an interactive **2D Safe-Zone XY Pad** and draggable edge/corner handles, plus live **`Calibrate Limits`** `Jog & Capture Min/Max` mode with multi-fixture symmetric Pan mirroring when multiple moving heads are selected).

---

## Studio

The **Studio** workspace is TaktLight's main show-authoring environment combining the **2D Stage Grid**, **Palettes & Controls**, **Scene & FX Manager**, and docked **Timeline**.

![Studio Workspace — Scene Banks, FX Inspector, Palettes and 2D Stage Grid](../assets/screenshots/studio-workspace.png)

### 2D Stage Grid
* Pan (`Middle-drag`, `Alt-drag`, or `Space-drag`) and zoom (`15%–1200%`), negative coordinates, optional snap-to-grid (`1%`–`20%`), **Fit All** framing, outer rotation handles, footer `X`/`Y`/`R` + **Locate** bar, marquee multi-selection, empty-canvas click deselection, and a canvas right-click context menu for **Rotate +90°**, **Reset Rotation & Scale**, **Quick-Arrange** presets (`Line H`, `Line V`, `Arc / Circle`, `Grid`, `Distribute Evenly` in one atomic Undo step), **Select All**, and **Clear Selection**.
* Toggle **Select** to open the fixture list, saved Groups, and pattern rail, and switch between **Fixtures** mode (whole fixtures) and **Cells** mode (individual pixels on multi-segment bars/matrices) with quick pattern selectors (`All`, `1/2`, `1/3`, `1/4`, `Invert`, `Shift ◂/▸`, `None`).
* **Group Highlighting & 1D Order Badges:** Selecting a Group dims non-members (`opacity: 0.25`) with a `GROUP: name (M / N)` canvas badge; editing a 1D Order FX overlays `1..N` order badges on target fixtures.
* Live per-cell RGB/dimmer preview driven directly from the Rust engine's evaluated frame (including Color Wheels, software/hardware strobe gating, and parked channels).
* **Interactive 2D Shader Gizmos:** When editing a 2D Stage shader (`COLOR FX` or `DIMMER WAVE` in `2D Stage` mode — `Linear Sweep`, `Radial Wave`, `Pinwheel`, `Plasma`), drag, scale, rotate, or click **Fit** / **Auto** to align the shader bounding box directly on the stage canvas.

### Palettes & Controls
* Create named **Color Palettes** (multi-stop OKLAB gradients via the visual Color Palette Builder) and **Dimmer Palettes** (`0.0..1.0`) alongside quick **`0% / 50% / 100%`** dimmer presets.
* **Moving Heads (`POSITION` Tab):** Author static 16-bit **2D Pan/Tilt XY** positions (synced automatically with your active Studio selection, with a live **Stage Bounds safe-zone overlay**, draggable limit handles, and **`Calibrate Limits`** `Jog & Capture Min/Max` mode), save/recall **Position & Beam Palettes**, tune **Beam & Optics** (`Zoom`, `Focus`, `Iris`, `Frost`, `Prism`, `Prism Rot`, `Gobo Rot`, and `Gobo Wheel` slots), or click **`+ Add Motion 2D FX`** to jump directly into the main FX Inspector's procedural Motion 2D oscillator.
* **Hardware Shutter & Dimmer Palettes (`DIMMER` Tab):** Create, recall, or delete reusable **Dimmer Palettes** (`0.0..1.0`) directly inside the `DIMMER` tab alongside Master/Segment faders. Hardware **`SHUTTER`** (`Open` / `Closed`) appears automatically when patched fixtures expose a `ShutterStrobe` channel (procedural software and hardware strobing lives in **`FX → STROBE`**).
* **Manual Override Layers (`LAYERS` Tab):** Stack manual dimmer/color/shutter override layers in real time.
* Editing a palette automatically updates every FX block, scene, and timeline clip that references it.
* Manage **Fixture Groups** from the unified **`GROUPS`** bar (`+` creates from your active 2D fixture/cell selection; `Shift+Click` or right-click **`Select Members`** selects a group's fixtures on the 2D canvas, and right-clicking any group pill also offers **`Update Targets from Selection`**, **`Order Rule`** switching, and **`Delete Group`**) with 1D spatial ordering (`Linear`, `Reverse`, `Center Out`, `Mirror`, `Odd/Even`, `Blocks`).

### Scene & FX Manager
* Organize scenes into color-coded, **drag-resizable Bank columns** (`140px–360px`, double-click right edge to reset; right-click any Bank tab or column header to stop active scenes in that bank, toggle `Stackable`, rename, assign Auto-Pilot roles, recolor, or delete) with ember active backgrounds for running scenes (and a crisp frost ring when also selected for editing), thin left status-edge strip or `Shift+Click` Play/Stop toggling (while plain tile clicks safely select for editing only), per-scene `Fade In` / `Fade Out` sliders & `Priority`, interactive **`Learn Key`** / **`Learn MIDI`** trigger buttons inside the 2-tab **`FX | Scene`** inspector rail, **Scene Type icons**, Studio **`BLIND`** local preview toggle, honest inline Dark-Output Hint (`[+ Set White]` / `[+ Set Dimmer 100%]`), non-destructive **`Change FX ▾`** generator switching on any active FX layer (right-click any FX layer tab pill to reorder or remove layers), and **`TIMELINE`** FX Picker / Drag-Song-to-Studio timeline creation.
* **2D Selection → `GROUPS +` & Default Scene `Target`:** Clicking **`+`** in the `GROUPS` bar captures either selected Fixtures or selected Cells (showing the `(N)` selection badge). Newly created scenes automatically default their **`Target`** to your active 2D fixture/cell selection (or active Group, falling back to `All Fixtures` when nothing is selected); to retarget an existing scene, pick **`Apply Current Selection (N)`** inside the **`Target`** dropdown.
* Compose scenes from the unified main FX Rack — **`COLOR FX`** (`2D Stage | 1D Order`), **`DIMMER WAVE`** (`2D Stage | 1D Order`), **`STEP CHASER`** (with Trait-Space Chase Color & Background Color), **`DIMMER STEP`**, **`STROBE`**, **`AUDIO METER`**, **`STEP PHASER`**, and **`MOTION 2D`** (`Circle`, `Figure-8`, `Lissajous` moving-head Pan/Tilt FX) — with **live animated inspector previews** synced to active and Blind-preview scenes, compact **`FX`** badges on modulated channel strips, or multi-step **Scene Sequences** (`Loop`, `One-Shot`, `Bounce`, seeded deterministic **`Random`**, and optional **Random Next-Scene Jump**).
* Tag Studio Banks with Auto-Pilot roles (`Idle`, `Low`, `Medium`, `High`, `Color`) for deterministic Energy Auto-Pilot and Auto Timeline selection. Deleting a non-empty Bank opens a confirmation dialog.

---

## Live Control

Open **Live** from the bottom dock for hands-on busking, tempo synchronization, MIDI hardware control, live audio input, Energy Auto-Pilot, and Hazer safety lanes.

![Live Control Workspace — Scene Pads, 2D Stage Preview, Speed Master and Auto-Pilot](../assets/screenshots/live-control.png)

* **Unified 2D Live Grid Pages & Edit Mode:** Organize busking controls freely across multiple named **Pages** (`[Page 1] [Page 2] [+] | [Color Mix] [Cue List]`), zoom smoothly with the header **Zoom** slider (`60%–160%` or `Ctrl+Wheel`), and collapse/resize the Right Sidebar and `LIVE 2D STAGE PREVIEW` (retaining a slim `BPM / Tap / Speed` header strip when collapsed).
  * **Standard `Page 1` vs. Empty New Pages:** `Page 1` starts pre-populated with all existing scenes (grouped with editable Bank Labels and `Auto-add new scenes` enabled so newly authored Studio scenes appear automatically in the next free slot); clicking **`+`** creates a blank Page for custom layouts.
  * **Perform vs. Edit Mode:** Perform mode locks layout for safe 1-click triggering and fader riding (enforced automatically under **FOH Show Lock**). Toggle **`Edit`** in the header to reveal gridlines, snap-to-cell drag/swap, corner resize handles, and the inline **Edit Palette** (`Label`, `Fader`, searchable/bank-filterable **Existing Scenes** list, and **Tile Inspector**). Removing a tile from a Page never deletes the underlying Studio scene, and Live never creates empty scenes (use **`Save Look`** to capture an active mix as a Scene Stack with optional placement on the current Page).
  * **Per-Page Faders & Labels:** Place resizable **Label** tiles (custom text with double-click inline editing, `S / M / L` font size, alignment, and accent/background tint) and **Fader** tiles (`Raw DMX`, `Scene Intensity`, `Group Dimmer` — vertical by default, switching to horizontal when resized wider than tall; right-click any Scene tile to **Convert to Fader** and vice-versa).
  * **Unified Hotkeys, MIDI Map & Performance Strip:** Click **`Keys`** (per-page isolated tile hotkeys) or **`MIDI Map`** for on-surface click-to-learn binding on Scene tiles, Faders, Tap Tempo, and Speed controls; override fades globally (**`Scene | Snap 0s | 0.5s | 2s | 4s`**); detach any Page, **Color Mix**, **Cue List**, or **2D Stage Preview** via right-click **Pop Out Window**; and clear active pads with **Stop All**. Press **`T`** for Tap/Sync Tempo and **`Shift+B`** for global Blackout.
* **Right-Sidebar Auto-Pilot Player & Live FFT Spectrum:** Directly below **Group Dimmers & Flash**, the compact **Auto-Pilot Player** features the highlighted orange **START / STOP** button (which automatically starts and stops Live Audio Capture alongside Auto-Pilot), an inline **Audio** capture toggle + quick device/Beat-Sync/Kick-Flash popover, live **`Auto | Lock | Idle | Low | Med | High`** tier override pills, a Settings gear shortcut (`Settings → Auto-Pilot`), active role/OKLAB palette readout, **Prev / Next / Color** controls, and a clickable upcoming queue. Directly beneath it sits the real-time **24-Band FFT Spectrum Display** (`Classic` / meter toggle + Energy Tier badge).
* **Switchable Tempo Tap / Sync Tap:**
  * **Tempo Tap:** Tap consecutive beats to calculate a new BPM and align phase.
  * **Sync Tap:** Keep a fixed numeric BPM locked (for example, `128.0 BPM` from a DJ deck) and tap to re-zero downbeat phase immediately without changing the BPM.
* **Busking Speed Master & Flash/Strobe:** Global rate multipliers (`0.25x`, `0.5x`, `1x`, `2x`, `4x`, `Freeze`) and momentary `Flash / Strobe` applied lock-free via `RuntimeControl`.
* **Group Dimmers & Flash:** Ride per-group live **Dimmer** overrides (`0–100%`) alongside the momentary **`FLASH / STROBE`** pad, applied lock-free via `RuntimeControl`.
* **Live I/O & Safety Sub-Tabs:**
  * **MIDI (`midir`):** Connect USB-MIDI input/output ports, apply one-click hardware presets (**Akai APC Mini (mk1)**, **Akai APC Mini mk2**, **Novation Launchpad**, **Behringer X-Touch Mini** — with confirmation when overwriting existing mappings), switch **Banks 1–8** (keys `1`–`8`), enable **Fader Pickup / Soft-Takeover** so non-motorized faders never jump DMX levels on bank changes, map controls via **MIDI Learn**, and stream outgoing LED feedback (with mapped `Idle` standby states, automatic bank-switch/shutdown LED clearing, Launchpad Programmer-Mode SysEx, and momentary Flash `NoteOff` release).
  * **Sync:** Lock BPM, beat phase, or timeline playhead to **Ableton Link**, **MIDI Clock (`24 PPQN`)**, or **Art-Net Timecode (`ArtTimeCode`)**.
  * **Atmo (Hazer / Fogger Safety Lanes):** Configure and edit atmospheric DMX lanes (including 1-click **Link Patched Fixture** to auto-fill Universe, Output, and Fan channels) with explicit `SAFE` / `ARMED` interlocks (disarming resets output to `0%` and locks sliders), bounded `max_burst_sec` auto-cutoff timers, `cooldown_sec` safety cooldowns, `Max DMX` caps, confirmation before deleting an armed lane, `E-STOP ALL` (with 3-frame Art-Net zero-clearing bursts), and strict immunity from global Blackout, Grand Master, Flash/Strobe, and Energy Auto-Pilot.
  * **Moving (Contextual Live Moving-Head Overrides):** Appears automatically when moving-head fixtures or Position/Beam palettes exist in the show, providing live 2D Pan/Tilt XY busking overrides, Position/Beam palette recall, and a **Release** button back to active scenes.

---

## Timeline

Access the **Multi-Track Timeline** docked inside Studio (or expand it to full width via the Timeline expand toggle) to program tightly synchronized music lightshows.

![Multi-Track Timeline — Tracks, Section Markers, A/B Loop Region and Bezier Speed Curve Editor](../assets/screenshots/timeline-automation.png)

* **Audio Tracks, Waveforms & Per-Track Heights:** Drag `.wav` (16/24-bit PCM, 32-bit float), `.mp3`, `.flac`, `.ogg`, `.m4a`, `.aac`, or `.opus` files onto a music track. Playback locks to the Rust engine's `InterpolatedAudioClock`. Music tracks default to `1.5x` height (`84 px`) while Effect, Color, and Untyped tracks default to `56 px`; drag the bottom border of any left track header (`56–196 px`) to resize, double-click the handle to reset, or use the right-click track menu (`Set Type`, `Reset Track Height`, `Reset All Track Heights`, or `Delete Track`).
* **DJ-Style Multi-Band Waveforms (`3-Band` / `RGB` / `Mono`):** Streaming 2nd-order Butterworth 3-band crossover extraction (`<250 Hz` Bass, `250 Hz–2.5 kHz` Mid, `>2.5 kHz` Treble) renders layered **3-Band** waveforms (Blue Bass, Amber Mid, Frost White Treble) by default; toggle in the toolbar or press **`W`** to cycle **3-Band**, **RGB**, and **Mono** modes.
* **Timeline Inspector (`Clip | Timeline | Auto`):** Unified 3-tab right panel combining selected clip properties (plus 1-click **Edit Speed / Dimmer Curves** and centered abutting clip crossfades), BPM scaling (`×0.5` / `×2`, also accessible by clicking the header BPM readout), beat-grid downbeat shift (`−1` / `+1 beat`), fine grid nudge (`−10` / `+10 ms`), per-machine **Latency Offset** (`-500 ms` to `+500 ms`), and embedded **Auto Timeline** generation (including 1-click **Analyze & Generate** on a freshly dropped song).
* **Offline Transient & Beat Detection:** Streaming dual-band FFT spectral-flux detector marks kicks (`40–140 Hz`) and snares (`1.5–8 kHz`), estimates BPM, aligns the beat grid, and supports one-click **`Kicks`** auto-fill.
* **NLE Clip Editing:** Drag scenes or FX blocks onto `Color` or `Effect` tracks with non-overlapping overwrite/trim/split, `Alt+Drag` duplication, fade-in/fade-out handles, centered abutting clip crossfades, time-stretch scaling, and magnetic snap to beats, transients, markers, and edges.
* **Workflow-Ordered Toolbar & Popovers:** Toolbar buttons follow the left-to-right build order — **`Music` → `Auto Timeline` → `Kicks ▾` → `Split` → `Curves` → `3-Band` → `Tools ▾`** — and both **`Kicks ▾`** and **`Tools ▾`** popovers close cleanly on click-outside or **`Escape`**.
* **Keyframe Automation Drawer (Speed & Dimmer):** Open the curve editor on any clip to draw **Speed** (`0.0x` freeze up to `8.0x`, integrated via precomputed cumulative phase LUTs) and **Dimmer** (`0%–100%`) envelopes with `Linear`, `Ease In`, `Ease Out`, `Ease In-Out`, cubic `Bezier` handles, and one-click presets (`Build Up`, `Ease Down`, `Freeze Dip`, `Swell`, `Ramp In`, `Duck Mid`).
* **A/B Loop Regions & Section Markers:** Set loop brackets (`I` / `O` or ruler drag) to rehearse drops continuously, and place color-coded section markers (`M` to add, `[` / `]` to jump).
* **Missing-Audio Relinking:** If an audio file moves between machines, the Missing Audio dialog scans folders and verifies matches by SHA-256 hash.

---

## Auto Timeline

Open the **Auto Timeline** panel inside the Timeline workspace to generate an editable, music-synced lightshow automatically from an audio clip:

1. **Analyze:** Computes a whole-track 4-tier energy curve (`Silence`, `Low`, `Medium`, `High`), downbeat phase, and phrase offset with zero-phase smoothing, overlaying the energy curve and tier ribbon directly on the waveform.
2. **Verify Beat Grid:** Fine-tune BPM (`×0.5` / `×2`), downbeat shift (`−1` / `+1 beat`), and offset (`−10` / `+10 ms`) inside the right **Timeline Inspector**.
3. **Edit Zones:** Choose **Electronic** (`Intro`, `Build`, `Drop`, `Breakdown`, `Outro`) or **Song / Band** (`Intro`, `Verse`, `Pre-Chorus`, `Chorus`, `Bridge`, `Outro`) vocabulary before clicking **Detect Zones**, or author zones directly on the always-visible `ENERGY` strip below the ruler. Hover any 4-beat bar and click **`+`** to create or punch in a segment, pick from all 11 musical section categories (`Intro`, `Verse`, `Pre-Chorus`, `Chorus`, `Build`, `Fill / Riser`, `Drop`, `Breakdown`, `Bridge`, `Solo`, `Outro`) and energy tiers in the Quick-Picker popover, drag free or shared edges on the beat grid, or delete zones while preserving gaps. Edits automatically synchronize ruler `auto_mk_*` markers and persist in `.takt.xml`.
4. **Generate & Re-Roll:** Choose Energy Profile, Seed, excluded tiers (e.g., exclude `Silence`), scope (`Full Track` or `Loop Region`), track mode (`Replace generated` or `New tracks`), and layer toggles (`Color underlay`, `Role split`, `Markers`, `Curves`, `Accents` + `Accent Density`, `Snare accents`, `Drop hits`). Generation commits as a single undoable transaction (`Ctrl+Z`).

---

## Fixtures

Open **Fixtures** (`Alt+1`) from the bottom dock to search the bundled offline fixture database, inspect DMX modes and channel maps, import `.json` / `.qxf` / `.gdtf` profiles, and author custom fixtures with the Rust-backed Creator. *(All show patching lives exclusively in **Patch**.)*

![Fixtures Workspace — 2-Column Unified Offline Database and Profile Inspector](../assets/screenshots/fixture-builder.png)

* **Left Column (`Unified Fixture Database`):** Single offline search bar across **2,221 bundled profiles** (`567` Open Fixture Library + `1,654` deduplicated QLC+ `.qxf` definitions), built-in Standard profiles, and your Custom profiles — with normalized manufacturer display names (`Cameo`, `BeamZ`, `Eurolite`, `ADJ`, `GLP`, `JB-Lighting`), quick search aliases (`adj`, `mh`, `glp`, `jb`), permanently pinned matching **`★ Favorites`** at the top of both `Fixtures` and `Patch`, source filter tabs (**`All` | `Custom` | `Standard` | `OFL` | `QLC+`**) combinable with the independent **`★ Favorites`** toggle, Category and Channel-Count filters, read-only `N× in show` indicators, and drag-and-drop **`.json` / `.qxf` / `.gdtf`** conversion (`< 5 ms` in Rust).
* **Right Column (`Profile Inspector`):** Interactive DMX mode comparison tabs (`5ch` | `13ch` | `22ch`, etc.), full Rust-expanded `Ch 1..N` channel & trait table, `★ Favorite` toggle, and a clean 1-click **`Patch in Show`** hero handoff (preselecting that profile and mode directly in `Patch`). Right-click any catalog row or the Profile Inspector for **`Edit Fixture`** (Custom profiles) or Copy-on-Edit **`Edit as Template`**, **`Export JSON`**, and confirmed **`Delete`** (Custom profiles).
* **Resizable 2-Column Layout & `AI Convert` Header Popover:** Drag the vertical `SplitHandle` divider between **Unified Fixture Database** and **Profile Inspector** (double-click to reset), or open the persistent **`AI Convert`** header popover (`Copy Prompt` + `MCP / API`) to feed PDF/photo DMX manuals to any coding agent for instant OFL JSON conversion.
* **Rust-Backed OFL-Style Fixture Creator (`+ Create Custom Fixture`):** Opens a focused creator with quick-start templates (`RGBW Wash`, `8-Cell Pixel Bar`, `Moving Head Spot`, `2ch Strobe`, `1ch Dimmer`, `Blank`), drag-and-drop channels (automatically synced to DMX modes), 16-bit coarse/fine pairing, structured OFL capability type dropdowns & color/gobo wheel editors, smart reversible **Multi-Cell Matrix** grouping (`Per Pixel` vs. `Per Channel`, `Z`-axis under *Advanced*), mode-entry chip reordering, Raw OFL JSON mode, live Rust **DMX Channel Map** validation, and **`Save & Patch`** direct handoff.
* **Clean User Library Persistence:** `fixtures/user/` (`Custom`) stores only profiles you created, edited, or imported; unmodified `ofl/*` and `qlcplus/*` profiles resolve natively from the embedded database without cloning, and all referenced profiles are still embedded inside saved `.takt.xml` shows and `.takt.zip` bundles for archival portability.

---

## Monitor

Open **Monitor** from the bottom dock (or click the **44.0 Hz** pill in the Top Status Bar) for live diagnostics and low-level DMX inspection.

![DMX Monitor — 44 Hz Frame Timing Jitter Histogram, 512-Channel Inspector and Channel Park](../assets/screenshots/dmx-monitor.png)

* **512-Channel Universe Table:** Displays real-time output values per channel in `DEC` (`0–255`), `HEX` (`00–FF`), or `PCT` (`0–100%`) along with a clickable owning fixture badge that jumps directly to that fixture in **Patch**.
* **Channel Park:** Right-click any DMX cell for instant in-place parking (`Park at Current`, `Park at Full (255)`, `Park at Zero (0)`, `Unpark`, or `Inspect in Patch`), or left-click a channel to open the **Channel Park Inspector** slider (`0–255`) for custom values that bypass scenes, timelines, Grand Master, and Blackout. Use **Clear Parked** (or the Top Bar `PARK` badge's **`×`** button) to release all overrides.
* **Frame Timing Jitter Histogram:** Visualizes real-time `44.0 Hz` loop timing (`mean`, `p99`, `max`, plus separate **Window** vs. **Lifetime** dropped-frame counters and a **Reset** button) to confirm `< 500 µs` real-time stability.
* **Discovered Art-Net Nodes & `NET ERR` / `USB ERR` Banners:** Lists every responding `ArtPollReply` node (IP, port, `BindIndex`, short name, online status) and surfaces Ethernet or USB-DMX errors immediately.

---

## Automation and Settings

Open **Settings** (**`⚙`** in the Top Status Bar or **`Ctrl+,`**) to configure appearance, safety defaults, external integrations, and updates:

![Automation, Local HTTP/WebSocket API and MCP Settings Modal](../assets/screenshots/automation-api-modal.png)

* **Appearance & Layout:** Configure persistent **UI Scale** (`90%–130%` or `Ctrl++` / `Ctrl+-` / `Ctrl+0`), toggle **Show Help Tooltips**, toggle **Show FX Inspector** and **Show 2D Grid & Bottom Dock**, or click **Reset Layout** to restore default Studio, Live, Patch, and Fixtures split widths. (To capture a live mix, use **`Live → Save Look`** to save a reusable **Scene Stack**.)
* **Project & Safety / Updates:** Manage **Automatic Show Autosave**, view Keyboard Shortcuts (`?`), and run read-only GitHub release checks inside a consistent fixed-height Settings modal. (DMX Universe Rollover lives canonically on the **Patch** universe bar.)
* **Live Audio:** Configure full **Live Audio Input & Reactive Settings** (`cpal` microphone / line-in / system loopback, Auto-Gain AGC, Beat Sync, Kick Flash, Input Gain, Sensitivity, Reaction Speed, Phase Lead, RMS Dimmer Mod, and FX Speed Mod). Network NIC & USB-DMX adapter selection live canonically in the **Top Status Bar**, and MIDI Soft-Takeover lives in **`Live → MIDI`**.
* **Auto-Pilot:** Tune 4-tier Music Energy Auto-Pilot (`Silence`, `Low`, `Medium`, `High`), named Mood Profiles, Tier Rules (Auto/Hold/Fixed rotation & per-tier modifiers), Managed Bank, and Detector Tuning sliders (`Silence Gate`, `Low to Med`, `Med to High`, `Drop Attack`, `Breakdown Hold`, `AGC Window`, `Palette Fade`, `Style Adapt`).
* **Automation & API (Local HTTP / WebSocket / MCP Server):** Disabled by default and bound strictly to `127.0.0.1`. Configure port (default `8765`), generate or rotate an optional **Bearer Token**, copy **Direct Endpoint URLs** (`REST Base URL`, `MCP Endpoint`, `OpenAPI Spec`, `WebSocket`), or expand the optional collapsed generic MCP JSON / `taktlight-mcp` stdio wrapper hint.
* **User Data Directory:**
  * **Windows:** `%APPDATA%\TaktLight\`
  * **Linux:** `$XDG_CONFIG_HOME/TaktLight/` (`~/.config/TaktLight/`)
  * Contains `fixtures/user/`, `live_io_config.json`, `recent_projects.txt`, `untitled.takt.xml.autosave`, and rolling `logs/taktlight.log`.

---

## Keyboard Shortcuts

Press **`?`** anywhere in TaktLight (or open **Help → Keyboard Shortcuts**) to display the live in-app shortcuts reference.

| Scope | Shortcut | Action |
| :--- | :--- | :--- |
| **Global** | `Ctrl+N` / `Ctrl+O` | New Project / Open Project (`.takt.xml`) |
| **Global** | `Ctrl+S` / `Ctrl+Shift+S` | Save Project / Save As |
| **Global** | `Ctrl+Z` / `Ctrl+Y` | Undo / Redo authored show edits |
| **Global** | `Alt+1`–`Alt+5` | Switch workspace (`Fixtures`, `Patch`, `Studio`, `Live`, `Monitor`; locked to `Live` when FOH Lock is active) |
| **Global** | `Ctrl+,` | Open unified **Settings** modal |
| **Global** | `Ctrl++` / `Ctrl+-` / `Ctrl+0` | Increase / decrease / reset **UI Scale** (`90%–130%`) |
| **Global** | `Shift+B` | Toggle global **BLACKOUT** |
| **Global** | `?` | Open / close Keyboard Shortcuts modal |
| **Live Control** | `T` | Tap Tempo / Sync Tap beat phase |
| **Live Control** | `Space` | Manual Cue List **`GO`** (when a Cue List is active in Live) |
| **Live Control** | `1`–`8` | Switch MIDI controller Bank 1–8 (when MIDI tab is open) |
| **Live Control** | `Delete` / `Backspace` | Unbind selected target while **`KEY`** quick-mapping mode is active |
| **Timeline** | `Space` | Play / Pause timeline |
| **Timeline** | `W` | Cycle DJ Waveform mode (`3-Band` / `RGB` / `Mono`) |
| **Timeline** | `I` / `O` | Set A/B Loop In / Out at playhead |
| **Timeline** | `M` | Add section marker at playhead |
| **Timeline** | `[` / `]` | Jump to previous / next section marker |
| **Timeline** | `Delete` | Delete selected clip |
| **Timeline** | `Alt+Drag` | Duplicate clip while dragging |

*(Custom scene, Live Fader, Color Mix, and Cue List bindings can be assigned with 1 click via the **`KEY`** and **`MIDI`** toggles in the Live and Studio headers. On **Custom Live Tabs**, only that tab's button hotkeys fire while global console keys stay active.)*

---

### Pro Live Console Overhaul & Pop-Out Windows (Drop 12)

* **Live Header Tabs (`Scenes` · `Color Mix` · `Cue List` · Custom Tabs `+`):**
  * **`Scenes` (`Pads & Faders`):** Bank-grouped Scene Pad Grid on top with an auto-hidden bottom **Live Fader Bank** supporting **Raw DMX Channel(s)** (`0%` = Released), **Scene Intensity Faders** (intensity-only scaling), and **Group Dimmer Faders** (right-click or touch long-press any fader strip to Reset, Edit, Bind MIDI, Reorder, or Delete).
  * **`Color Mix`:** Global **`MAIN` / `ACCENT`** FX color variables (`var:main` / `var:accent`), editable Color Lists (right-click the Color List picker or matrix to edit or add lists), and an LTP **`Group × Color Matrix`** (click an active swatch or right-click a row to release with smooth fade-out) with protection for WW/dimmer-only fixtures.
  * **`Cue List`:** Stateful **`GO` / `BACK` / `STOP`** theatrical & band cueing (`Space = GO`) with optional **`Clear Color Mix overrides on GO`**.
  * **Custom Live Tabs (`+`):** Flat grids or named colored sections built from reusable scene references (`Inherit` / `Latch` / `Flash` overrides, per-tab hotkeys, `"Send to Tab"` from `Scenes`, right-click tab pill or canvas for Rename, Duplicate, Layout Edit, or Delete).
* **Detachable Multi-Monitor Pop-Out Windows (`↗`):** Right-click any Live view tab (`Scenes`, `Color Mix`, `Cue List`, or Custom Live Tab) and choose **Pop Out Window** (or click **`↗`** on `Live 2D Stage Preview` or `DMX Monitor`) to open a lean secondary window (`?popout=...`) on another monitor; closing or clicking **Re-dock** returns it seamlessly to the main window.
* **Unified Settings (`Ctrl+,`):** Now includes **Automation & API** (with opt-in **LAN Touch Web Remote** & offline **QR Code**) and **External Control** (UDP **OSC In/Out**, **Art-Net/sACN DMX Input & Merge**, and direct **Elgato Stream Deck USB**).
