# Workspace Reference

TaktLight organizes show design and live operation into a fixed **Top Status Bar**, a centered **Bottom Navigation Dock** (`Fixtures`, `Patch`, `Studio`, `Live`, `Monitor`), and contextual panels (including the docked/expandable **Timeline** and **Auto Timeline** inside Studio). This reference documents every workspace view, primary control, and keyboard shortcut.

---

## Top Bar and Menus

The Top Status Bar remains visible across all workspaces and is reserved strictly for global file/view actions, output safety, and `44.0 Hz` engine telemetry.

* **File Menu:**
  * `New Project` (`Ctrl+N`), `Open Project...` (`Ctrl+O`), `Open Recent`, `Save` (`Ctrl+S`), `Save As...` (`Ctrl+Shift+S`), `Close Project`, and `Exit` (desktop).
  * `Export Bundle (.takt.zip)...` / `Import Bundle (.takt.zip)...` for self-contained portable show archives (XML + custom OFL fixtures + deduplicated audio + SHA-256 manifest).
  * `Autosave` toggle (`ON` by default; writes `.autosave` snapshots every 20 revisions or 60 seconds for startup crash recovery).
* **View Menu:**
  * Toggle **FX Inspector** and **2D Grid & Dock** visibility in Studio, or **Reset Layout**.
  * Toggle **Key Mapping Overlay** to inspect and assign keyboard shortcuts directly on Studio scene tiles.
  * **Snapshot Live Output** captures the current live DMX mix into a new authored scene in one undoable step.
* **Settings Modal (`⚙` / `Ctrl+,`):** Unified 6-tab settings dialog covering **Appearance & Layout** (persistent **UI Scale `90%–130%`**, `Ctrl++`/`Ctrl+-`/`Ctrl+0`, global **Show Help Tooltips** toggle, Studio panel visibility switches, **Key Mapping Overlay**, **Snapshot Live**, and **Reset Layout**), **Project & Safety** (`Autosave`, `Rollover Split`), **Audio / MIDI / Net**, **Auto-Pilot**, **Automation & API** (Local HTTP/WS/MCP server & copyable endpoint URLs), and **Updates** (read-only GitHub release check).
* **FOH Show Lock & `LOCATE` Badge:** One-click **FOH Lock** restricts operation to `Live` only (locking out Patch/Studio edits, destructive menus, Settings, and file loading during live gigs). When a fixture's Locate override is latched (`Shift+Click`), a prominent **`LOCATE`** warning badge appears in the Top Bar for instant one-click release.
* **Help Menu:** Direct links to the Quickstart Guide, Workspace Reference, Hardware & Network Recipes, Show Programming Workflows, API & MCP Reference, Troubleshooting & FAQ, Starter Shows, **Keyboard Shortcuts (`?`)**, and **Check for New Releases...** (read-only GitHub release notifier, enabled by default and silent when offline; never downloads or executes installers automatically).
* **44 Hz Telemetry & Nodes Pill:** Shows live engine frame rate (`44.0 Hz`) and discovered online Art-Net `ArtPoll` nodes. Turns red if frame drops occur; clicking opens the **DMX Monitor**.
* **AUTO Pill:** One-click global toggle for **Energy Auto-Pilot** showing the current energy tier (`SILENCE`, `LOW`, `MED`, `HIGH`, or `PAUSED` during manual busking override).
* **Undo / Redo:** Reverses or reapplies authored `ShowState` mutations (`Ctrl+Z` / `Ctrl+Y`). Live runtime changes (Grand Master, Blackout, scene triggers, tempo) never clutter Undo history or dirty `.takt.xml`.
* **Network Adapter, USB-DMX Badge & Output Toggle:** Select `Auto`, `Offline`, or a specific IPv4 NIC, inspect/select your preferred USB-DMX dongle when present (`USB ON` / `USB WAIT` / `USB ERR`), and enable/disable live Ethernet and USB-DMX transmission (`TX ON` / `TX OFF`).
* **Grand Master & BLACKOUT:** Global dimmer scaling (`0%–100%`) and instant all-zero blackout override (`Shift+B`, bypassed only by armed Hazer safety lanes and explicitly parked channels in DMX Monitor).

