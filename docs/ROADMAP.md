# TaktLight Feature Roadmap

This document outlines the planned feature drops for TaktLight following the core Phase 1 (44 Hz DMX engine, OFL fixtures, 2D grid, palettes, procedural FX, live busking) and Phase 2 (multi-track audio timeline and offline transient detection) releases.

## Release Strategy

Features are grouped into focused, themed drops rather than mixed incremental patches. Each drop targets a single workflow domain, keeps `.takt.xml` schema migrations clean and versioned, and ships as a self-contained release.

> **Post-Drop 6 Documentation Policy:** Once **Drop 6 (Documentation & How To)** ships, every subsequent drop must update the user manual, task-oriented How-To guides, API/MCP/WebSocket reference docs, troubleshooting FAQ, and contextual in-app help links as part of the release before it is considered complete.

| Drop | Theme | Status | Core Focus | Primary Architecture Touchpoints |
| :--- | :--- | :--- | :--- | :--- |
| **Drop 1** | **Timeline Pro** | Implemented | Clip keyframe automation (speed + dimmer), loop regions, section markers | `RenderPlan` phase LUTs, `.takt.xml` clip curves, Timeline canvas |
| **Drop 2** | **Live Control & Energy Auto-Pilot** | Implemented | Switchable Tempo/Sync Tap, busking speed master, MIDI controllers, live audio input, 4-tier Energy Auto-Pilot, external sync | `RuntimeControl` phase anchor & `palette_override`, `midir`, live `cpal` input + FFT, `audio/energy.rs`, `audio/autopilot.rs`, sync clocks |
| **Drop 3** | **Auto Timeline** | Implemented | Offline whole-track energy analysis, BPM/downbeat verification, editable section zones, automated scene/color/role/transient clip & curve generation | `audio/mod.rs` offline analyzer & cache, `audio/autopilot.rs` resolver, `ClipDef`/`TrackType` color underlay & palette override, `fx/scene.rs`, `TimelineDef` generator, `ShowCommand` undo, Timeline canvas |
| **Drop 4** | **Automation & Ecosystem** | Implemented | Local HTTP/WebSocket API (with OpenAPI spec), self-documenting MCP server wrapper, portable `.takt.zip` bundles | Local `127.0.0.1` API bridge & OpenAPI generator, MCP stdio/HTTP server, archive packager |
| **Drop 5** | **Linux Support** | Implemented | Native Linux builds (`.deb`, `AppImage`), `ubuntu-latest` CI/release pipeline, PipeWire/PulseAudio loopback parity, optional RT thread priority | `tauri.conf.json`, `.github/workflows/`, `audio/live.rs`, `engine/runner.rs` |
| **Drop 6** | **Documentation & How To** | Implemented | User manual, task oriented How To guides, API & MCP developer docs, hardware/network setup recipes, troubleshooting FAQ, starter shows, in app help links, brand logo & icons, `GEMINI.md` doc-sync rule | `docs/`, `examples/`, `README.md`, `GEMINI.md`, `src-tauri/icons/`, OpenAPI/MCP docs, in app Help links |
| **Drop 7** | **Secure In-App Updates** | Deferred | Self-modifying in-app updater deferred for supply-chain minimalism; TaktLight ships a read-only, offline-safe GitHub Release check (`Help -> Check for New Releases...`) instead | `src/lib/releaseCheckLogic.ts`, `ReleaseCheckModal.tsx`, `TopStatusBar.tsx` |
| **Drop 8** | **UX Simplification, DJ Waveforms & Polish** | Implemented | Control surface simplification & intuitive workflow pass, DJ-style 3-band / RGB frequency-colored timeline waveforms, MIDI presets/banking & fader soft-takeover, Hazer/Fogger safety lanes, Keyboard Shortcuts modal & live hotkeys | `audio/mod.rs` (`AudioAnalysisCache`), `TimelineEditor.tsx`, `LiveControlView.tsx`, `HazerSafetyPanel.tsx`, `KeyboardShortcutsModal.tsx`, `PalettesAndControls.tsx`, `midi/mod.rs`, `state/runtime.rs`, `docs/` |
| **Drop 9** | **Optional USB-DMX Output** | Implemented | Non-blocking ENTTEC DMX USB Pro / Mk2 & Open DMX / FTDI serial output alongside Art-Net and sACN, hot-plug device detection, per-universe USB-DMX routing (`v1.4` `.takt.xml`), REST/OpenAPI/MCP parity | `protocol/usb_dmx.rs`, `engine/runner.rs`, `PatchView.tsx`, `TopStatusBar.tsx`, `DmxMonitor.tsx`, `docs/` |
| **Drop 10** | **Moving Heads (M7)** | Planned | 16-bit Pan/Tilt, XY Pad, motion FX, Beam/Optical traits (`Zoom`, `Focus`, `Iris`, `Gobo`, `Prism`, `Frost`), extended color (`RGBAW+UV`, `CMY`) & Virtual Dimmer, per-fixture stage bounds, Art-Net RDM | 16-bit & beam trait quantizer, `<PositionPalette>` / `<BeamPalette>`, `<StageBounds>` schema, RDM packet handler, `docs/` |
| **Drop 11** | **DJ Link & Hybrid Sync** | Planned | Pioneer/AlphaTheta Pro DJ Link & Denon StagelinQ ingestion, link-local NIC binding, lock-free beat/phrase sync, hybrid Energy Auto-Pilot drop anticipation, live deck status UI | `sync/{mod,prodjlink,stagelinq}.rs`, `protocol/nic.rs`, `state/runtime.rs`, `src-tauri/src/live_io.rs`, `audio/autopilot.rs`, `TopStatusBar.tsx`, `EnergyAutoPilotPanel.tsx`, `useLiveBeatPhase.ts` |
| **Drop 12** | **Touch Remote, OSC & DMX In** | Planned | Tablet/phone Web Remote busking surface over local Axum server (opt-in LAN + PIN/token), native UDP OSC In/Out, Art-Net/sACN DMX Input & `HTP`/`LTP` merge | `src-tauri/src/api/`, `sync/osc.rs`, `protocol/{artnet,sacn}.rs`, `state/runtime.rs`, Web Remote UI, `docs/` |
| **Drop 13** | **Live Show Runner (Setlists, Cue Lists & Rig Morphing)** | Planned | Multi-song Setlist timeline queue, theatrical/band `GO` Cue Lists with fade/wait/follow times, Fixture Cloning / Venue Rig Morphing | `show/xml.rs`, `show/undo.rs`, `engine/evaluator.rs`, `TimelineEditor.tsx`, `LiveControlView.tsx`, `PatchView.tsx`, `docs/` |
| **Drop 14** | **macOS Support** | Planned | Native Apple Silicon & Intel `.dmg` builds, CI signing & notarization, CoreAudio loopback parity, macOS updater artifacts | `tauri.conf.json`, `.github/workflows/{ci,release}.yml`, `audio/live.rs`, `engine/runner.rs`, `docs/` |
| **Drop 15** | **3D Preview & Video Pixel Mapping** | Planned | MVR/GDTF visualizer export, lightweight 2.5D/3D beam preview, image/shader/Spout/Syphon/NDI video pixel mapping onto 2D LED matrices | `show/export/`, 2.5D/3D preview canvas, `fx/media.rs`, `src-tauri/src/live_io.rs`, `docs/` |
| **Drop 16** | **Pro Redundancy** | Planned | Primary/Backup laptop sACN priority failover & heartbeat sync | `protocol/sink.rs`, `sync/failover.rs`, `TopStatusBar.tsx`, `docs/` |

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

