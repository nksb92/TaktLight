# TaktLight Feature Roadmap

This document outlines the planned feature drops for TaktLight following the core Phase 1 (44 Hz DMX engine, OFL fixtures, 2D grid, palettes, procedural FX, live busking) and Phase 2 (multi-track audio timeline and offline transient detection) releases.

## Release Strategy

Features are grouped into focused, themed drops rather than mixed incremental patches. Each drop targets a single workflow domain, keeps `.takt.xml` schema migrations clean and versioned, and ships as a self-contained release.

| Drop | Theme | Status | Core Focus | Primary Architecture Touchpoints |
| :--- | :--- | :--- | :--- | :--- |
| **Drop 1** | **Timeline Pro** | Implemented | Clip keyframe automation (speed + dimmer), loop regions, section markers | `RenderPlan` phase LUTs, `.takt.xml` clip curves, Timeline canvas |
| **Drop 2** | **Live Control & Energy Auto-Pilot** | Implemented | Switchable Tempo/Sync Tap, busking speed master, MIDI controllers, live audio input, 4-tier Energy Auto-Pilot, external sync | `RuntimeControl` phase anchor & `palette_override`, `midir`, live `cpal` input + FFT, `audio/energy.rs`, `audio/autopilot.rs`, sync clocks |
| **Drop 3** | **Automation & Ecosystem** | Planned | Local HTTP/WebSocket API, MCP server wrapper, portable `.takt.zip` bundles | Local `127.0.0.1` API bridge, MCP stdio/HTTP server, archive packager |
| **Drop 4** | **Moving Heads (M7)** | Planned | 16-bit Pan/Tilt, XY Pad, motion FX, per-fixture stage bounds, Art-Net RDM | 16-bit trait quantizer, `<StageBounds>` schema, RDM packet handler |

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

## Drop 3: Automation & Ecosystem

Focuses on external scripting, AI-assisted show authoring, and portable show sharing.

### 1. Local HTTP / WebSocket API
* **Opt-In Localhost Server:** Bind strictly to `127.0.0.1` and keep disabled by default for venue network safety.
* **Two Control Surfaces:**
  * **Live Runtime Endpoints:** Trigger scenes, timelines, blackout, Grand Master, busking overrides, and Tempo/Sync Tap from Python scripts, Bitfocus Companion, Stream Deck, or DAWs.
  * **Show Authoring Endpoints:** Mutate `ShowState` (patch fixtures, edit palettes, create scenes, place timeline clips) through the same validated, undoable command pipeline used by the React UI.
* **Real-Time Boundary:** External API calls mutate show state or runtime triggers only; the 44 Hz Rust engine continues owning all frame generation and DMX output.

### 2. MCP Server for AI-Assisted Show Authoring
* **Thin Wrapper Over the Local API:** Expose show-authoring tools over MCP so AI assistants can handle repetitive setup tasks:
  * Patching multi-fixture grids and universes.
  * Generating coordinated color and dimmer palettes.
  * Populating timeline clips aligned to detected BPM and transient markers.
  * Authoring and validating custom Open Fixture Library (OFL) `.json` profiles.

### 3. Portable Show Bundles (`.takt.zip`)
* **Self-Contained Export:** Bundle `.takt.xml`, referenced custom user OFL `.json` fixture profiles, and linked audio tracks into a single archive with SHA-256 verification for reliable transfer between studio and show machines.

---

## Drop 4: Moving Heads (Roadmap M7)

Extends TaktLight from static LED, pixel-bar, tube, par, and strobe rigs to automated moving fixtures.

### 1. 16-Bit Pan/Tilt & Position Palettes
* **Trait & Quantizer Expansion:** Add normalized `Pan` and `Tilt` traits with 16-bit coarse/fine DMX channel mapping and referenceable `<PositionPalette>` presets.
* **XY Pad & Motion FX:** Interactive 2D XY Pad for live positioning plus procedural `Circle`, `Figure-8`, and `Lissajous` motion oscillators with phase spread across fixture groups.

### 2. Per-Fixture Stage Bounds (`<StageBounds>`)
* **Physical Calibration:** Per-fixture `Pan Invert`, `Tilt Invert`, `Pan/Tilt Swap`, and `Min/Max` angle bounding boxes so fixtures stay aimed at the stage and avoid blind spots or rigging obstructions.

### 3. Art-Net RDM (`ArtTodRequest` / `ArtRdm`)
* **Remote Fixture Management:** Discover RDM-capable fixtures behind Art-Net nodes and inspect or reconfigure DMX start addresses and operating modes directly from the Patch View.