---

## Patch

Open **Patch** from the bottom dock to configure DMX universes, address fixtures, set calibration curves, and assign Auto-Pilot roles.

![Patch View — Dual-Universe 512-Channel DMX Footprint Grid](../assets/screenshots/patch-view.png)

* **Universe Bar & Protocol Config:** Switch between universes (`U1`–`U64`) and configure each independently as **Art-Net v4** (`Broadcast` or `Unicast`, `Net`/`SubNet`/`Uni`), **sACN E1.31** (`Multicast` or `Unicast`, `sACN Universe`, `Priority`), or **USB-DMX** (**ENTTEC DMX USB Pro / Mk2** or **Open DMX / FTDI** with serial/port/`Auto` binding and inline Rescan).
* **512-Channel Address Grid:** Visual map of all 512 DMX channels per universe with collision detection, drag-and-drop placement, click-to-move, ghost footprint previews, and batch auto-patching.
* **Cross-Universe Rollover:** Defaults to **OFF** so fixtures stay whole on a single universe; toggle **Rollover** (`R`) ON only when intentionally splitting a multi-channel fixture across channel `512` (with cross-protocol warnings if adjacent universes differ).
* **AI Show-Migration Tip Banner:** Subtle, permanently dismissible banner with one-click **Copy Migration Prompt** to help AI coding agents convert legacy Daslight/QLC+ shows into `.takt.xml`.
* **Empty-Patch Quickstart, Rename, Patch Sheet & Rig Check:** On empty shows, the **Empty-Patch Quickstart Strip** lets you quick-patch Generic fixtures or load any of the 5 Starter Shows offline in one click. Rename any patched fixture inline (undoable), export a **CSV** or printable **HTML / PDF DMX Patch Sheet**, and run **Rig Check** to step through every fixture (`←`/`→`, `Space` cycling White/Red/Green/Blue) with `Pass` / `Issue` markers.
* **Momentary `Locate / Identify`:** Hold to drive the selected fixture to full open white (`100%`) and release automatically; `Shift+Click` latches Locate with a Top Bar `LOCATE` badge.
* **Per-Fixture Calibration:**
  * **Gamma ($\gamma$):** Perceptual dimmer curve (default `2.2`, applied exactly once in Stage 4; linear `0.0` always quantizes to exact DMX `0`).
  * **Min / Max Dimmer DMX:** Deadzone clamp for fixtures whose LEDs flicker near the bottom or saturate near the top.
  * **RGBW White Extraction:** `Off`, `Replace`, or `Add` with `White Gain` for 4-color RGBW/RGBWW fixtures.
* **Fixture Roles (Auto-Pilot & Auto Timeline):** Assign `Wash`, `Pixel Bar`, `Blinder`, or `Strobe` (or run one-click **Auto-Detect Categories** from OFL metadata) to enable concurrent role-aware lanes in Energy Auto-Pilot and Auto Timeline.
* **Stage Bounds (Pan / Tilt Limits):** For any selected fixture, configure `Pan Invert`, `Tilt Invert`, `Pan/Tilt Swap`, and `Pan/Tilt Min & Max (%)` physical limits persisted as `<StageBounds>` in `.takt.xml`.
* **Art-Net RDM Discovery & Remote Management:** Discover RDM responders behind Art-Net nodes (`ArtTodRequest` / `ArtTodData` / `ArtRdm`) and remotely edit DMX start address, operating personality, and Identify mode directly from Patch View.

---

## Studio

The **Studio** workspace is TaktLight's main show-authoring environment combining the **2D Stage Grid**, **Palettes & Controls**, **Scene & FX Manager**, and docked **Timeline**.

![Studio Workspace — Scene Banks, FX Inspector, Palettes and 2D Stage Grid](../assets/screenshots/studio-workspace.png)