## Drop 6: Documentation & How To

Focuses on making TaktLight approachable for new and returning lighting operators with structured user documentation, practical walkthroughs, brand identity assets, and ready to run example projects.

### 1. User Manual & Core Workflow Guides
* **Quickstart Guide:** First launch walkthrough covering Art-Net and sACN network setup, patching fixtures from the Open Fixture Library (OFL), laying out the 2D stage grid, and triggering a first live look.
* **Workspace Reference:** Concise documentation for every view (Patch, Stage Grid, Studio Bank, Live Busking, Timeline, Auto Timeline, and Settings), consolidating and graduating existing notes from `docs/usage_notes.md` into permanent user documentation.

### 2. Task Oriented How To Guides
* **Hardware & Network Recipes:** Step by step setup guides for common Ethernet DMX nodes (Art-Net unicast/broadcast, sACN multicast), static IP configuration, USB-MIDI controller mapping, and system audio loopback routing (Windows WASAPI and Linux PipeWire/PulseAudio).
* **Show Programming Workflows:** Practical walkthroughs for building reusable color palettes and procedural FX scenes, tuning Energy Auto-Pilot profiles, generating and refining an Auto Timeline lightshow, and authoring custom OFL `.json` fixture profiles.
* **API, MCP & Automation Guides:** Complete HTTP/WebSocket API and MCP tool reference with runnable examples (Python, curl, Bitfocus Companion), step by step MCP client setup recipes, AI-assisted show authoring workflow examples, and localhost security best practices.
* **Troubleshooting & FAQ:** Diagnostic checklists for common setup issues (no DMX output, OS firewall blocking UDP ports 6454/5568, 0-based vs. 1-based universe numbering, beat-grid alignment, and audio input selection).

