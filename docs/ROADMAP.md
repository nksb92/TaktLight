# TaktLight Feature Roadmap

This document outlines the planned feature drops for TaktLight following the core Phase 1 (44 Hz DMX engine, OFL fixtures, 2D grid, palettes, procedural FX, live busking) and Phase 2 (multi-track audio timeline and offline transient detection) releases.

## Release Strategy

Features are grouped into focused, themed drops rather than mixed incremental patches. Each drop targets a single workflow domain, keeps `.takt.xml` schema migrations clean and versioned, and ships as a self-contained release.

| Drop | Theme | Status | Core Focus | Primary Architecture Touchpoints |
| :--- | :--- | :--- | :--- | :--- |
| **Drop 1** | **Timeline Pro** | Implemented | Clip keyframe automation (speed + dimmer), loop regions, section markers | `RenderPlan` phase LUTs, `.takt.xml` clip curves, Timeline canvas |
| **Drop 2** | **Live Control & Energy Auto-Pilot** | Implemented | Switchable Tempo/Sync Tap, busking speed master, MIDI controllers, live audio input, 4-tier Energy Auto-Pilot, external sync | `RuntimeControl` phase anchor & `palette_override`, `midir`, live `cpal` input + FFT, `audio/energy.rs`, `audio/autopilot.rs`, sync clocks |
| **Drop 3** | **Auto Timeline** | Implemented | Offline whole-track energy analysis, BPM/downbeat verification, editable section zones, automated scene/color/role/transient clip & curve generation | `audio/mod.rs` offline analyzer & cache, `audio/autopilot.rs` resolver, `ClipDef`/`TrackType` color underlay & palette override, `fx/scene.rs`, `TimelineDef` generator, `ShowCommand` undo, Timeline canvas |
| **Drop 4** | **Automation & Ecosystem** | Implemented | Local HTTP/WebSocket API (with OpenAPI spec), self-documenting MCP server wrapper, portable `.takt.zip` bundles | Local `127.0.0.1` API bridge & OpenAPI generator, MCP stdio/HTTP server, archive packager |
| **Drop 5** | **Linux Support** | Implemented | Native Linux builds (`.deb`, `AppImage`), `ubuntu-latest` CI/release pipeline, PipeWire/PulseAudio loopback parity, optional RT thread priority | `tauri.conf.json`, `.github/workflows/`, `audio/live.rs`, `engine/runner.rs` |
| **Drop 6** | **Moving Heads (M7)** | Planned | 16-bit Pan/Tilt, XY Pad, motion FX, per-fixture stage bounds, Art-Net RDM | 16-bit trait quantizer, `<StageBounds>` schema, RDM packet handler |
| **Drop 7** | **Secure In-App Updates** | Planned | Tauri v2 in-app updater (Windows NSIS & Linux AppImage), Ed25519 signed `latest.json` manifests, hardened CI signing environment, optional Authenticode code signing | `tauri-plugin-updater`, `tauri-plugin-process`, `tauri.conf.json`, `.github/workflows/release.yml`, Settings UI |
| **Drop 8** | **Documentation & How To** | Planned | User manual, task oriented How To guides, API & MCP developer docs, hardware/network setup recipes, troubleshooting FAQ, starter shows, in app help links | `docs/`, `examples/`, `README.md`, OpenAPI/MCP docs, in app Help links |

---

## Drop 1: Timeline Pro

Focuses on expressive music-synced show programming inside the existing multi-track Timeline.

### 1. Clip Automation & Keyframe Editor
* **Per-Clip Speed Curves:** Ramp scene and FX playback speed smoothly over time (for example, accelerating chases or strobes into a drop and easing out into a breakdown).
* **Editing UX:** Video-editor style keyframe lane directly on timeline clips with point placement, drag editing, and selectable interpolation modes (`Linear`, `Ease In`, `Ease Out`, `Ease In-Out`, and cubic Bezier handles).
* **Reusable Automation Primitive:** Implement curves as a generic clip automation model so the same editor supports both **Speed** and **Dimmer / Opacity** envelopes without duplicating UI or serialization logic.
* **Engine Requirement (Integrated Phase):** FX phase must be computed by integrating the speed curve over clip time, $\phi(t) = \int_0^t s(\tau)\,d\tau$, rather than evaluating `t * speed(t)` (which causes reverse playback or jumps when slowing down). To preserve deterministic timeline scrubbing, precompute a cumulative phase lookup table (LUT) per clip during `RenderPlan` compilation.