### 2D Stage Grid
* Pan (`Middle-drag`, `Alt-drag`, or `Space-drag`) and zoom (`15%–1200%`), negative coordinates, optional snap-to-grid (`1%`–`20%`), **Fit All** framing, **Arrange** Quick-Arrange presets (`Line H`, `Line V`, `Arc / Circle`, `Grid`, `Distribute Evenly` in one atomic Undo step), outer rotation handles, footer `X`/`Y`/`R` + **Locate** bar, marquee multi-selection, and empty-canvas click deselection.
* Toggle **Select** to open the fixture list, saved Groups, and pattern rail, and switch between **Fixtures** mode (whole fixtures) and **Cells** mode (individual pixels on multi-segment bars/matrices) with quick pattern selectors (`All`, `1/2`, `1/3`, `1/4`, `Invert`, `Shift ◂/▸`, `None`).
* **Group Highlighting & 1D Order Badges:** Selecting a Group dims non-members (`opacity: 0.25`) with a `GROUP: name (M / N)` canvas badge; editing a 1D Order FX overlays `1..N` order badges on target fixtures.
* Live per-cell RGB/dimmer preview driven directly from the Rust engine's evaluated frame (including Color Wheels, software/hardware strobe gating, and parked channels).
* **Interactive 2D Shader Gizmos:** When editing a 2D Stage shader (`COLOR FX` or `DIMMER WAVE` in `2D Stage` mode — `Linear Sweep`, `Radial Wave`, `Pinwheel`, `Plasma`), drag, scale, rotate, or click **Fit** / **Auto** to align the shader bounding box directly on the stage canvas.

### Palettes & Controls
* Create named **Color Palettes** (multi-stop OKLAB gradients via the visual Color Palette Builder) and **Dimmer Palettes** (`0.0..1.0`) alongside quick **`0% / 50% / 100%`** dimmer presets.
* **Moving Heads (`POSITION` Tab):** Author static 16-bit **2D Pan/Tilt XY** positions (synced automatically with your active Studio selection), save/recall **Position & Beam Palettes**, tune **Beam & Optics** (`Zoom`, `Focus`, `Iris`, `Frost`, `Prism`, `Prism Rot`, `Gobo Rot`, and `Gobo Wheel` slots), or click **`+ Add Motion 2D FX`** to jump directly into the main FX Inspector's procedural Motion 2D oscillator.
* **Shutter & Strobe (`BEAM` Tab):** Configure hardware or software strobe rates (`1–25 Hz`) scoped to the active scene.
* **Manual Override Layers & Dimmer Palettes (`FADER` Tab):** Stack manual dimmer/color/shutter override layers and create or delete reusable **Dimmer Palettes** (`0.0..1.0`).
* Editing a palette automatically updates every FX block, scene, and timeline clip that references it.
* Manage **Fixture Groups** and 1D spatial ordering (`Linear`, `Reverse`, `Center Out`, `Mirror`, `Odd/Even`, `Blocks`).