### 3. Example Projects, In App Help & Agent Rules
* **Starter Show Files (`examples/`):** Curated `.takt.xml` demo projects showcasing static washes, pixel bars, Energy Auto-Pilot profiles, and timeline automation so users can explore TaktLight without a physical rig.
* **Docs Site & In App Links:** Publish a clean, searchable documentation site generated from `docs/` (for example, via GitHub Pages) and add contextual help links inside the TaktLight UI pointing directly to the relevant guide sections.
* **Update `GEMINI.md` Ground Rules:** Extend the **Keep Docs Current** rule in `GEMINI.md` to require that every feature and drop after Drop 6 also updates the user manual, relevant How-To guides, API/MCP/WebSocket reference docs, troubleshooting FAQ, starter shows (when applicable), and contextual in-app help links.

### 4. Brand Identity, Logo & App Icons
* **Modernized TaktLight Logo Mark:** Refine the segmented **"T." / LED-bar** concept (three rounded horizontal light-bar segments forming the top crossbar, vertical stem, and bottom-right accent dot in AGE Design System `void` `#0A0F18` and `ember` `#FF5500`) into a crisp, modern vector identity with balanced geometry, subtle lighting/depth styling, and monochrome variants.
* **Multi-Target Asset Pack:** Export clean SVG and raster assets for `README.md`, the documentation site (favicon + header wordmark), in-app branding, and regenerated Tauri desktop application icons (`src-tauri/icons/` for Windows `.ico`, Linux `.png`, and installers).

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

### 4. Documentation & How-To Updates
* **Updater & Security Docs:** Document in-app update behavior, portable-build update instructions, Ed25519 signature verification, and signing-key rotation procedures in the user manual, Troubleshooting FAQ, and release docs.

---

## Drop 8: UX Simplification, DJ Waveforms & Polish

Focuses on making day-to-day show programming and live operation noticeably faster and more intuitive, upgrading timeline audio visualization to club-standard DJ waveforms, and bundling a curated round of smaller quality-of-life improvements.

### 1. Software Simplification & Intuitive Controls
* **Streamlined Control Hierarchy:** Audit `LiveControlView.tsx`, `StudioWorkspace.tsx`, `TimelineEditor.tsx`, and `PalettesAndControls.tsx` to reduce visual clutter, collapse rarely adjusted advanced parameters behind progressive disclosure, and surface primary operator actions with fewer clicks.
* **Smarter Defaults & Direct Manipulation:** Improve drag-and-drop ergonomics, inline presets, keyboard shortcuts, and sensible out-of-the-box defaults so new and live operators can build or busk a show without hunting through inspector sub-panels.
* **Consistent Terminology & Feedback:** Unify control labels, tooltips, and active-state indicators across Patch, Studio, Live Control, and Timeline while preserving AGE Design System V1.0 low-copy-density standards.

### 2. DJ-Style Multi-Band Timeline Waveforms
* **3-Band Spectral Peak Extraction (`audio/mod.rs`):** Extend the offline audio analyzer and `AudioAnalysisCache` to compute and cache per-bin **Low (Bass)**, **Mid**, and **High (Treble)** amplitude envelopes alongside existing full-band peaks.
* **3-Band & RGB Rendering Modes (`TimelineEditor.tsx`):** Render frequency-colored waveforms directly on the Timeline canvas so musical structure (`Breakdown` vs. `Drop`, kick presence, hi-hat/vocal lift) is immediately readable at a glance:
  * **3-Band Layered Mode (Default):** Overlaid frequency bands (e.g., **Blue** for Low/Bass, **Amber** for Mid, **White** for High) stacked symmetrically around the centerline, matching modern DJ deck displays.
  * **RGB Blended Mode (Optional):** Single frequency-tinted waveform blending Low/Mid/High energy into color, selectable per user preference alongside a classic monochrome fallback.
