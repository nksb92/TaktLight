# TaktLight Feature Overview

TaktLight is an offline-first, Ethernet-native DMX512 lighting controller and show designer built with Rust (Tauri v2) and React/TypeScript. This document lists the implemented capabilities of the software across its real-time engine, fixture system, spatial mixer, live busking workspace, and music-synced timeline.

---

## 1. Real-Time DMX Engine & Network Output

* **Deterministic 44 Hz Rust Engine:** Runs the entire frame evaluation, mixing, quantization, and packet transmission loop in Rust, decoupled from the UI thread so visual stalls never interrupt DMX output.
* **Offline-First Operation:** Works with zero cloud or internet dependencies. Automatically falls back to an internal offline sink when a network interface is unavailable, and periodically retries NIC reconnection.
* **Art-Net v4 (`UDP 6454`):**
  * Supports both Unicast and Broadcast `ArtDmx` output per universe.
  * Supports unicast-aware multi-universe synchronization via `ArtSync`.
  * Performs continuous multi-port node discovery via `ArtPoll` and `ArtPollReply`, tracking nodes by IP address and `BindIndex`.
  * Supports **Art-Net 4 RDM** (`ArtTodRequest` `0x8000`, `ArtTodData` `0x8100`, `ArtRdm` `0x8300` carrying ANSI E1.20 RDM payloads) for discovering RDM responders behind Art-Net nodes and remotely configuring DMX start address, operating personality, and Identify mode (rate-limited inside the 44 Hz loop).
* **sACN / ANSI E1.31 (`UDP 5568`):**
  * Supports Multicast (`239.255.x.x`) and Unicast streaming.
  * Supports configurable universe priority and non-blocking 3-packet `Stream_Terminated` pacing when stopping output.
* **Optional Native USB-DMX Output:**
  * Supports **ENTTEC DMX USB Pro** (including dual-port **Mk2** Port 1 `0x06` & Port 2 `0xCA`) and **Open DMX / FTDI** (`250,000` baud `8N2` BREAK/MAB) concurrently with Art-Net and sACN universes.
  * Runs serial I/O on dedicated background worker threads via a wait-free latest-frame `watch` slot so blocking USB writes or cable disconnects never disturb the `44 Hz` real-time loop.
  * Supports portable USB serial-number matching, `2 s` hot-plug auto-reconnect, and machine-local preferred Auto dongle selection.
* **Multi-Universe Architecture:** Supports multiple independently configured universes (Art-Net, sACN, or USB-DMX per universe) with automatic universe creation and cross-universe fixture rollover.
* **Output Safety Modes:** Supports `Live`, `Edit Preview`, and `Blind` studio output modes, plus global `Grand Master` and instant `Blackout` controls.

---

## 2. Fixture Library, OFL Profiles & Patching

* **Native Open Fixture Library (OFL) `.json` Support:** Loads, validates, and expands standard OFL fixture definitions offline using JSON Schema validation.
* **Built-In Standard Profile & User Library:** Ships with the `RLCV3` 24-segment RGB LED tube profile (supporting 1 to 24 segment modes up to 73 channels) and persists user-authored or imported profiles locally.
* **In-App Fixture Builder:**
  * Visual editor and raw JSON editor for creating, modifying, validating, importing, and exporting custom OFL profiles.
  * Supports 8-bit and 16-bit (`fine`) `Intensity`, `Pan`, `Tilt`, `ColorIntensity` (`Red`, `Green`, `Blue`, `White`, `Warm White`, `Cold White`, `Amber`, `Lime`, `UV`, and subtractive `Cyan`, `Magenta`, `Yellow`), `ShutterStrobe` (open, closed, variable Hz strobe, random strobe), `WheelSlot` (color wheels with Oklab color matching), Beam & Optical traits (`Zoom`, `Focus`, `Iris`, `Frost`, `Gobo Wheel` + `Gobo Rotation`, `Prism` + `Prism Rotation`), and custom control channels.
  * Supports multi-cell pixel bars and LED matrices via `matrix.pixelCount`, `pixelGroups`, and `templateChannels`.