### 2. Timeline Loop Regions & Section Markers
* **A/B Loop Playback:** Set start/end loop brackets on the timeline ruler to iterate on a drop or transition continuously without restarting the track.
* **Named Section Markers:** Drop color-coded markers (`Intro`, `Build`, `Drop`, `Breakdown`) on the ruler with keyboard jump shortcuts and snapping support.

---

## Drop 2: Live Control

Focuses on hands-on live performance, tight beat alignment, and external hardware or clock integration.

### 1. Switchable Beat Sync (Tempo Tap vs. Sync Tap)
* **Fixed BPM + Phase Sync (`Sync Tap`):** Enter or lock a known numeric BPM (for example, `128.0 BPM` from a DJ deck or backing track) and tap to align the beat phase immediately without altering the BPM value.
* **Classic Tempo Detection (`Tempo Tap`):** Tap multiple beats to calculate and update the active BPM while aligning phase.
* **Mode Toggle:** Single click or hotkey switch between `Tempo Tap` and `Sync Tap` modes directly in the live transport/busking bar, with clear visual beat-phase feedback (downbeat indicator).
* **Engine Requirement:** In `Sync Tap` mode, tapping updates only the monotonic `beat_phase_anchor` in `RuntimeControl` (re-zeroing fractional beat phase or snapping to the nearest beat boundary) while leaving `bpm` untouched.

### 2. Busking Speed Master & Beat Multipliers
* **Global Rate Multipliers:** Quick `0.25x`, `0.5x`, `1x`, `2x`, `4x`, and `Freeze` overrides for all BPM-synced FX during live sets.
* **Smooth or Instant Switching:** Apply multiplier changes through `RuntimeControl` without recompiling `RenderPlan` or dirtying `.takt.xml`.

### 3. MIDI Controller Support
* **Hardware Mapping (`midir`):** Connect standard USB-MIDI controllers (such as APC Mini, Launchpad, or nanoKONTROL) to control Group Dimmers, Grand Master, Scene triggers, Flash/Strobe, Blackout, and Tempo/Sync Tap.
* **MIDI Learn & Feedback:** Click any bindable control to assign a CC/Note message, with optional outgoing MIDI LED feedback reflecting active scenes and bank states.

### 4. Live Audio-Reactive Mode & Energy Auto-Pilot
* **Real-Time Audio Input:** Capture live line-in, microphone, or WASAPI loopback audio through `cpal` and feed it into the existing dual-band FFT / spectral-flux transient detector.
* **Reactive Triggers & Modulation:** Drive live beat sync, kick-triggered flashes, or level-reactive dimmer and FX modulation without pre-analyzing a timeline file.
* **Music Energy Measurement & Tier Auto-Pilot:** Classify live music into four energy states (`Silence`, `Low`, `Medium`, `High`) using a composite score (RMS + bass/high bands + onset density) with rolling adaptive auto-leveling (AGC) and asymmetric attack/release hysteresis. Automate live playback from named `.takt.xml` Energy Profiles with independent Effect Scene pools and Color Palette pools (runtime palette re-skinning with smooth crossfade), beat-quantized shuffle-bag randomization, optional per-tier live modifiers (speed, fade, kick-flash, dimmer ceiling), and soft manual busking override. See [ENERGY_AUTOPILOT_SPEC.md](./ENERGY_AUTOPILOT_SPEC.md).

### 5. External Clock & Timecode Sync
* **External Tempo / Playhead Lock:** Support **Ableton Link**, **MIDI Clock**, and **Art-Net Timecode (`ArtTimeCode`)** so TaktLight can lock its BPM or timeline playhead to an external DAW or DJ rig.

---

## Drop 3: Auto Timeline

Bridges Drop 1 (Timeline Pro) and Drop 2 (Energy Auto-Pilot) by automatically building an editable, music-synced lightshow directly onto a timeline from an analyzed audio track.

### 1. Offline Energy Analysis, Grid Alignment & Caching
* **Whole-Track Energy Curve:** Extend the offline audio analyzer (`audio/mod.rs`) and `AudioAnalysisCache` to compute and cache a full-track 4-tier energy profile (`Silence`, `Low`, `Medium`, `High`) using global track normalization and full lookahead, eliminating the causal rolling AGC lag of real-time capture.
* **BPM & Downbeat Verification:** Provide a pre-generation beat-grid check (`0.5x`/`2x` tempo scaling, downbeat `grid_offset_sec` shift, and `tempo_map` sync) so bar and phrase snapping stays locked to musical downbeats.
* **Bar-Snapped Structural Zones:** Automatically segment the song into named musical zones (`Intro`, `Build`, `Drop`, `Breakdown`, `Outro`) snapped to verified bar and phrase boundaries, with matching `TimelineMarkerDef` section markers.
* **Waveform Energy Overlay:** Display the analyzed energy curve and color-coded tier ribbon directly over the audio waveform in the Timeline editor both before and after generation.