* **Beat & Bar Grid Legibility:** Ensure downbeat markers, bar lines, and transient ticks stay crisp over dense 3-band waveforms at all timeline zoom levels.

### 3. MIDI Ergonomics & Atmospheric Safety Controls
* **MIDI Controller Presets, Banking & Soft-Takeover:** Ship ready-to-use mapping templates for common USB-MIDI controllers (such as Akai APC Mini mk2, Novation Launchpad, and Behringer X-Touch Mini), add multi-bank page switching, and implement **fader pickup / soft-takeover** so non-motorized faders do not jump DMX levels when switching banks.
* **Hazer / Fogger Safety Lanes:** Add dedicated atmospheric/effect fixture controls with explicit arming interlocks, configurable max-burst timers, and immunity from global Blackout, Grand Master, and Energy Auto-Pilot overrides.

### 4. Minor Features & Quality-of-Life Polish
* **Implemented QoL Pack:** Live Scene Pads quick Bank Filter pills, Audio panel progressive disclosure (`Advanced Tuning` drawer), Studio Dimmer `0% / 50% / 100%` quick presets, live `T` (Tap/Sync), `1–8` (MIDI bank), `W` (DJ waveform mode), `Shift+B` (Blackout), and `?` **Keyboard Shortcuts** quick-reference modal (`Help → Keyboard Shortcuts`).

### 5. Documentation & How-To Updates
* **User Manual & Guides:** Update workspace screenshots, control walkthroughs, MIDI preset/soft-takeover guides, hazer safety instructions, Timeline waveform docs, and finalized QoL features, and refresh any affected in-app help links.

---

## Drop 9: Optional USB-DMX Output

Adds optional native USB-DMX output alongside Art-Net and sACN so operators with existing FTDI/ENTTEC-compatible dongles or compact 1-universe DIY USB-DMX interfaces can drive DMX512 directly from TaktLight without an Ethernet node.

### 1. Non-Blocking USB-DMX Output Sink
* **ENTTEC Protocol Support (`protocol/usb_dmx.rs`):** Add a non-blocking `PacketSink` implementation supporting **ENTTEC DMX USB Pro** (framed serial messages with hardware DMX timing) and **Open DMX / FTDI** interfaces on a dedicated background I/O thread so serial writes never block the 44 Hz Rust evaluation loop.
* **Per-Universe Routing & Hot-Plug Discovery:** Enumerate connected USB-DMX adapters in Settings and `TopStatusBar.tsx`, map individual universes to USB-DMX alongside concurrent Art-Net/sACN outputs, and recover cleanly from USB disconnect/reconnect events.

### 2. Documentation & How-To Updates
* **USB-DMX Setup & Troubleshooting:** Document supported ENTTEC Pro / Open DMX hardware, driver notes (Windows/Linux permissions and `dialout` group), per-universe routing, and serial latency caveats vs. Ethernet nodes in the Hardware & Network Recipes, Troubleshooting FAQ, and in-app help links.

---

## Drop 10: Moving Heads (Roadmap M7)

Extends TaktLight from static LED, pixel-bar, tube, par, and strobe rigs to automated moving fixtures.

### 1. 16-Bit Pan/Tilt & Position Palettes
* **Trait & Quantizer Expansion:** Add normalized `Pan` and `Tilt` traits with 16-bit coarse/fine DMX channel mapping and referenceable `<PositionPalette>` presets.
* **XY Pad & Motion FX:** Interactive 2D XY Pad for live positioning plus procedural `Circle`, `Figure-8`, and `Lissajous` motion oscillators with phase spread across fixture groups.

### 2. Beam, Optical & Extended Color Traits
* **Optical Traits & `<BeamPalette>`:** Add normalized `Zoom`, `Focus`, `Iris`, `Gobo Wheel` (with rotation speed/index), `Prism` (with rotation), and `Frost` traits plus referenceable `<BeamPalette>` presets.
* **Extended Color Mixing & Virtual Dimmer:** Expand Stage 4 color extraction to support `Amber`, `UV`, `Lime`, and subtractive `CMY` mixing (for discharge moving heads), and add automatic **Virtual Dimmer** scaling for fixtures without a hardware master dimmer channel.