* **Dual-Universe Patch View:**
  * Visual 512-channel address grid with drag-and-drop placement, click-to-move, ghost footprint previews, batch auto-patching, and collision detection.
  * Configurable cross-universe rollover (split a fixture across universe boundaries or move it whole to the next fitting block, with cross-protocol warnings).
  * One-click fixture `Locate / Identify` override (forces a target fixture to open white for benchtop verification).
* **Per-Fixture Calibration & Stage Bounds:**
  * Configurable perceptual gamma curve (default `2.2`).
  * Dimmer deadzone clamping (`min_dimmer_dmx`, `max_dimmer_dmx`) with exact zero preservation.
  * Configurable RGBW white-channel extraction (`Off`, `Replace`, `Add`) with luminance compensation and `white_gain`, extended `Amber`/`Lime`/`UV` emitter extraction, subtractive `CMY` mixing, and automatic **Virtual Dimmer** scaling on fixtures lacking a hardware master dimmer channel.
  * Per-fixture `<StageBounds>` (`pan_invert`, `tilt_invert`, `pan_tilt_swap`, `pan_min`/`pan_max`, `tilt_min`/`tilt_max`) evaluated in `f64` precision prior to 16-bit Pan/Tilt quantization.
* **Missing-Fixture Recovery & Embedded Profiles:** Embeds used custom fixture profiles inside `.takt.xml` show files and surfaces a recovery dialog if a show references a missing profile.

---

## 3. 2D Spatial Stage Grid & Grouping

* **Interactive 2D Stage Canvas:**
  * Pan and zoom from `15%` to `1200%` with dynamically scaled cell squares and cell index labels so individual pixel numbers remain legible up close.
  * Supports negative coordinates, optional grid snapping, auto-fit framing, fixture rotation handles, and marquee multi-selection.
  * Displays live per-cell RGB and dimmer preview directly from the evaluated DMX frame (reflecting Color Wheels, hardware/software strobe gating, and parked channels).
* **Fixture & Partial-Cell Grouping:**
  * Supports selecting full fixtures or individual pixel cells (`Fixtures` and `Cells` modes) plus pattern selection (`1/2`, `1/3`, `1/4`, `Invert`, `Clear`).
  * Supports 1D spatial ordering rules (`Linear`, `Reverse`, `Center Out`, `Mirror`, `Odd/Even`, `Blocks`).
  * Supports interactive 2D spatial shader gizmos (`Fit`, `Auto-Fit`, drag, scale, and rotate directly on the canvas) with persisted visibility across workspace layout switches.

---

## 4. Trait-Space Mixer & Procedural FX Engine

* **Normalized Float Trait-Space Mixer (`f32`):**
  * Blends active timelines, scenes, sequences, and live overrides in normalized `0.0..1.0` linear space before hardware quantization.
  * Supports `HTP` (Highest Takes Precedence) for dimmers, `LTP` (Latest Takes Precedence) crossfades for colors and base traits, and `Relative` (`Add`) bipolar modulation for layered FX.
  * Uses Oklab perceptual color space for smooth multi-stop gradients and nearest-slot color wheel matching with hysteresis.
  * Automatically applies a software strobe fallback (capped safely at `11 Hz` for 44 Hz DMX) on fixtures lacking a hardware shutter channel.
* **Referenceable Palettes:**
  * Named multi-stop `<ColorPalette>`, `<DimmerPalette>`, `<PositionPalette>` (16-bit Pan/Tilt), and `<BeamPalette>` (Zoom, Focus, Iris, Gobo, Gobo Rotation, Prism, Prism Rotation, Frost) presets with visual palette controls.
  * Editing a palette propagates automatically across all referencing scenes, FX blocks, and timeline clips.
* **Procedural 1D & 2D Effect Generators:**
  * **Static & Fanning:** Solid colors, dimmer levels, and spatial gradients across fixture groups.
  * **1D Curve Oscillators:** `Sine`, `Triangle`, `Saw`, `Square`, and `Pulse` (configurable duty cycle) with phase offset and `0° to 360°` phase spread across cells.
  * **Step Chases:** One-way or bounce pixel chases with configurable active pixel count/ratio and soft fade tails.
  * **2D Spatial Matrix Shaders (Color Mappings & Value Mappings):** `Linear Sweep`, `Radial Pulse`, `Angular Pinwheel`, and `Plasma Noise` evaluated at each cell's 2D `(X, Y)` canvas coordinate.
  * **2D Moving Head Motion Oscillators (`<Motion2D>`):** Procedural `Circle`, `Figure-8`, and `Lissajous` (`ratio_x`, `ratio_y`, `phase_deg`) Pan/Tilt motion generators with `0° to 360°` group phase spread, paired with the live **2D XY Pad** in **Live → Moving Heads**.
  * **Dual Timing Modes:** Driven by absolute time (`Hz` / `Seconds`) or musical tempo (`BPM` / `Beats`).