### 2. Pre-Generation Zone Editor & Tier Controls
* **Interactive Zone Editing:** Before baking clips, allow the user to drag zone boundaries, split, merge, or delete zones, rename section types (`Intro`, `Build`, `Drop`, `Breakdown`, `Outro`), and manually override the assigned energy tier for any zone.
* **Zone Persistence:** Persist user-edited zone boundaries, labels, and tier overrides in `.takt.xml` so later re-generations preserve manual structural edits.
* **Tier Exclusion:** Allow excluding specific energy tiers prior to generation (for example, disabling `Silence` so quiet passages stay mapped to `Low` instead of blacking out).

### 3. Engine Primitives, Scene/Palette Resolution & Multi-Track Baking
* **Timeline Color Underlay & Per-Clip Palette Override:** Extend `TrackType` with a dedicated `Color` underlay mode (matching Live Auto-Pilot's `__autopilot_color__` dimmer-stripping behavior when an FX clip is active so static color dimmers do not clamp FX dimmer chases under HTP mixing) and add optional `palette_override` support on `ClipDef` in `fx/scene.rs` so phrase-rotated OKLAB palettes re-skin FX clips without duplicating `FxBlockDef` entries.
* **Scene-to-Clip Resolution:** Support multi-block `SceneDef` placement on timeline clips (via `ref_scene` on `ClipDef` or deterministic block expansion across tracks) so `audio/autopilot.rs` scene picks map cleanly onto editable timeline clips.
* **Shared Auto-Pilot Resolver:** Reuse Live Auto-Pilot's named Energy Profiles, Studio Bank tier tags (`Idle`, `Low`, `Med`, `High`, and `Color`), phrase-quantized shuffle bags, OKLAB palette mood scoring, and 3-tier scene resolver (`audio/autopilot.rs`).
* **Color & Role-Aware Track Layout:** Bake editable `ClipDef` items onto a dedicated **Color** underlay track plus **FX** track(s), automatically splitting FX into per-`FixtureRole` tracks (`Wash`, `PixelBar`, `Blinder`, `Strobe`) whenever fixture roles are assigned.
* **Drop 1 Automation Curves & Crossfades:** Automatically generate `AutomationTarget::Speed` and `AutomationTarget::Dimmer` curves (such as accelerating speed ramps and rising dimmer builds into drops, easing out on breakdowns/outros, and enforcing per-tier dimmer ceilings) alongside tier-appropriate `fade_in_sec` and `fade_out_sec` transitions.
* **Transient-Aligned Accents & Drop Hits:** Optionally bake short kick/snare accent and `Build` to `Drop` impact clips onto `Blinder`/`Strobe` tracks from offline `TransientMarker` detections, with user-configurable enable and density controls.
* **Tier 3 Starter Materialization:** When a patched project has zero usable authored scenes, materialize the procedural Tier 3 starter scenes into `ShowState` during generation so all generated timeline clips remain valid, editable, and cleanly persisted in `.takt.xml`.

### 4. Scoping, Re-Generation & Undo Safety
* **Full-Track or Loop-Region Scope:** Generate across the entire audio track or constrain generation to the active A/B loop region (`loop_in_sec`..`loop_out_sec`) to iterate on a single drop or bridge.
* **Deterministic Re-Rolling:** Expose a random seed control so users can re-roll scene and color combinations reproducibly.
* **Non-Destructive Track Options & Single-Step Undo:** Allow choosing between replacing existing clips in the target scope or generating onto new tracks without overwriting manually edited tracks, with the entire generation committed as a single reversible `ShowCommand` undo transaction.

---

## Drop 4: Automation & Ecosystem

Focuses on external scripting, AI-assisted show authoring, and portable show sharing.

### 1. Local HTTP / WebSocket API
* **Opt-In Localhost Server:** Bind strictly to `127.0.0.1` and keep disabled by default for venue network safety.
* **Two Control Surfaces:**
  * **Live Runtime Endpoints:** Trigger scenes, timelines, blackout, Grand Master, busking overrides, and Tempo/Sync Tap from Python scripts, Bitfocus Companion, Stream Deck, or DAWs.
  * **Show Authoring Endpoints:** Mutate `ShowState` (patch fixtures, edit palettes, create scenes, place timeline clips) through the same validated, undoable command pipeline used by the React UI.
* **Real-Time Boundary:** External API calls mutate show state or runtime triggers only; the 44 Hz Rust engine continues owning all frame generation and DMX output.
* **Self-Documenting OpenAPI & Event Schemas:** Generate and serve an OpenAPI 3.1 specification (with an interactive local API explorer) alongside versioned JSON Schemas for WebSocket events and error payloads so external scripts, Companion modules, and typed client generators integrate with minimal friction.

### 2. MCP Server for AI-Assisted Show Authoring
* **Thin Wrapper Over the Local API:** Expose show-authoring tools over MCP so AI assistants can handle repetitive setup tasks:
  * Patching multi-fixture grids and universes.
  * Generating coordinated color and dimmer palettes.
  * Populating timeline clips aligned to detected BPM and transient markers.
  * Authoring and validating custom Open Fixture Library (OFL) `.json` profiles.
* **Agent-Ready Tool Contracts & Client Configs:** Provide strict JSON Schema tool definitions with clear descriptions, parameter ranges, actionable validation errors, read-only inspection resources (current patch, palettes, scenes, timeline state), and copy-paste client configuration snippets for modern MCP hosts (Claude Desktop, Cursor, Antigravity, and generic stdio/HTTP clients).

### 3. Portable Show Bundles (`.takt.zip`)
* **Self-Contained Export:** Bundle `.takt.xml`, referenced custom user OFL `.json` fixture profiles, and linked audio tracks into a single archive with SHA-256 verification for reliable transfer between studio and show machines.

---

## Drop 5: Linux Support

Brings native desktop builds and CI/release automation to Linux, leveraging the already cross-platform Rust engine and frontend.

### 1. Packaging & CI/CD Pipeline
* **Tauri Bundle Targets:** Extend `src-tauri/tauri.conf.json` (or per-OS `--bundles` overrides) to produce Linux packages (`.deb`, `AppImage`, and optionally `.rpm`) alongside Windows NSIS builds.
* **Ubuntu Build & Release Jobs:** Add `ubuntu-latest` jobs to `.github/workflows/ci.yml` and `.github/workflows/release.yml` with Tauri v2 Linux system dependencies (`libwebkit2gtk-4.1-dev`, `libasound2-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `patchelf`, `libssl-dev`, `pkg-config`).

### 2. Linux Audio & Realtime Parity
* **System Audio Loopback:** Because `cpal` on Linux (ALSA) does not expose output devices as loopback inputs like Windows WASAPI, document and optionally surface PipeWire/PulseAudio monitor sources in `audio/live.rs` so Auto-Pilot and audio-reactive modes work out of the box.
* **DMX Thread Priority (Optional):** Add a `#[cfg(target_os = "linux")]` counterpart to `WindowsRealtimeGuard` in `engine/runner.rs` (such as `pthread_setschedparam` / `SCHED_FIFO` or `nice` fallback) if bench testing shows 44 Hz frame jitter under CPU load.

### 3. Desktop & Network Verification
* **Runtime QA:** Verify WebKitGTK UI rendering, `rfd` native file dialogs under X11 and Wayland, and Art-Net/sACN UDP broadcast and multicast socket behavior on Linux.

---

## Drop 6: Moving Heads (Roadmap M7)

Extends TaktLight from static LED, pixel-bar, tube, par, and strobe rigs to automated moving fixtures.

### 1. 16-Bit Pan/Tilt & Position Palettes
* **Trait & Quantizer Expansion:** Add normalized `Pan` and `Tilt` traits with 16-bit coarse/fine DMX channel mapping and referenceable `<PositionPalette>` presets.
* **XY Pad & Motion FX:** Interactive 2D XY Pad for live positioning plus procedural `Circle`, `Figure-8`, and `Lissajous` motion oscillators with phase spread across fixture groups.

### 2. Per-Fixture Stage Bounds (`<StageBounds>`)
* **Physical Calibration:** Per-fixture `Pan Invert`, `Tilt Invert`, `Pan/Tilt Swap`, and `Min/Max` angle bounding boxes so fixtures stay aimed at the stage and avoid blind spots or rigging obstructions.

### 3. Art-Net RDM (`ArtTodRequest` / `ArtRdm`)
* **Remote Fixture Management:** Discover RDM-capable fixtures behind Art-Net nodes and inspect or reconfigure DMX start addresses and operating modes directly from the Patch View.

---

## Drop 7: Secure In-App Updates

Enables one-click, cryptographically verified in-app updates from GitHub Releases without requiring users to download and click through installers manually, while preserving TaktLight's offline-first and live-show safety guarantees.

### 1. Tauri v2 Updater Integration & Show-Safe UX
* **Plugin & Bundle Configuration:** Integrate `tauri-plugin-updater` and `tauri-plugin-process`, enable `createUpdaterArtifacts: true` in `src-tauri/tauri.conf.json`, and point the updater endpoint to GitHub Releases (`latest.json`) for Windows NSIS and Linux `AppImage` builds.
* **Offline-First & Live-Show Guardrails:** Provide a manual **Check for Updates** control in Settings (plus an optional non-blocking startup check when online that fails silently offline). Display version and release notes before downloading, require explicit user confirmation to install and relaunch, and block restarts while DMX output or a live timeline is active.
* **Portable Build Fallback:** For users running the standalone portable `taktlight-app.exe`, surface a non-intrusive link to the GitHub Release page rather than attempting an in-place NSIS update.

### 2. Cryptographic Verification & CI/CD Security
* **Mandatory Ed25519 Signatures:** Generate a passphrase-protected Tauri signing keypair, embed only the public key in `src-tauri/tauri.conf.json`, and enforce HTTPS-only manifest/binary downloads plus strict SemVer anti-downgrade checks.
* **Hardened Release Pipeline:** Store `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` strictly inside a protected GitHub Deployment Environment scoped to protected `v*` release tags (never exposed to PR workflows), pin third-party actions in `.github/workflows/release.yml` to commit SHAs, and publish signed `.sig` artifacts alongside `latest.json`.
* **Least-Privilege Capabilities & Key Rotation:** Scope `updater` and `process` relaunch permissions strictly to the `main` window, keep `csp` locked down, and document a key-compromise rotation procedure.

### 3. OS-Level Code Signing (Optional)
* **Windows Authenticode:** Evaluate OSS-friendly code signing (such as SignPath Foundation or Azure Trusted Signing) in CI so updated NSIS installers pass Windows SmartScreen without "Unknown publisher" warnings.

---

## Drop 8: Documentation & How To

Focuses on making TaktLight approachable for new and returning lighting operators with structured user documentation, practical walkthroughs, and ready to run example projects.

### 1. User Manual & Core Workflow Guides
* **Quickstart Guide:** First launch walkthrough covering Art-Net and sACN network setup, patching fixtures from the Open Fixture Library (OFL), laying out the 2D stage grid, and triggering a first live look.
* **Workspace Reference:** Concise documentation for every view (Patch, Stage Grid, Studio Bank, Live Busking, Timeline, Auto Timeline, and Settings), consolidating and graduating existing notes from `docs/usage_notes.md` into permanent user documentation.

### 2. Task Oriented How To Guides
* **Hardware & Network Recipes:** Step by step setup guides for common Ethernet DMX nodes (Art-Net unicast/broadcast, sACN multicast), static IP configuration, USB-MIDI controller mapping, and system audio loopback routing (Windows WASAPI and Linux PipeWire/PulseAudio).
* **Show Programming Workflows:** Practical walkthroughs for building reusable color palettes and procedural FX scenes, tuning Energy Auto-Pilot profiles, generating and refining an Auto Timeline lightshow, and authoring custom OFL `.json` fixture profiles.
* **API, MCP & Automation Guides:** Complete HTTP/WebSocket API and MCP tool reference with runnable examples (Python, curl, Bitfocus Companion), step by step MCP client setup recipes, AI-assisted show authoring workflow examples, and localhost security best practices.
* **Troubleshooting & FAQ:** Diagnostic checklists for common setup issues (no DMX output, OS firewall blocking UDP ports 6454/5568, 0-based vs. 1-based universe numbering, beat-grid alignment, and audio input selection).

### 3. Example Projects & In App Help
* **Starter Show Files (`examples/`):** Curated `.takt.xml` demo projects showcasing static washes, pixel bars, Energy Auto-Pilot profiles, and timeline automation so users can explore TaktLight without a physical rig.
* **Docs Site & In App Links:** Publish a clean, searchable documentation site generated from `docs/` (for example, via GitHub Pages) and add contextual help links inside the TaktLight UI pointing directly to the relevant guide sections.