### 3. Per-Fixture Stage Bounds (`<StageBounds>`)
* **Physical Calibration:** Per-fixture `Pan Invert`, `Tilt Invert`, `Pan/Tilt Swap`, and `Min/Max` angle bounding boxes so fixtures stay aimed at the stage and avoid blind spots or rigging obstructions.

### 4. Art-Net RDM (`ArtTodRequest` / `ArtRdm`)
* **Remote Fixture Management:** Discover RDM-capable fixtures behind Art-Net nodes and inspect or reconfigure DMX start addresses and operating modes directly from the Patch View.

### 5. Documentation & How-To Updates
* **Moving-Head & RDM Guides:** Document Pan/Tilt calibration, `<StageBounds>`, `<PositionPalette>` / `<BeamPalette>` workflows, OFL moving-head authoring, and Art-Net RDM discovery in the user manual, API/MCP docs, Troubleshooting FAQ, and contextual in-app help links.

---

## Drop 11: DJ Link & Hybrid Sync

Integrates club-standard DJ networking protocols directly into TaktLight's lock-free 44 Hz engine and Energy Auto-Pilot pipeline so lighting stays locked to live CDJ/media-player beat grids and anticipates upcoming musical phrases deterministically.

### 1. DJ Protocol Ingestion (`Pro DJ Link` & `StagelinQ`)
* **Unified Sync Module (`crates/taktlight-engine/src/sync/`):** Add `sync/prodjlink.rs` (Pioneer/AlphaTheta) and `sync/stagelinq.rs` (Denon DJ) alongside `sync/link.rs`, normalized behind a common `DjSyncSnapshot` struct in `sync/mod.rs`.
* **Snapshot Fields:** Track `active_deck: Option<u8>` (resolved via `On-Air` + `Tempo Master` flags), `bpm: f32`, `beat_in_bar: u8` (1–4), `beat_phase: f32` (0.0–1.0), `playhead_ms: u64`, `track_id: u32`, `current_phrase: Option<PhraseKind>` (`Intro`, `Verse`, `Buildup`, `Drop`, `Breakdown`, `Outro`), `beats_until_next_phrase: Option<f32>`, and `next_phrase: Option<PhraseKind>`.
* **Phased Transport Implementation:** Use `tokio::net::UdpSocket` (or `socket2`, matching `protocol/sink.rs`) for Pro DJ Link UDP ports `50000`–`50002` and StagelinQ UDP port `51337`. Ship UDP beat/status packets (`50001`/`50002`) as the first milestone for exact BPM, phase, and `On-Air` deck arbitration before adding full `dbserver` TCP phrase and waveform parsing.

### 2. Dedicated NIC Binding & Link-Local Support
* **Link-Local Interface Discovery:** Extend `crates/taktlight-engine/src/protocol/nic.rs` with a link-local-inclusive helper (e.g., `enumerate_ipv4_interfaces_including_link_local()`) so TaktLight can bind to self-assigned `169.254.0.0/16` addresses on unmanaged CDJ Ethernet switches without altering existing Art-Net/sACN filtering in `enumerate_ipv4_interfaces()`.
* **Independent Adapter Selection:** Support a separate `AdapterSelection` (`Auto`, `Offline`, `Named`) for DJ Link vs. Art-Net/sACN so lighting networks and DJ booths can run on distinct physical NICs.

### 3. Lock-Free Runtime State & 44 Hz Isolation
* **Background I/O Isolation:** Spawn the DJ protocol UDP/TCP listeners on a background task/thread inside `src-tauri/src/live_io.rs` alongside existing audio, MIDI, and Ableton Link I/O.
* **Zero-Lock Engine Reads:** Publish updates into `state/runtime.rs` via `ArcSwap<RuntimeControl>` (or a dedicated `watch::channel<DjSyncSnapshot>`) so `engine/evaluator.rs` and `engine/runner.rs` read the latest beat phase and phrase state with zero locks and zero impact on the `< 500 µs` p99 jitter SLA.