---

## 5. Scenes, Scene Sequences & Live Busking

* **Bank-Organized Scenes:**
  * Organizes scenes into color-coded banks with mutually exclusive bank playback or overlay stacking by priority and trigger order.
  * Per-scene fade-in and fade-out envelopes with continuous mid-fade release transitions.
* **Scene Sequences:** Multi-step scene playlists supporting `Loop`, `One-Shot`, and `Bounce` playback modes, per-step duration in beats or seconds, and crossfade transitions.
* **Live Busking Controls & Live Control Console:**
  * Per-group live mixer strips with Dimmer, Hue Shift, Saturation, Strobe toggle/rate, `Full`, `Exclusive Full`, `Flash`, `Exclusive Flash`, and `Blackout` overrides.
  * Switchable **Tempo Tap / Sync Tap** beat control: phase-continuous `Tempo Tap` calculates BPM and aligns phase, while `Sync Tap` aligns downbeat phase immediately without altering a locked numeric BPM.
  * Global **Speed Master** multipliers (`0.25x`, `0.5x`, `1x`, `2x`, `4x`, and `Freeze`) and momentary `Flash / Strobe` override applied via `RuntimeControl` without recompiling `RenderPlan`.
  * Customizable keyboard bindings (`KeyBindings`) for triggering scenes and busking actions.
* **MIDI Controller Integration (`midir`):**
  * USB-MIDI input/output port connection with one-click **MIDI Learn**, outgoing Note/CC LED feedback, and built-in hardware presets (**Akai APC Mini mk2**, **Novation Launchpad**, **Behringer X-Touch Mini**) dynamically wired to the show's scenes, groups, and hazer lanes.
  * **Multi-Bank Pages (`Bank 1–8`) & Fader Soft-Takeover:** Switch controller pages via UI buttons, keys `1–8`, or hardware `MIDI Bank Prev/Next` pads while `MidiSoftTakeoverTracker` prevents non-motorized fader jumps until physical pickup/crossing.
* **Hazer / Fogger Safety Lanes (`<HazerLanes>`):**
  * Dedicated atmospheric fixture lanes (`Live -> Atmo`) with explicit `SAFE` / `ARMED` interlocks, deterministic `max_burst_sec` auto-cutoff timers enforced inside the 44 Hz Rust loop, `max_output_dmx` safety ceilings, emergency `E-STOP ALL`, and immunity from global Blackout, Grand Master, Flash/Strobe, and Energy Auto-Pilot.