### Scene & FX Manager
* Organize scenes into color-coded, **drag-resizable Bank columns** (`140px–360px`, double-click right edge to reset) with full-red active backgrounds for running scenes, thin left status-edge strip or `Shift+Click` Play/Stop toggling (while plain tile clicks safely select for editing only), per-scene `Fade` times, **Scene Type icons**, Studio **`BLIND`** local preview toggle, honest inline Dark-Output Hint (`[+ Set White]` / `[+ Set Dimmer 100%]`), and **`+ Timeline`** / Drag-Song-to-Studio timeline creation.
* **2D Selection → `GROUPS +` & Scene `Target`:** Clicking **`+`** in the `GROUPS` bar captures either selected Fixtures or selected Cells (showing the `(N)` selection badge); use **`Use Selection`** next to the Scene `Target` selector (which highlights when your 2D selection differs from the edited scene's target) to target ad-hoc multi-fixture selections or groups in one click.
* Compose scenes from the unified main FX Rack — **`COLOR FX`** (`2D Stage | 1D Order`), **`DIMMER WAVE`** (`2D Stage | 1D Order`), **`STEP CHASER`** (with Trait-Space Chase Color & Background Color), **`DIMMER STEP`**, and **`MOTION 2D`** (`Circle`, `Figure-8`, `Lissajous` moving-head Pan/Tilt FX) — with compact **`FX`** badges on modulated channel strips, or build multi-step **Scene Sequences** (`Loop`, `One-Shot`, `Bounce`, seeded deterministic **`Random`**, and optional **Random Next-Scene Jump**).
* Tag Studio Banks with Auto-Pilot roles (`Idle`, `Low`, `Medium`, `High`, `Color`) for deterministic Energy Auto-Pilot and Auto Timeline selection. Deleting a non-empty Bank opens a confirmation dialog.

---

## Live Control

Open **Live** from the bottom dock for hands-on busking, tempo synchronization, MIDI hardware control, live audio input, Energy Auto-Pilot, and Hazer safety lanes.

![Live Control Workspace — Scene Pads, 2D Stage Preview, Speed Master and Auto-Pilot](../assets/screenshots/live-control.png)

* **Collapsible Full-Screen Live Console & Dynamic Scene Pads:** Collapse or resize the Right Sidebar and `LIVE 2D STAGE PREVIEW` (retaining a slim `BPM / Tap / Speed` header strip when collapsed) so Scene Pads expand up to full screen and reflow dynamically (`auto-fill`) as you drag the split handle. Switch pad sizes (**`S / M / L / XL`**), filter by **Bank Filter** pills, spot **Scene Type icons** alongside Hotkey/MIDI/Flash badges, override fades globally (**`Scene | Snap 0s | 0.5s | 2s | 4s`**), tap the 8-swatch **Live Quick-Color Bar**, and clear pads with **Stop All**. Press **`T`** for Tap/Sync Tempo and **`Shift+B`** for global Blackout.
* **Right-Sidebar Auto-Pilot Player & Live FFT Spectrum:** Directly below **Group Dimmers & Flash**, the compact **Auto-Pilot Player** features the highlighted orange **START / STOP** button (which automatically starts and stops Live Audio Capture alongside Auto-Pilot), an inline **Audio** capture toggle, a Settings gear shortcut (`Settings → Auto-Pilot`), active role/OKLAB palette readout, **Prev / Next / Color** controls, and a clickable upcoming queue. Directly beneath it sits the real-time **24-Band FFT Spectrum Display** (`Classic` / meter toggle + Energy Tier badge).
* **Switchable Tempo Tap / Sync Tap:**
  * **Tempo Tap:** Tap consecutive beats to calculate a new BPM and align phase.
  * **Sync Tap:** Keep a fixed numeric BPM locked (for example, `128.0 BPM` from a DJ deck) and tap to re-zero downbeat phase immediately without changing the BPM.
* **Busking Speed Master & Flash/Strobe:** Global rate multipliers (`0.25x`, `0.5x`, `1x`, `2x`, `4x`, `Freeze`) and momentary `Flash / Strobe` applied lock-free via `RuntimeControl`.
* **Group Dimmers & Flash:** Ride per-group live **Dimmer** overrides (`0–100%`) alongside the momentary **`FLASH / STROBE`** pad, applied lock-free via `RuntimeControl`.
* **Live I/O & Safety Sub-Tabs:**
  * **MIDI (`midir`):** Connect USB-MIDI input/output ports, apply one-click hardware presets (**Akai APC Mini (mk1)**, **Akai APC Mini mk2**, **Novation Launchpad**, **Behringer X-Touch Mini** — with confirmation when overwriting existing mappings), switch **Banks 1–8** (keys `1`–`8`), enable **Fader Pickup / Soft-Takeover** so non-motorized faders never jump DMX levels on bank changes, map controls via **MIDI Learn**, and stream outgoing LED feedback (with mapped `Idle` standby states, automatic bank-switch/shutdown LED clearing, Launchpad Programmer-Mode SysEx, and momentary Flash `NoteOff` release).
  * **Sync:** Lock BPM, beat phase, or timeline playhead to **Ableton Link**, **MIDI Clock (`24 PPQN`)**, or **Art-Net Timecode (`ArtTimeCode`)**.
  * **Atmo (Hazer / Fogger Safety Lanes):** Configure and edit atmospheric DMX lanes with explicit `SAFE` / `ARMED` interlocks (disarming resets output to `0%` and locks sliders), bounded `max_burst_sec` auto-cutoff timers, `cooldown_sec` safety cooldowns, `Max DMX` caps, confirmation before deleting an armed lane, `E-STOP ALL` (with 3-frame Art-Net zero-clearing bursts), and strict immunity from global Blackout, Grand Master, Flash/Strobe, and Energy Auto-Pilot.

---

## Timeline

Access the **Multi-Track Timeline** docked inside Studio (or expand it to full width via the Timeline expand toggle) to program tightly synchronized music lightshows.

![Multi-Track Timeline — Tracks, Section Markers, A/B Loop Region and Bezier Speed Curve Editor](../assets/screenshots/timeline-automation.png)

* **Audio Tracks, Waveforms & Per-Track Heights:** Drag `.wav` (16/24-bit PCM, 32-bit float), `.mp3`, `.flac`, `.ogg`, `.m4a`, `.aac`, or `.opus` files onto a music track. Playback locks to the Rust engine's `InterpolatedAudioClock`. Music tracks default to `1.5x` height (`84 px`) while Effect, Color, and Untyped tracks default to `56 px`; drag the bottom border of any left track header (`56–196 px`) to resize, double-click the handle to reset, or use the right-click track menu (`Reset Track Height` / `Reset All Track Heights`).
* **DJ-Style Multi-Band Waveforms (`3-Band` / `RGB` / `Mono`):** Streaming 2nd-order Butterworth 3-band crossover extraction (`<250 Hz` Bass, `250 Hz–2.5 kHz` Mid, `>2.5 kHz` Treble) renders layered **3-Band** waveforms (Blue Bass, Amber Mid, Frost White Treble) by default; toggle in the toolbar or press **`W`** to cycle **3-Band**, **RGB**, and **Mono** modes.
* **Timeline Inspector (Right Panel):** Adjust BPM scaling (`×0.5` / `×2`), beat-grid downbeat shift (`−1` / `+1 beat`), fine grid nudge (`−10` / `+10 ms`), per-machine **Latency Offset** (`-500 ms` to `+500 ms`), selected clip properties, and centered abutting clip crossfades (`transition_in_sec`).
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

Open **Fixtures** (`Alt+1`) from the bottom dock to search the bundled offline fixture database, import `.json` / `.qxf` / `.gdtf` profiles, and author custom fixtures with the Rust-backed Creator.

![Fixtures Workspace — 3-Column Unified Offline Database and DMX Mode Inspector](../assets/screenshots/fixture-builder.png)

* **Left Column (`Project Fixtures`):** Lists every standard and custom/imported profile loaded into your workspace with `N× patched` / `Unused` badges and 1-click **Patch →**, **Clone & Edit**, **Export JSON**, and confirmed **Delete** actions.
* **Center Column (`Unified Fixture Database`):** Single offline search bar across **2,221 bundled profiles** (`567` Open Fixture Library + `1,654` deduplicated QLC+ `.qxf` definitions) plus project fixtures, with **`All` / `OFL` / `QLC+` / `Project`** source pills, global **`★ My Rig`** favorites, Category and Channel-Count filters, and drag-and-drop **`.json` / `.qxf` / `.gdtf`** conversion (`< 5 ms` in Rust).
* **Right Column (`Fixture Details & Import Settings`):** Interactive DMX mode comparison tabs (`6ch` | `12ch`, etc.), full Rust-expanded `Ch 1..N` channel & trait table, optional **Alias Prefix** and **Default Group** presets carried straight into **Patch**, and 1-click **Add to Project & Patch →** or non-destructive Copy-on-Edit **Edit as Template**.
* **Resizable 3-Column Layout & AI Manual Conversion Banner:** Drag the vertical `SplitHandle` dividers between **Project Fixtures**, **Unified Fixture Database**, and **Fixture Details** (double-click to reset), or use the subtle orange dismissible AI banner's **`Copy Prompt`** button to feed PDF/photo DMX manuals to any coding agent for instant OFL JSON conversion.
* **Rust-Backed OFL-Style Fixture Creator (`+ Create Custom Fixture`):** Opens a focused creator with quick-start templates (`RGBW Wash`, `8-Cell Pixel Bar`, `Moving Head Spot`, `2ch Strobe`, `1ch Dimmer`, `Blank`), drag-and-drop channels, 16-bit coarse/fine pairing, capability range and color/gobo wheel editors, human-readable matrix grouping (`Per Pixel` vs. `Per Channel`, `Z`-axis under *Advanced*), multi-mode assembly, Raw OFL JSON mode, and live Rust **DMX Channel Map** validation.
* **User Library Persistence:** Saved or imported profiles are written to the local user fixtures directory (`fixtures/user/`) and embedded automatically inside saved `.takt.xml` shows and `.takt.zip` bundles for portability.

---

## Monitor

Open **Monitor** from the bottom dock (or click the **44.0 Hz** pill in the Top Status Bar) for live diagnostics and low-level DMX inspection.

![DMX Monitor — 44 Hz Frame Timing Jitter Histogram, 512-Channel Inspector and Channel Park](../assets/screenshots/dmx-monitor.png)

* **512-Channel Universe Table:** Displays real-time output values per channel in `DEC` (`0–255`), `HEX` (`00–FF`), or `PCT` (`0–100%`) along with owning fixture name and channel function.
* **Channel Park:** Click any channel to lock a session-only manual override (`0–255`) that bypasses scenes, timelines, Grand Master, and Blackout (useful for house lights, work lights, or fixture testing). Use **Clear All Parked** to release all overrides.
* **Frame Timing Jitter Histogram:** Visualizes real-time `44.0 Hz` loop timing (`mean`, `p99`, `max`, plus separate **Window** vs. **Lifetime** dropped-frame counters and a **Reset** button) to confirm `< 500 µs` real-time stability.
* **Discovered Art-Net Nodes & `NET ERR` / `USB ERR` Banners:** Lists every responding `ArtPollReply` node (IP, port, `BindIndex`, short name, online status) and surfaces Ethernet or USB-DMX errors immediately.

---

## Automation and Settings

Open **Settings** (**`⚙`** in the Top Status Bar or **`Ctrl+,`**) to configure appearance, safety defaults, external integrations, and updates:

![Automation, Local HTTP/WebSocket API and MCP Settings Modal](../assets/screenshots/automation-api-modal.png)

* **Appearance & Layout:** Configure persistent **UI Scale** (`90%–130%` or `Ctrl++` / `Ctrl+-` / `Ctrl+0`), toggle **Show Help Tooltips**, toggle **Show FX Inspector**, **Show 2D Grid & Bottom Dock**, and **Key Mapping Overlay**, trigger **Snapshot Live**, or click **Reset Layout** to restore default Studio, Live, and Fixtures split widths.
* **Project & Safety / Updates:** Manage **Automatic Show Autosave**, toggle **DMX Universe Rollover Split** (defaults to `OFF`), view Keyboard Shortcuts (`?`), and run read-only GitHub release checks inside a consistent fixed-height Settings modal.
* **Audio / MIDI / Net:** Configure the Network DMX interface, USB-DMX adapters, MIDI Soft-Takeover, and full **Live Audio Input & Reactive Settings** (`cpal` microphone / line-in / system loopback, Auto-Gain AGC, Beat Sync, Kick Flash, Input Gain, Sensitivity, Reaction Speed, Phase Lead, RMS Dimmer Mod, and FX Speed Mod).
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
| **Live Control** | `1`–`8` | Switch MIDI controller Bank 1–8 (when MIDI tab is open) |
| **Timeline** | `Space` | Play / Pause timeline |
| **Timeline** | `W` | Cycle DJ Waveform mode (`3-Band` / `RGB` / `Mono`) |
| **Timeline** | `I` / `O` | Set A/B Loop In / Out at playhead |
| **Timeline** | `M` | Add section marker at playhead |
| **Timeline** | `[` / `]` | Jump to previous / next section marker |
| **Timeline** | `Delete` | Delete selected clip |
| **Timeline** | `Alt+Drag` | Duplicate clip while dragging |

*(Custom scene trigger keys can also be assigned per show via **Settings → Appearance & Layout → Key Mapping Overlay**.)*
