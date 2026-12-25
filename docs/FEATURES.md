# TaktLight Feature Overview

TaktLight is an offline-first, Ethernet-native DMX512 lighting controller and show designer built with **Rust (Tauri v2)** and **React/TypeScript**. This document is the complete inventory of implemented capabilities across TaktLight's `44.0 Hz` real-time engine, fixture system, 2D spatial mixer, live busking console, music-synced multi-track timeline, and local automation interfaces.

---

## 1. Real-Time DMX Engine & Multi-Protocol Output

* **Deterministic `44.0 Hz` Rust Engine:** Evaluates all scenes, procedural oscillators, keyframed timelines, live audio/MIDI modifiers, color-space transforms, gamma quantization, and network/serial packet dispatch inside a pure-Rust engine (`taktlight-engine`) running on a dedicated `44.0 Hz` (`22,727 µs`) thread. UI renders, modal dialogs, or file dialogs never stall DMX output.
* **4-Stage Deterministic Signal Pipeline:**
  1. **Evaluation:** Computes 1D oscillators, step chases, 2D spatial shaders, scene envelopes, and timeline clip phase LUTs using `f64` beat/time precision (cast to `f32` only after modulo `1.0` phase wrap) and seeded deterministic hashing.
  2. **Trait-Space Mixing:** Blends active scenes, sequences, timelines, and live overrides in normalized `0.0..1.0` linear sRGB (`f32`) with `HTP` (dimmers), `LTP` (colors/base traits), and `Relative` (`Add`) bipolar modulation, while interpolating multi-stop gradients and color-wheel slots in perceptual **OKLAB**.
  3. **Per-Fixture Calibration & Quantization:** Applies fixture gamma ($\gamma$) **exactly once**, enforces dimmer deadzone clamping (`min_dimmer_dmx`, `max_dimmer_dmx`) while preserving exact `0.0 → DMX 0`, extracts RGBW white channels (`Off`, `Replace`, `Add`), and caps software dimmer strobing at `11 Hz` (minimum 4 frames per 50% duty cycle) on fixtures without hardware `ShutterStrobe` channels.
  4. **Safety & Post-Mix Overrides:** Applies global `Grand Master` and `Blackout`, evaluates Blackout/GM-immune **Hazer / Fogger Safety Lanes**, applies session-only **Channel Park** overrides, and dispatches universe frames to active sinks.
* **Offline-First Operation & Automatic NIC Failover:** Requires zero internet connection, cloud accounts, or telemetry. Automatically falls back to an internal `OfflineSink` when no Ethernet interface is connected and periodically retries NIC reconnection without interrupting local 2D preview or Monitor inspection.
* **Art-Net v4 (`UDP 6454`):**
  * Unicast and Broadcast `ArtDmx` (`0x5000`) per universe with explicit `Net (0..127)`, `SubNet (0..15)`, and `Universe (0..15)` addressing.
  * Unicast-aware multi-universe frame synchronization via `ArtSync` (`0x5200`).
  * Continuous multi-port node discovery via `ArtPoll` / `ArtPollReply`, tracking nodes by IPv4 address and `BindIndex`.
* **sACN / ANSI E1.31 (`UDP 5568`):**
  * Multicast (`239.255.x.x`) and Unicast streaming for universes `1..63999`.
  * Configurable universe priority (`0–200`, default `100`) and non-blocking 3-packet `Stream_Terminated` pacing when stopping output.
* **Optional Native USB-DMX Output (Concurrent with Ethernet):**
  * Supports **ENTTEC DMX USB Pro** (hardware-timed `44 Hz`, including dual-port **Mk2** Port 1 `0x06` & Port 2 `0xCA` over one USB cable) and **Open DMX / FTDI** (`~40 Hz`, `250,000` baud `8N2` BREAK/MAB) simultaneously alongside Art-Net and sACN universes.
  * Serial I/O runs on isolated background worker threads via a wait-free latest-frame `watch` slot so blocking USB writes or cable disconnects never impact `44.0 Hz` engine jitter.
  * Supports portable FTDI/ENTTEC USB serial-number matching (surviving Windows `COMx` renumbering and Windows ↔ Linux transfers), OS port fallback, `2 s` hot-plug auto-reconnect, and machine-local preferred `Auto` adapter selection from the Top Status Bar `USB` badge.