* **Live Audio-Reactive Engine & Zero-Touch Energy Auto-Pilot (`cpal`):**
  * Real-time line-in, microphone, or Windows WASAPI loopback audio capture with automatic pre-FFT Auto-Gain (rolling 12 s dBFS normalization with digital-silence guard and soft-knee limiting), `dt`-invariant 4-band multi-rate log-spectral-flux detection (4:1 decimated `30–130 Hz` sub/kick, `130–500 Hz` low-mid, `500–2500 Hz` mid/harmonic, `2500–12000 Hz` high) using rolling median/`p90` crest-normalized thresholds and tempo-bounded refractory cooldowns, a 6.5 s tempogram autocorrelation + comb-filter phase tracker driving smooth PLL beat sync, and a 25 ms WASAPI loopback silence watchdog + device failover reconnect.
  * Direct reactive routing for Live Beat Sync, additive Kick Flash overlay (with `reaction_speed` + style-adaptive decay), RMS Dimmer Modulation, and Bass/RMS FX Speed Modulation, with persisted per-machine audio device, loopback, gain/auto-gain, sensitivity, reaction speed, and beat-sync preferences restored automatically on startup.
  * **4-Tier Music Energy Estimator (`Silence`, `Low`, `Medium`, `High`):** Computes a genre-adaptive composite energy score across beat-driven grooves and beatless orchestral/ambient swells (`mid_energy` + `tempo_confidence` weight shifting), rolling adaptive auto-leveling (AGC), instant bass-drop promotion (`drop_triggered`), silence gate, hysteresis deadband, and asymmetric attack/release dwell.
  * **One-Click Zero-Config Auto-Pilot (`AUTO` Top Bar Pill):** Accessible globally from the Top Status Bar (`AUTO`) and the Live Control workspace with automatic live-audio + beat-sync activation, a dedicated 20 Hz background Auto-Pilot tick loop, and a 3-tier fallback resolver (explicit Studio bank roles → heuristic auto-classification of untagged scenes → non-persisted procedural `__auto_*` rig scenes/palettes compiled directly into `RenderPlan`). Supports optional per-fixture behavioral categories (`Wash`, `Pixel Bar`, `Blinder`, `Strobe`, with one-click OFL Auto-Detect in Patch View) that drive concurrent role-specific Auto-Pilot lanes while preserving identical global fallback for unassigned fixtures, per-field **Auto / Hold / Fixed** phrase-quantized shuffle-bag rotation (defaulting `Low`/`Med`/`High` to musical BPM- and texture-adaptive **Auto** phrase lengths shared with Auto Timeline, and `Idle` to **Hold**), automatic half-time (`0.5x`) scaling above `152 BPM` on breakbeats, beatless fade widening with strobe exclusion, OKLAB mood-weighted palette selection, isolated `__autopilot_color__` bed layering underneath `__autopilot__` FX scenes, reversible Undo/Redo bank role assignment, and clean project-switch resets.
* **External Clock & Timecode Sync:**
  * Supports **Ableton Link** (pure-Rust UDP multicast peer discovery and beat-phase sync), **MIDI Clock (24 PPQN)**, and **Art-Net Timecode (`ArtTimeCode`, SMPTE)** lock.

---

## 6. Multi-Track Audio Timeline & Keyframe Automation

* **DAW/NLE Multi-Track Timeline:**
  * Synchronizes multi-track lighting clips to audio files (`.wav` 16/24-bit PCM and 32-bit float, `.mp3`, `.flac`, `.ogg`, `.m4a`, `.aac`, `.opus`) using Web Audio playback locked to the Rust `InterpolatedAudioClock` with configurable latency offset (`-500 ms` to `+500 ms`).
  * Supports drag-and-drop placement, non-overlapping NLE overwrite/trim/split, clip duplication, fade-in/fade-out handles, time-stretch cycle scaling, zoom-adaptive ruler (`Beats` or `Seconds`), magnetic snapping to beats, transients, clip edges, and markers, `1.5x` (`84 px`) default height for Music tracks (`56 px` for Effect/Color/Untyped), and per-track bottom-border drag resizing (`56–196 px`, double-click or context-menu reset, persisted in `Track.@height_px`).
  * Opens docked by default with an expandable full-width workspace mode and a collapsible right properties inspector.
* **Offline Audio Analysis & Transient Detection:**
  * Streaming radix-2 FFT dual-band spectral-flux detector identifying low-band kicks (`40 to 140 Hz`) and high-band snares (`1.5 to 8 kHz`) with adjustable sensitivity and SHA-256 analysis caching.
  * Autocorrelation BPM estimation and automatic beat-grid phase alignment.
  * **DJ-Style Multi-Band Waveforms:** Streaming 2nd-order Butterworth 3-band crossover extraction (`<250 Hz` Low, `250 Hz–2.5 kHz` Mid, `>2.5 kHz` High) cached in `AudioAnalysisCache` with layered **3-Band** (Blue/Amber/Frost White, default), **RGB** blended, and classic **Mono** canvas modes (`W` hotkey) plus high-contrast beat/bar grid lines and kick/snare tick overlays (`Kicks` auto-fill with cadence and hit-count limits).
  * Missing-audio relinking with folder scanning and SHA-256 verification.