### 4. Hybrid Sync & Drop Anticipation in Energy Auto-Pilot
* **Clock & Phase Priority Chain:** Arbitrate tempo and beat phase in priority order: `DJ Link` → `Ableton Link` (`sync/link.rs`) → `MIDI Clock` (`midi/mod.rs`) → `Audio Beat Detection` (`audio/live.rs`).
* **Energy + Structure Split:** When DJ Link is active, lock effect timing and beat-synced transitions to the DJ beat grid while `audio/energy.rs` continues driving real-time intensity and spectral modulation.
* **Deterministic Drop Anticipation:** In `audio/autopilot.rs` and `audio/auto_zones.rs`, when `next_phrase == Some(PhraseKind::Drop)` and `beats_until_next_phrase <= 16.0`, ramp tension parameters (strobe/chase rate, dimmer swell, or zone narrowing). On the exact downbeat (`beats_until_next_phrase <= 0.0` or `beat_in_bar == 1` at the phrase boundary), trigger the high-energy drop scene/zone state deterministically rather than waiting for an audio transient spike.

### 5. Frontend Status, Controls & API Parity
* **Store & Multi-Surface State:** Expose `djLinkStatus` (connected decks, active master deck, current BPM, current/upcoming phrase, and countdown bars) in `src/store/useTaktStore.ts` (with Web Simulation fallback) and synchronize it across Tauri IPC and the Local HTTP/WebSocket API (`src-tauri/src/api/ws.rs`).
* **Live Operator Controls:**
  * `TopStatusBar.tsx`: Add a DJ Link status pill (mirroring Ableton Link / NIC status) and dedicated DJ Link NIC selector.
  * `EnergyAutoPilotPanel.tsx`: Display the active sync source (`DJ Link` vs. `Audio`) and add an optional **Anticipate Drops** toggle with configurable lookahead bar count.
  * `src/lib/useLiveBeatPhase.ts`: Drive the UI beat indicator directly from the DJ beat phase whenever connected.

### 6. Documentation & How-To Updates
* **User Manual & How-To Guides:** Document DJ Link (`Pro DJ Link` / `StagelinQ`) network setup (including unmanaged switch link-local `169.254.0.0/16` addressing and dual-NIC routing for separate DJ booth vs. DMX networks), Hybrid Sync clock priority, and Energy Auto-Pilot drop-anticipation configuration in the user manual and Hardware & Network Recipes.
* **API, Troubleshooting & In-App Help:** Update the WebSocket/REST/OpenAPI docs for `djLinkStatus`, add DJ Link diagnostic entries (UDP ports `50000`–`50002` / `51337`, firewall rules, `On-Air` / `Tempo Master` flags) to the Troubleshooting & FAQ guide, and wire contextual in-app help links from the DJ Link status pill and Energy Auto-Pilot sync controls.

---

## Drop 12: Touch Remote, OSC & DMX In

Expands live control beyond the host laptop with touch-friendly remote busking, native OSC interoperability, and external DMX console/fader-wing merging.

### 1. Tablet & Phone Touch Web Remote
* **Responsive Busking Web UI:** Serve a touch-optimized live control interface (scene trigger pads, Grand Master, Blackout, Flash/Strobe, Tempo/Sync Tap, Group Dimmers, and Energy Auto-Pilot toggle) directly from TaktLight's existing Axum HTTP/WebSocket server (`src-tauri/src/api/`).
* **Venue-Safe Opt-In LAN Access:** Keep `127.0.0.1` loopback-only as the default; add an explicit opt-in LAN bind toggle with mandatory PIN or Bearer token authentication and a QR code quick-connect modal for tablets and phones.

### 2. OSC (Open Sound Control) In & Out
* **Native UDP OSC Bridge (`sync/osc.rs`):** Receive and transmit OSC messages over UDP for TouchOSC, Lemur, Bitfocus Companion, DAWs, and VJ software (Resolume, TouchDesigner) with low-latency routing into `RuntimeControl` and live state feedback.

### 3. Art-Net & sACN DMX Input / Merge
* **External Fader Wing & Console Merge:** Listen for incoming Art-Net or sACN universes on a background I/O task and either merge (`HTP` / `LTP`) them with TaktLight's output or map incoming DMX channels to live scene triggers, group dimmers, and Grand Master overrides.

### 4. Documentation & How-To Updates
* **Remote, OSC & DMX-In Guides:** Document Web Remote LAN security setup, OSC address maps, and Art-Net/sACN DMX-In merge recipes in the user manual, API reference, Troubleshooting FAQ, and in-app help links.

---

## Drop 13: Live Show Runner (Setlists, Cue Lists & Rig Morphing)

Equips TaktLight for full multi-song concerts, live bands, theatrical cueing, and touring across venues with different lighting rigs.