* **Multi-Universe Architecture (`U1`–`U64`):** Independently configure Art-Net, sACN, or USB-DMX per universe with automatic universe creation and configurable cross-universe fixture rollover.
* **Output Safety Controls:** Top-bar `Output` transmission toggle (`TX ON`/`TX OFF`), global `Grand Master` (`0%–100%`), instant `BLACKOUT` (`Shift+B`), and per-channel `Channel Park` overrides.

---

## 2. Fixture Library, OFL Profiles & Patching

* **Native Open Fixture Library (OFL) `.json` Support:** Loads, validates, and expands standard OFL fixture definitions completely offline against compile-time embedded OFL JSON schemas.
* **Built-In Standard Profile & Local User Library:** Ships with the **`RLCV3`** 24-segment RGB LED tube profile (`standard/rlcv3.json`, supporting 1-segment 4-channel wash mode up to 24-segment 73-channel pixel-bar mode) and persists user-authored or imported profiles under `%APPDATA%\TaktLight\fixtures\user\` (Windows) or `~/.config/TaktLight/fixtures/user/` (Linux).
* **In-App Fixture Builder:**
  * Side-by-side Visual Builder and Raw JSON Editor for creating, editing, validating, importing, and exporting custom OFL profiles.
  * Supports 8-bit and 16-bit (`fineChannelAliases`) `Intensity`, `ColorIntensity` (`Red`, `Green`, `Blue`, `White`, `Warm White`, `Cold White`, `Amber`, `Cyan`, `Magenta`, `Yellow`), `ShutterStrobe` (open, closed, variable Hz strobe, random strobe), `WheelSlot` (physical color wheels with perceptual OKLAB slot matching and hysteresis), and custom control/no-function channels.
  * Expands multi-cell pixel bars and LED matrices via `matrix.pixelCount`, `pixelGroups`, and `templateChannels` directly onto individual stage cells.
* **Multi-Universe Patch View:**
  * Visual 512-channel address grid per universe with drag-and-drop placement, click-to-move, ghost footprint previews, batch auto-patching, and live collision detection.
  * Configurable cross-universe rollover (split a fixture across the 512 boundary or move whole to the next fitting block, with cross-protocol warnings).
  * One-click **`Locate / Identify`** override forces the selected fixture to full open white (`100%`) for physical benchtop/rig verification without creating temporary scenes.
* **Per-Fixture Calibration & Behavioral Roles:**
  * Configurable perceptual **Gamma ($\gamma$)** curve (default `2.2`), **Min / Max Dimmer DMX** deadzone clamping (with exact `0.0 → 0` bypass), and **RGBW White Extraction** (`Off`, `Replace`, `Add` with `White Gain` and luminance compensation).
  * Optional **Fixture Roles** (`Wash`, `Pixel Bar`, `Blinder`, `Strobe`) with one-click **Auto-Detect Categories** from OFL metadata to unlock concurrent role-aware lanes in Energy Auto-Pilot and Auto Timeline.
* **Embedded Profiles & Missing-Fixture Recovery:** Automatically embeds custom OFL profiles used in a show inside `.takt.xml` and `.takt.zip` files, and opens a guided recovery modal if a show references an unavailable profile.

---

## 3. 2D Spatial Stage Grid & Grouping

* **Interactive 2D Stage Canvas:**
  * Smooth pan and zoom (`15%` to `1200%`) with dynamically scaled pixel cells and legible cell index numbers when zoomed in.
  * Supports negative stage coordinates, optional snap-to-grid, one-click `Auto-Fit` framing, fixture rotation handles, and marquee multi-selection.
  * Live per-cell RGB and dimmer preview rendered directly from the Rust engine's evaluated DMX frame (accurately reflecting Color Wheel slots, hardware/software strobe gating, and parked channels).
* **Fixture & Partial-Cell Grouping:**
  * Switch between **`Fixtures`** mode (whole fixtures) and **`Cells`** mode (individual pixel cells inside multi-segment bars/matrices) with quick pattern selectors (`1/2`, `1/3`, `1/4`, `Invert`, `Clear`).
  * 1D spatial ordering rules per group: `Linear`, `Reverse`, `Center Out`, `Mirror`, `Odd/Even`, and `Blocks`.
* **Interactive 2D Spatial Shader Gizmos:**
  * Manipulate 2D shaders directly on the stage canvas with draggable, scalable, rotatable bounding boxes plus `Fit`, `Auto-Fit`, and `mirror_x` / `mirror_y` symmetry transforms. Gizmo visibility persists cleanly across workspace layout switches.

---

## 4. Trait-Space Mixer, Palettes & Procedural FX Engine

* **Referenceable Multi-Stop Palettes:**
  * Named `<ColorPalette>` presets edited in the visual **Color Palette Builder** with live OKLAB gradient previews, stop reordering, and multi-stop editing, plus normalized `<DimmerPalette>` presets (`0%–100%`).
  * Updating any palette propagates automatically to every referencing FX block, scene, and timeline clip without manual re-programming.
* **Procedural 1D & 2D Effect Generators:**
  * **Static Trait & Fanning:** Solid washes, dimmer levels, and spatial palette fanning across fixture/cell groups.
  * **1D Curve Oscillators:** `Sine`, `Triangle`, `Saw`, `Square`, and `Pulse` (adjustable duty cycle) with phase offset and `0°–360°` phase spread across cells.
  * **Step Chases:** One-way or bounce pixel runners with configurable active pixel count/ratio and soft fade tails.
  * **2D Spatial Matrix Shaders (Color & Value Mappings):** `Linear Sweep`, `Radial Pulse`, `Angular Pinwheel`, and `Plasma Noise` sampled continuously at each pixel's `(X, Y)` stage coordinate.
  * **Dual Timing Modes:** Lock effect rates to musical tempo (`BPM` / `Beats`) or absolute time (`Hz` / `Seconds`).
* **Layering & Precedence:** Combine independent color, dimmer, and modulation FX blocks cleanly using `HTP` (dimmer), `LTP` (color/base), and `Relative` (`Add`) blend modes.

---

## 5. Scenes, Sequences, Live Busking & Safety Controls

* **Bank-Organized Scenes & Live Snapshots:**
  * Organize scenes into color-coded Studio **Banks** (`Exclusive` within a bank with smooth crossfades, `Overlay` stacking across different banks by priority and trigger order) with per-scene `Fade In` / `Fade Out` envelopes and continuous mid-fade release transitions.
  * **`View → Snapshot Live Output`** captures the currently mixed live DMX look into a new authored scene in one click.
  * **`View → Key Mapping Overlay`** lets you inspect and bind keyboard shortcuts directly on scene tiles (`<KeyBindings>`).
* **Multi-Step Scene Sequences:** Build beat-synced or time-synced playlists of existing scenes supporting `Loop`, `One-Shot`, and `Bounce` playback modes with per-step durations and crossfades.
* **Live Control Busking Console (`Live`):**
  * **Scene Pads with Bank Filter Pills:** Filter pads to `All Banks` or focus any single bank, with live active indicators and one-click `Stop All`.
  * **Switchable Tempo Tap / Sync Tap (`T` hotkey):** `Tempo Tap` calculates live BPM from consecutive taps and aligns phase; `Sync Tap` aligns the downbeat immediately without altering a locked numeric BPM.
  * **Global Speed Master & Momentary Flash/Strobe:** Lock-free `0.25x`, `0.5x`, `1x`, `2x`, `4x`, and `Freeze` beat multipliers plus momentary `Flash / Strobe` applied via `RuntimeControl` (never recompiling `RenderPlan` or dirtying `.takt.xml`).
  * **Per-Group Live Mixer Strips:** Adjust live Dimmer, Hue Shift, Saturation, Strobe toggle/rate, `Full`, `Exclusive Full`, `Flash`, `Exclusive Flash`, and group `Blackout` overrides.
  * **Keyboard Shortcuts Reference (`?`):** Built-in quick-reference modal covering Global, Live Control, and Timeline shortcuts.
* **MIDI Controller Integration (`midir`):**
  * Connect USB-MIDI input/output ports with one-click **MIDI Learn**, bidirectional Note/CC LED feedback, and built-in hardware presets (**Akai APC Mini mk2**, **Novation Launchpad**, **Behringer X-Touch Mini**) automatically wired to the current show's scenes, groups, transport, Auto-Pilot, and Hazer lanes.
  * **8-Bank Paging (`Bank 1–8`) & Fader Soft-Takeover:** Switch pages via UI buttons, keys `1–8` (when the MIDI tab is open), or mapped hardware `MIDI Bank Prev / Next` pads. `MidiSoftTakeoverTracker` (`Pickup ↑/↓`) prevents non-motorized faders from jumping DMX values until the physical fader reaches or crosses the software level.
* **Hazer / Fogger Safety Lanes (`Live → Atmo`, `<HazerLanes>`):**
  * Dedicated atmospheric fixture lanes with explicit **`SAFE` / `ARMED`** interlocks (always booting disarmed at DMX `0`), deterministic **`max_burst_sec`** (`1–60 s`) auto-cutoff timers enforced inside the `44.0 Hz` Rust loop, **`Max DMX`** (`1–255`) venue smoke-detector ceilings, emergency **`E-STOP ALL`**, and strict immunity from global Blackout, Grand Master, Flash/Strobe, and Energy Auto-Pilot.
* **Live Audio-Reactive Engine & Zero-Touch Energy Auto-Pilot (`cpal`):**
  * Captures microphone, line-in, or system audio loopback (Windows WASAPI loopback / Linux PipeWire & PulseAudio `*.monitor` sources) with pre-FFT **Auto-Gain (AGC)** (rolling `12 s` dBFS normalization, digital-silence guard, soft-knee limiter), `dt`-invariant 4-band multi-rate log-spectral-flux onset detection (`30–130 Hz` sub/kick, `130–500 Hz` low-mid, `500–2500 Hz` mid/harmonic, `2500–12000 Hz` high), `6.5 s` tempogram autocorrelation + comb-filter PLL beat tracking, and a `25 ms` WASAPI silence watchdog with automatic device failover reconnect.
  * Direct audio-reactive routing for **Live Beat Sync**, additive **Kick Flash** overlay (with `Reaction` speed and style-adaptive decay), **RMS Dimmer Modulation**, and **Bass/RMS FX Speed Modulation**, with per-machine preferences persisted in `live_io_config.json`.
  * **4-Tier Music Energy Estimator (`Silence`, `Low`, `Medium`, `High`):** Genre-adaptive scoring across beat-driven grooves and beatless orchestral/ambient music (`mid_energy` + `tempo_confidence` shifting), rolling adaptive AGC, instant bass-drop promotion (`drop_triggered`), silence gate, hysteresis deadband, and asymmetric attack/release dwell.
  * **One-Click Zero-Config Auto-Pilot (`AUTO` Top Bar Pill):** Accessible globally from the Top Status Bar or `Live → Auto-Pilot`, automatically enabling live audio + beat sync and running a dedicated `20 Hz` Auto-Pilot decision loop with a **3-tier fallback resolver**:
    1. Explicit Studio Bank roles (`Idle`, `Low`, `Medium`, `High`, `Color`) or curated `<EnergyProfile>` pools.
    2. Heuristic auto-classification of untagged show scenes.
    3. Zero-config procedural `__auto_*` scenes and OKLAB palettes synthesized directly into `RenderPlan` for newly patched rigs.
  * Supports concurrent per-`FixtureRole` lanes (`Wash`, `Pixel Bar`, `Blinder`, `Strobe`), per-field **Auto / Hold / Fixed** phrase-quantized shuffle-bag rotation (`Auto` adapts `8–64` beat FX phrases and ~2× Color phrases to BPM and musical texture), automatic half-time (`0.5x`) scaling above `152 BPM` on breakbeats, beatless fade widening with strobe suppression, isolated `__autopilot_color__` bed layering beneath FX scenes, **Soft Manual Override** (`AUTO · PAUSED` when you manually trigger a scene), manual `Lock Tier` / `Next Scene` / `Next Color` controls, and clean project-switch resets.
* **External Clock & Timecode Sync (`Live → Sync`):**
  * **Ableton Link:** Pure-Rust UDP multicast (`224.76.78.75:20808`) peer discovery and beat-phase lock.
  * **MIDI Clock (`24 PPQN`):** Locks live tempo to incoming `0xF8` clock ticks from DAWs, drum machines, or DJ mixers.
  * **Art-Net Timecode (`ArtTimeCode`, SMPTE):** Slaves the active Timeline playhead to external `24` / `25` / `29.97 DF` / `30 fps` timecode over UDP `6454`.

---

## 6. Multi-Track Audio Timeline, Waveforms & Auto Timeline

* **DAW/NLE Multi-Track Timeline:**
  * Synchronizes lighting clips to `.wav` (16/24-bit PCM, 32-bit float), `.mp3`, `.flac`, `.ogg`, `.m4a`, `.aac`, and `.opus` audio using Web Audio playback locked to the Rust `InterpolatedAudioClock` with configurable per-machine **Latency Offset** (`-500 ms` to `+500 ms`).
  * Supports drag-and-drop placement, non-overlapping NLE overwrite/trim/split, clip duplication (`Alt+Drag`), fade-in/fade-out handles, centered abutting clip crossfades (`transition_in_sec`), time-stretch cycle scaling, zoom-adaptive ruler (`Beats` or `Seconds`), magnetic snapping (beats, transients, clip edges, markers), `84 px` (`1.5x`) default height for Music tracks (`56 px` for Effect/Color/Untyped), and per-track bottom-border drag resizing (`56–196 px`, double-click or right-click reset, persisted in `Track.@height_px`).
  * Opens docked inside Studio with a full-width expanded workspace mode and collapsible right **Timeline Inspector**.
* **DJ-Style Multi-Band Waveforms & Offline Transient Detection:**
  * Streaming 2nd-order Butterworth 3-band crossover extraction (`<250 Hz` Bass, `250 Hz–2.5 kHz` Mid, `>2.5 kHz` Treble) cached in `AudioAnalysisCache` and rendered at 1:1 viewport DPR in **3-Band** layered (Blue/Amber/Frost White, default), **RGB** blended, and classic **Mono** modes (`W` hotkey), with crisp downbeat/bar lines and kick/snare ticks.
  * Streaming radix-2 FFT dual-band spectral-flux detector identifying low-band kicks (`40–140 Hz`) and high-band snares (`1.5–8 kHz`) with adjustable sensitivity, SHA-256 analysis caching, autocorrelation BPM estimation, automatic beat-grid alignment, and one-click **`Kicks`** auto-fill (with cadence and hit-count limits).
  * **Missing-Audio Relinking:** Folder scan with SHA-256 verification when audio files move between machines.
* **Clip Keyframe Automation Drawer (Speed & Dimmer):**
  * Draw per-clip **Speed** (`0.0x` phase freeze to `4.0x` on the lane, up to `8.0x` numeric) and **Dimmer / Opacity** (`0%–100%`, composed with clip fades) curves directly on any clip.
  * Interpolation modes: `Linear`, `Ease In`, `Ease Out`, `Ease In-Out`, and draggable cubic `Bezier` tangent handles, plus built-in one-click curve presets (**Speed:** `Build Up`, `Ease Down`, `Freeze Dip`; **Dimmer:** `Swell`, `Ramp In`, `Duck Mid`) and clip-local keyframe slicing on trim/split.
  * Precomputes deterministic cumulative phase lookup tables (`CompiledClipPhaseLut`, $\phi(t) = \int_0^t s(\tau)\,d\tau$) during `RenderPlan` compilation so decelerations and timeline scrubbing never reverse phase or jump, across 1D FX, Step Chases, 2D Spatial Shaders, and Scene Sequences.
  * Renders mini curve overlays directly on timeline clips, adapts X-axis units to `Beats` or `Seconds`, and displays a live `60 fps` playhead inside the curve canvas.
* **A/B Loop Regions & Unified Section Markers:**
  * Persisted A/B loop brackets (`I` / `O` shortcuts or draggable ruler handles) to rehearse specific drops or transitions continuously.
  * Persisted color-coded section markers across 11 unified musical categories (`Intro`, `Verse`, `Pre-Chorus`, `Chorus`, `Build`, `Fill / Riser`, `Drop`, `Breakdown`, `Bridge`, `Solo`, `Outro`) with snap targets, automatic sync with Auto Timeline zones, and keyboard navigation (`M` to add, `[` / `]` to jump).
* **Auto Timeline (Offline Whole-Track Energy Analysis & Lightshow Generation):**
  * **Analyze:** Computes whole-track global p5/p95 normalized energy, downbeat phase, and phrase offset (`audio/track_energy.rs`) with zero-phase smoothing and FIFO caching, rendering the energy polyline and 4-tier color ribbon over the audio waveform.
  * **Verify Beat Grid (Timeline Inspector):** Adjust BPM (`×0.5` / `×2`), shift downbeats (`−1` / `+1 beat`), fine-nudge offset (`−10` / `+10 ms`), and sync the `TempoMap` with low-confidence warnings.
  * **Detect & Author Zones:** Segment songs automatically using **Electronic** (`Intro`, `Build`, `Drop`, `Breakdown`, `Outro`) or **Song / Band** (`Intro`, `Verse`, `Pre-Chorus`, `Chorus`, `Bridge`, `Outro`) vocabulary, or author manually across all 11 section categories on the always-visible `ENERGY` strip: hover any 4-beat bar and click **`+`** to create or punch in a zone, pick section/tier in the anchored Quick-Picker popover, drag free edges or shared seams on the beat grid, or delete zones while preserving gaps. Persisted in `.takt.xml` (`<AutoTimeline vocabulary="...">` / `<Zone>`) with automatic `auto_mk_*` marker sync.
  * **Generate & Re-Roll:** Deterministically bakes editable `ref_scene` clips onto Color underlay tracks (`TrackType::Color` with per-fixture dimmer stripping so static colors never clamp HTP dimmer chases), generic or per-role FX tracks (`Wash`, `PixelBar`, `Blinder`, `Strobe`), section-aware Speed/Dimmer curves, section markers, optional kick/snare accents with configurable **Accent Density**, and abutting riser-to-payoff **Drop Hits**. Supports Energy Profile selection, deterministic **Seed** re-rolling, tier exclusion (e.g., excluding `Silence`), `Full Track` vs. `Loop Region` scope, `Replace generated` vs. `New tracks` mode, Tier 3 starter scene materialization (`at_*`), and single-step atomic Undo (`ShowCommand::Batch`).

---

## 7. DMX Monitor, Diagnostics & Project Persistence

* **DMX Monitor & Channel Park (`Monitor`):**
  * Live 512-channel universe table displaying channel values in `DEC` (`0–255`), `HEX` (`00–FF`), or `PCT` (`0–100%`) alongside owning fixture name and channel function.
  * Session-only **Channel Park** overrides that take precedence over all scenes, timelines, Grand Master, and Blackout (ideal for house lights, work lights, or fixture testing), with one-click `Clear All Parked`.
  * Real-time microsecond **Frame Timing Jitter Histogram** (`mean`, `p99`, `max`, `dropped frames`) confirming `< 500 µs` p99 stability, plus discovered `ArtPollReply` nodes and `NET ERR` / `USB ERR` banners.
* **Versioned `.takt.xml` Project Format (`v1.4`):**
  * Human-readable, diff-friendly XML show format storing universes (Art-Net, sACN, and USB-DMX bindings in `v1.4`), palettes, patch, calibration, fixture roles, groups, FX library, scenes, sequences, timelines, keyframe automation curves, loop regions, markers, Auto Timeline zones/settings, custom track heights, bank colors, key bindings, group mixer strips, MIDI mappings (`<MidiMappings>`), Hazer safety lanes (`<HazerLanes>`), Energy Auto-Pilot profiles (`<EnergyProfiles>`), and embedded custom OFL fixtures.
  * Automatic backward-compatible migration of older show files (`v0.9` through `v1.3` → `v1.4`) and read-only safety protection when opening files from newer schema versions.
* **Undo/Redo, Autosave & Crash Recovery:**
  * Reversible command-based Undo/Redo (`Ctrl+Z` / `Ctrl+Y`) with gesture coalescing for continuous slider and drag edits.
  * Automatic `.autosave` snapshots every 20 revisions or 60 seconds with startup crash-recovery banner, unsaved-changes close guard, and recent projects list.
  * Rolling production log file (`taktlight.log`, `2 MiB` rotation), Rust panic hook, React `ErrorBoundary`, and global UI error reporting.

---

## 8. Automation, Local API, MCP & Portable Show Bundles

* **Opt-In Localhost HTTP / WebSocket API (`127.0.0.1`):**
  * Disabled by default for venue network safety; configurable port (`1024–65535`, default `8765`) and optional **Bearer Token** authentication persisted per machine in `live_io_config.json`.
  * **Live Runtime Surface (`/api/v1/runtime/*`):** Trigger/release scenes, toggle blackout and DMX output, set Grand Master, BPM, Tempo/Sync Tap, Speed Master multiplier/freeze, Flash/Strobe, group dimmers, Channel Park, timeline transport, Energy Auto-Pilot, MIDI banks/soft-takeover, Hazer safety lane arming/levels/bursts/E-Stop, and USB-DMX scanning/preferred device selection — all lock-free via `RuntimeControl`.
  * **Show Authoring Surface (`/api/v1/show/*`, `/api/v1/fixtures/*`):** Configure Art-Net/sACN/USB-DMX universes, batch-patch fixtures with 2D layouts (`row`, `grid`, `arc`, `auto`), manage groups, palettes, FX blocks, scenes, timelines, beat/transient-snapped clips, OFL `.json` profiles, MIDI presets, Hazer lanes, `.takt.zip` bundles, and Undo/Redo via the same validated `ShowCommand` pipeline used by the UI, with automatic live UI sync.
  * **Bidirectional WebSocket Stream (`/api/v1/ws`):** Broadcasts `hello`, `show_updated`, `runtime_updated`, and `fixtures_updated` events and accepts low-latency live runtime JSON commands.
  * **Self-Documenting OpenAPI 3.1 & Offline Explorer:** Serves `/openapi.json`, Draft 2020-12 JSON Schemas (`/api/v1/schemas/ws-events.json`, `/api/v1/schemas/error.json`), and a zero-CDN interactive local API explorer (`/docs`).
* **MCP Server for AI-Assisted Show Authoring:**
  * Exposes **22 validated JSON-Schema tools** (covering universes, USB-DMX discovery/preference, fixture grid patching, groups, color harmony & dimmer palettes, FX blocks, scenes, audio analysis, timelines, beat/transient-snapped clip placement, OFL validation/saving, live runtime control, Hazer safety lanes, MIDI hardware presets, Undo/Redo, and `.takt.zip` bundle export) and **8 read-only `taktlight://` inspection resources**.
  * Supports built-in **Streamable HTTP** (`POST /mcp`) and a standalone zero-bloat **stdio wrapper binary** (`taktlight-mcp`) restricted strictly to loopback connections.
  * Generates ready-to-paste client configs inside `View → Automation & API...` and `GET /api/v1/mcp/configs` for Claude Desktop, Cursor, Antigravity, and generic stdio/HTTP MCP hosts.
* **Portable Show Bundles (`.takt.zip`):**
  * Packages `show.takt.xml`, referenced custom user OFL `.json` fixture profiles (`fixtures/`), deduplicated timeline audio tracks (`audio/`), and a SHA-256 `manifest.json` into one transferable archive (`File → Export Bundle / Import Bundle`).
  * Enforces zip-slip / path-traversal rejection, validates every SHA-256 digest and OFL schema on import, extracts verified audio assets, and loads the imported show as a single undoable transaction.

---

## 9. Linux Desktop, Audio & CI/CD Parity

* **Native Windows & Linux Packaging:**
  * Windows builds (`build-release.bat`) produce standalone `taktlight-app.exe`, `taktlight-mcp.exe`, and NSIS installer; Linux builds (`scripts/build-linux-release.sh`) produce `.deb`, `AppImage`, `taktlight-mcp-linux-x64`, and `SHA256SUMS-linux.txt`.
  * Automated multi-platform CI (`.github/workflows/ci.yml`) and combined Windows + Linux release publishing (`.github/workflows/release.yml`).
* **PipeWire / PulseAudio Loopback Parity (`audio/live.rs`):** Detects Linux monitor/loopback sources (`*.monitor`, `Monitor of ...`, `Loopback`, `snd_aloop`) across ALSA and `pactl`, prioritizing monitor bridges automatically when System Loopback mode is active.
* **Linux `44 Hz` Thread Priority Guard (`engine/runner.rs`):** `LinuxRealtimeGuard` requests `SCHED_FIFO` (priority 20) when `CAP_SYS_NICE` / `rtprio` permits, falls back to `setpriority(-10)` nice boost, and degrades cleanly to normal scheduling on unprivileged desktop sessions without failing startup.

---

## 10. Documentation, Starter Shows, In-App Help & Brand Identity

* **User Manual & Task-Oriented How-To Guides (`docs/`):** Published as a searchable GitHub Pages documentation site (`mkdocs.yml`, AGE Design System dark/light CSS) covering Quickstart, Workspace Reference, Starter Shows, Hardware & Network Recipes, Show Programming Workflows, API & MCP Automation, and Troubleshooting & FAQ.
* **Curated Starter Show Library (`examples/`):** Ready-to-run, hardware-free `.takt.xml` projects (`starter_wash_rig.takt.xml`, `pixel_bar_fx_showcase.takt.xml`, `autopilot_club_rig.takt.xml`, `timeline_automation_demo.takt.xml`, `live_control_demo.takt.xml`) using only the built-in `RLCV3` profile and verified in `cargo test -p taktlight-engine`.
* **Contextual In-App Help & Read-Only Release Check:**
  * Top Status Bar **Help** menu plus contextual `<HelpLink>` buttons across every workspace, backed by offline `HelpTooltip` popovers, an allowlisted `open_docs_url` Tauri IPC command, and automated Vitest docs-anchor tests.
  * **Read-Only GitHub Release Check (`Help → Check for New Releases...`):** Non-blocking startup check (enabled by default, completely silent when offline) that compares against GitHub's latest release metadata and opens the verified `https://github.com/nksb92/TaktLight/releases/` page without downloading or executing binaries.
* **Brand Identity & Multi-Target Icons:** Segmented **"T."** LED-bar vector brand identity (`docs/assets/brand/`), multi-resolution Windows `.ico` / Linux `.png` desktop icons (`src-tauri/icons/`), splashscreen branding, and in-app `<TaktLightLogo />`.