* **Clip Keyframe Automation (Speed & Dimmer):**
  * Dedicated timeline Curve Editor drawer supporting both **Speed** (`0.0x` phase freeze to `4.0x` on the lane, up to `8.0x` numeric) and **Dimmer / Opacity** (`0% to 100%`, composed with clip fades).
  * Supports `Linear`, `Ease In`, `Ease Out`, `Ease In-Out`, and draggable cubic `Bezier` tangent handles, plus quick curve presets and clip-local keyframe slicing on trim/split.
  * Precomputes deterministic cumulative phase lookup tables (`CompiledClipPhaseLut`) during `RenderPlan` compilation so speed ramps and decelerations never reverse phase or jump while scrubbing, applying across 1D FX, Step Chases, 2D Color Mappings, and Scene Sequences.
  * Displays mini curve previews directly on timeline clips, adapts X-axis units to `Beats` or `Seconds`, and renders a live 60 fps playhead indicator inside the curve canvas.
* **A/B Loop Regions & Section Markers:**
  * Persisted A/B loop brackets (`I` / `O` shortcuts or draggable ruler handles) that override full-timeline looping to rehearse specific drops or transitions continuously.
  * Persisted color-coded section markers across 11 unified musical categories (`Intro`, `Verse`, `Pre-Chorus`, `Chorus`, `Build`, `Fill / Riser`, `Drop`, `Breakdown`, `Bridge`, `Solo`, `Outro`) with snap targets, automatic sync with Auto Timeline energy zones, and keyboard navigation (`M` to add, `[` / `]` to jump).
* **Auto Timeline (Offline Energy Analysis & Automated Lightshow Generation):**
  * **Analyze:** Runs whole-track offline energy, downbeat, and phrase-offset analysis (`audio/track_energy.rs`) over the selected music clip with global p5/p95 normalization, zero-phase smoothing, and FIFO-cached results, displaying an energy polyline and 4-tier color ribbon directly over the clip waveform.
  * **Verify Beat Grid:** Pre-generation BPM scaling (`×0.5` / `×2`), downbeat shift (`−1/+1 beat`), fine nudge (`−10/+10 ms`), and multi-point `TempoMap` sync with low-confidence warnings.
  * **Detect & Edit Zones:** Automatically segments the song into bar-snapped structural zones using either **Electronic** (`Intro`, `Build`, `Drop`, `Breakdown`, `Outro`) or **Song / Band** (`Intro`, `Verse`, `Pre-Chorus`, `Chorus`, `Bridge`, `Outro`) vocabulary, plus full manual authoring across all 11 categories (`Intro`, `Verse`, `Pre-Chorus`, `Chorus`, `Build`, `Fill / Riser`, `Drop`, `Breakdown`, `Bridge`, `Solo`, `Outro`). An always-visible `ENERGY` zone strip supports 4-beat hover `+` creation and punch-in splitting, an anchored Section/Tier Quick-Picker popover, free-edge and shared-seam beat-snapped resizing, gap-preserving deletion, automatic `auto_mk_*` ruler marker synchronization, and `.takt.xml` v1.3 persistence (`<AutoTimeline vocabulary="...">` / `<Zone>`).
  * **Generate & Re-Roll:** Deterministically bakes editable `ref_scene` clips onto Color underlay tracks (`TrackType::Color` with per-fixture dimmer stripping), generic and per-role FX tracks (`Wash`, `PixelBar`, `Blinder`, `Strobe`), section-aware Speed/Dimmer automation curves (including `Pre-Chorus`, `Fill / Riser`, and `Bridge`), section markers, and optional kick/snare accents and abutting riser-to-payoff impact hits (`Build`/`Pre-Chorus`/`Fill` into `Drop`/`Chorus`/`Solo`). Supports deterministic seed re-rolling, tier exclusion, Full Track vs. A/B Loop Region scope, Replace vs. New Tracks (Take N) mode, Tier 3 starter scene materialization (`at_*`), and single-step atomic Undo (`ShowCommand::Batch`).

---

## 7. DMX Monitor, Diagnostics & Project Persistence

* **DMX Monitor & Channel Park:**
  * Live 512-channel byte table per universe displaying values in `DEC`, `HEX`, or `PCT` along with fixture/channel ownership.
  * Session-only `Channel Park` overrides that take precedence over all scenes, timelines, and blackout.
  * Real-time microsecond frame-time jitter histogram (mean, p99, max, dropped frames) and network error diagnostics.