### 1. Setlist & Multi-Song Timeline Queue
* **Ordered Live Setlists:** Chain multiple timelines/songs into an ordered Setlist view with per-song notes, configurable pause-between-songs vs. auto-advance transitions, and one-click/MIDI/hotkey `Next Song` and `Previous Song` triggers.

### 2. Theatrical & Band Cue Lists (`GO` Stack)
* **Linear `GO` / `Back` Cue Stack:** Add structured Cue Lists with numbered cues, per-cue `Fade In`, `Fade Out`, `Delay`, and `Follow / Wait` times, cue notes, and jump/skip controls alongside existing busking scenes and audio timelines.

### 3. Fixture Cloning & Venue Rig Morphing
* **Non-Destructive Rig Remapping:** Clone or remap an existing show's fixtures to a different venue's fixture count or OFL profile (for example, scaling 8 pixel bars to 12 bars or swapping wash models) while automatically preserving groups, palettes, scenes, FX, and timeline clips via reversible `ShowCommand` transactions.

### 4. Documentation & How-To Updates
* **Live Show Runner Guides:** Add Setlist, Cue List (`GO` stack), and Venue Rig Morphing walkthroughs to the user manual, update `.takt.xml` schema and API/MCP docs, and wire contextual in-app help links.

---

## Drop 14: macOS Support

Brings native Apple Silicon and Intel desktop support to macOS, expanding TaktLight to Mac-based DJs and lighting designers while preserving full cross-platform parity.

### 1. Packaging, Signing & CI/CD
* **Universal / Architecture `.dmg` Builds:** Add `macos-latest` build, test, and release jobs to `.github/workflows/{ci,release}.yml` producing signed and notarized `.dmg` installers, macOS `taktlight-mcp` binaries, and Ed25519-signed Tauri updater artifacts (`latest.json`).

### 2. macOS Audio & Realtime Parity
* **CoreAudio Loopback & Scheduling:** Support macOS system audio capture (ScreenCaptureKit / CoreAudio loopback or virtual audio devices such as BlackHole) in `audio/live.rs` and add a `#[cfg(target_os = "macos")]` real-time thread priority guard in `engine/runner.rs` to maintain the `< 500 µs` p99 44 Hz jitter SLA.

### 3. Documentation & How-To Updates
* **macOS Setup & Audio Recipes:** Document macOS installation, firewall permissions, and CoreAudio loopback setup in `README.md`, the Hardware & Network Recipes, Troubleshooting FAQ, and in-app help links.

---

## Drop 15: 3D Preview & Video Pixel Mapping

Adds spatial visualization for moving-head and multi-fixture rigs alongside media-driven pixel mapping for LED bars and matrices.

### 1. MVR / GDTF Export & 2.5D / 3D Beam Preview
* **Visualizer Interop (`MVR` / `GDTF`):** Export patched fixtures, 3D stage positions, and universe assignments to **MVR** for offline pre-programming in external visualizers (Capture, Depence, Vision).
* **Lightweight 2.5D / 3D Stage Preview:** Add an optional WebGL/Canvas 2.5D/3D beam preview mode visualizing fixture Pan/Tilt aim, Zoom/Beam angle, Color, Dimmer, and Strobe directly inside TaktLight without impacting the 44 Hz Rust engine.

### 2. Video & Image Pixel Mapping
* **2D Media Sampler (`fx/media.rs`):** Sample static images, animated GIFs, procedural shaders, or live video feeds (Spout on Windows, Syphon on macOS, or NDI/pipe bridges) onto 2D LED matrices and pixel-bar arrays using existing fixture `(X, Y)` stage coordinates.

### 3. Documentation & How-To Updates
* **Visualizer & Pixel Mapping Guides:** Document MVR export workflows, 3D preview setup, and video pixel-mapping performance tips in the user manual, Troubleshooting FAQ, and in-app help links.

---

## Drop 16: Pro Redundancy

Targets mission-critical touring reliability with automatic failover between redundant show laptops.

### 1. Primary / Backup Laptop Failover
* **sACN Priority & Heartbeat Failover (`sync/failover.rs`):** Synchronize show state and live triggers between a Primary and Backup TaktLight instance so the standby machine automatically takes over DMX output via sACN priority if the primary laptop drops off the network.

### 2. Documentation & How-To Updates
* **Redundancy Guides:** Document Primary/Backup failover network topology and sACN priority configuration in the Hardware & Network Recipes, Troubleshooting FAQ, and in-app help links.