* **Versioned `.takt.xml` Project Format (v1.5):**
  * Human-readable XML show format storing network outputs (Art-Net, sACN, USB-DMX), palettes (`<ColorPalette>`, `<DimmerPalette>`, `<PositionPalette>`, `<BeamPalette>`), patch (including `<StageBounds>`), groups, FX library (including `<Motion2D>`), scenes, timelines, automation curves, loop regions, markers, Auto Timeline zones/settings, bank colors, key bindings, group mixer strips, MIDI mappings (`<MidiMappings>`), Energy Auto-Pilot profiles (`<EnergyProfiles>`), hazer safety lanes (`<HazerLanes>`), and embedded custom fixtures.
  * Backward-compatible migration of older show versions (`v0.9` through `v1.4` to `v1.5`) and read-only protection when opening files from newer schema versions.
* **Undo/Redo, Autosave & Crash Recovery:**
  * Full command-based Undo/Redo history with gesture coalescing for continuous slider and drag edits.
  * Automatic `.autosave` snapshots every 20 revisions or 60 seconds with startup crash recovery, unsaved-changes close guard, and recent projects list.
  * Rolling production log file (`taktlight.log`), Rust panic hook, React error boundary, and global UI error reporting.

---

## 8. Automation, Local API, MCP & Portable Show Bundles

* **Opt-In Localhost HTTP / WebSocket API (`127.0.0.1`):**
  * Disabled by default for venue network safety; configurable port (`1024..65535`, default `8765`) and optional Bearer token authentication persisted per machine in `live_io_config.json`.
  * **Live Runtime Control Surface (`/api/v1/runtime/*`):** Trigger/release scenes, toggle blackout and DMX output, adjust Grand Master, set BPM, trigger Tempo/Sync Tap, control Speed Master multiplier/freeze, flash/strobe, group dimmers, Channel Park, timeline transport, and Energy Auto-Pilot via `RuntimeControl` without dirtying `.takt.xml` or interrupting the 44 Hz DMX engine.
  * **Show Authoring Control Surface (`/api/v1/show/*`, `/api/v1/fixtures/*`):** Configure universes, batch-patch fixtures with 2D stage layouts (`row`, `grid`, `arc`, `auto`), manage groups, palettes, FX blocks, scenes, timelines, beat/transient-snapped timeline clips, custom OFL `.json` profiles, and Undo/Redo through the same validated `ShowCommand` pipeline used by the UI, with automatic live UI resynchronization.
  * **Bidirectional WebSocket Stream (`/api/v1/ws`):** Broadcasts versioned `hello`, `show_updated`, `runtime_updated`, and `fixtures_updated` events and accepts low-latency live runtime JSON commands.
  * **Self-Documenting OpenAPI 3.1 & Offline Explorer:** Serves an OpenAPI 3.1.0 specification (`/openapi.json`), Draft 2020-12 JSON Schemas for WebSocket events (`/api/v1/schemas/ws-events.json`) and error envelopes (`/api/v1/schemas/error.json`), and a zero-CDN interactive local API explorer (`/docs`).
* **MCP Server for AI-Assisted Show Authoring:**
  * Exposes 25 validated JSON-Schema tools (`patch_fixture_grid`, `configure_universe`, `create_color_palette`, `create_dimmer_palette`, `upsert_position_palette`, `upsert_beam_palette`, `update_fixture_stage_bounds`, `set_live_position_and_beam`, `rdm_manage`, `upsert_fx_block`, `upsert_scene`, `analyze_timeline_audio`, `place_timeline_clips`, `validate_ofl_fixture`, `save_ofl_fixture`, `control_runtime`, `upsert_hazer_lane`, `apply_midi_preset`, `undo_show`/`redo_show`, `export_show_bundle`, and USB-DMX tools) and 8 read-only `taktlight://` inspection resources.
  * Supports both built-in **Streamable HTTP** (`POST /mcp`) and a standalone zero-bloat **stdio wrapper binary** (`taktlight-mcp`) restricted strictly to loopback connections.
  * Generates copy-paste client configurations inside `View -> Automation & API...` and `GET /api/v1/mcp/configs` for Claude Desktop, Cursor, Antigravity, and generic stdio/HTTP MCP hosts.
* **Portable Show Bundles (`.takt.zip`):**
  * Packages `show.takt.xml`, referenced custom user OFL `.json` fixture profiles (`fixtures/`), deduplicated timeline audio tracks (`audio/`), and a SHA-256 `manifest.json` into a single transferable archive (`File -> Export Bundle / Import Bundle`).
  * Verifies every archive entry path (blocking path traversal / zip-slip), validates every SHA-256 digest and OFL schema on import, extracts verified audio assets, and loads the imported show as a single undoable transaction.

---

## 9. Linux Desktop, Audio & CI/CD Parity

* **Native Linux Packaging (`.deb` & `AppImage`):**
  * Configured Tauri v2 Linux desktop metadata (`category: Music`, `.deb` sound section, `AppImage` bundling) and local Linux release builder (`scripts/build-linux-release.sh`) producing `.deb`, `.AppImage`, `taktlight-mcp-linux-x64`, and `SHA256SUMS-linux.txt`.
  * Automated `ubuntu-latest` test job in `.github/workflows/ci.yml` and multi-platform Windows + Linux release build & combined publishing pipeline in `.github/workflows/release.yml`.
* **PipeWire / PulseAudio Loopback Parity (`audio/live.rs`):**
  * Detects Linux monitor/loopback sources (`*.monitor`, `Monitor of ...`, `Loopback`, `snd_aloop`) across ALSA and `pactl list short sources` (PipeWire / PulseAudio), prioritizing monitor and PipeWire/PulseAudio virtual capture bridges when loopback mode is active.
* **Linux 44 Hz Thread Priority Guard (`engine/runner.rs`):**
  * `LinuxRealtimeGuard` requests `SCHED_FIFO` (priority 20) when `CAP_SYS_NICE` / `rtprio` PAM limits permit, falls back to `setpriority(PRIO_PROCESS, 0, -10)` nice boost, and degrades gracefully to normal scheduling for unprivileged desktop sessions without failing startup.

---

## 10. Documentation, Starter Shows, In-App Help & Brand Identity

* **User Manual & Task-Oriented How-To Guides (`docs/`):**
  * Structured [Quickstart Guide](./guide/quickstart.md), [Workspace Reference](./guide/workspaces.md), [Starter Show Examples](./guide/starter-shows.md), [Hardware & Network Recipes](./howto/hardware-and-network.md), [Show Programming Workflows](./howto/show-programming.md), [API, MCP & Automation Guides](./howto/api-and-mcp.md), and [Troubleshooting & FAQ](./howto/troubleshooting.md).
  * Published as a searchable GitHub Pages documentation site (`mkdocs.yml`, AGE Design System dark theme CSS, and `.github/workflows/docs.yml`).
* **Curated Starter Show Library (`examples/`):**
  * Ready-to-run, hardware-free `.takt.xml` starter shows (`starter_wash_rig.takt.xml`, `pixel_bar_fx_showcase.takt.xml`, `autopilot_club_rig.takt.xml`, `timeline_automation_demo.takt.xml`) using only the built-in `RLCV3` profile and continuously validated in `cargo test -p taktlight-engine`.
* **Contextual In-App Help Links & Read-Only Release Check:**
  * Top Status Bar **Help** menu plus contextual `<HelpLink>` controls across Patch, Studio, Live Control, Energy Auto-Pilot, Timeline, Auto Timeline, Fixture Builder, DMX Monitor, and Automation Settings, backed by offline `HelpTooltip` summaries, a strictly allowlisted `open_docs_url` Tauri IPC command, Web Simulation `window.open` fallback, and automated Vitest docs-link integrity tests.
  * **Read-Only GitHub Release Check (`Help → Check for New Releases...`):** Non-blocking startup check (enabled by default, fails completely silently when offline) that queries GitHub's latest release metadata, displays release notes if a newer version exists, and opens the verified `https://github.com/nksb92/TaktLight/releases/` URL in the OS browser without downloading or executing binaries.
* **Modernized Brand Identity & Multi-Target Icons:**
  * Segmented **"T."** LED-bar vector brand identity (`docs/assets/brand/` full-color, transparent, monochrome light/dark, and responsive dark/light wordmarks), regenerated `src-tauri/icons/` (`.png` + multi-resolution `.ico`), `public/favicon.svg`, splashscreen branding, and in-app `<TaktLightLogo />` component.
