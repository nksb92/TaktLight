# TaktLight Feature Roadmap

This document outlines the planned feature drops for TaktLight following the core Phase 1 (44 Hz DMX engine, OFL fixtures, 2D grid, palettes, procedural FX, live busking) and Phase 2 (multi-track audio timeline and offline transient detection) releases.

## Release Strategy

Features are grouped into focused, themed drops rather than mixed incremental patches. Each drop targets a single workflow domain, keeps `.takt.xml` schema migrations clean and versioned, and ships as a self-contained release.

> **Post-Drop 6 Documentation Policy:** Once **Drop 6 (Documentation & How To)** ships, every subsequent drop must update the user manual, task-oriented How-To guides, API/MCP/WebSocket reference docs, troubleshooting FAQ, and contextual in-app help links as part of the release before it is considered complete.
>
> **Feature & UI Uniformity Policy:** Every feature and drop must comply with the workspace rule files (`GEMINI.md` and `.agents/rules/ui-and-feature-uniformity.md`) — enforcing canonical UI primitives, AGE Design System V1.0 color restraint, consistent terminology/interactions, one canonical control per outcome, backward-compatible `.takt.xml` schemas, and four-surface API/MCP/store parity.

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
| **Drop 9** | **Optional USB-DMX Output** | Implemented | Non-blocking ENTTEC DMX USB Pro / Mk2 & Open DMX / FTDI serial output alongside Art-Net and sACN, hot-plug device detection, per-universe USB-DMX routing (`v1.4` `.takt.xml`), REST/OpenAPI/MCP parity (no dynamic plugin ABI; Ethernet primary + OLA/Art-Net bridges for exotic dongles) | `protocol/usb_dmx.rs`, `engine/runner.rs`, `PatchView.tsx`, `TopStatusBar.tsx`, `DmxMonitor.tsx`, `docs/` |
| **Drop 9.5** | **Stabilization, Settings, Studio FX & Pro Live Console** | Implemented | 5-phase QA stabilization & UX upgrade: workspace uniformity rule enforcement, engine/API/Linux/autosave bug fixes, unified Settings modal + UI Scale (`90%–130%`) + restrained neutral chrome, 4-tile unified Studio FX + Trait-Space Step Chaser color + random sequence order/jump + Momentary Locate + 2D group dimming + fixture nicknames, collapsible Pro Live Console + Spotify-style Auto-Pilot Player Dock (3–5 effect waiting queue) + FOH Show Lock + Live FFT Spectrum, 5 Generic profiles + Patch Sheet (`CSV`/HTML/`PDF`)/Rig Check + WSLg WebDriver harness | `.agents/rules/`, `show/{spatial,xml,undo}.rs`, `audio/{live,autopilot}.rs`, `SettingsModal.tsx`, `SceneAndFxManager.tsx`, `PalettesAndControls.tsx`, `FixtureGrid2D.tsx`, `LiveControlView.tsx`, `PatchView.tsx`, `ui-driver.mjs`, `docs/` |
| **Drop 10** | **Moving Heads (M7)** | Implemented | 16-bit Pan/Tilt & `fineChannelAliases` expansion, XY Pad, procedural `Circle` / `Figure-8` / `Lissajous` `<Motion2D>` FX, Beam/Optical traits (`Zoom`, `Focus`, `Iris`, `Gobo` + rotation, `Prism` + rotation, `Frost`), `<PositionPalette>` / `<BeamPalette>`, extended color (`Amber`, `Lime`, `UV`, subtractive `CMY`) & automatic Virtual Dimmer, per-fixture `<StageBounds>`, and Art-Net 4 RDM discovery & remote configuration (`.takt.xml` v1.5, REST/OpenAPI/MCP parity) | 16-bit & beam trait quantizer, `ofl/expander.rs`, `<PositionPalette>` / `<BeamPalette>`, `<StageBounds>`, `<Motion2D>`, `protocol/rdm.rs`, `MovingHeadControlPanel.tsx`, `RdmAndStageBoundsPanel.tsx`, `docs/` |
| **Drop 10.1** | **Post-Drop-10 Stabilization, Stage Safety & Bugfix Pass** | Implemented | P0 stage-safety fixes (Art-Net zero-frame flush, Hazer cooldown/burst/disarm hardening, `#55`), P0 data-integrity & panic fixes (palette/FX delete ref safety, universe-gap panic, bearer token wipe, bundle import & save errors, `#54`), P0 Linux/Network/Sync fixes (Art-Net broadcast RX & `BindIndex`, Ableton Link `SO_REUSEPORT`, Live Audio error recovery, WebKitGTK new-track drop & pinch zoom, `#47`, `#48`, `#56`), P0 IPC/FX/FixtureBuilder fixes (`MidiTarget` serde, audio speed phase integration, Open color-wheel slot, FX evaluator & lossy builder round-trip, `#57`, `#58`), P1 Live/Studio/Timeline/Monitor bugs (`#46`, `#50`, `#59`) + lightweight UX polish (`#45`, `#49`, `#52`) | `engine/runner.rs`, `state/runtime.rs`, `protocol/{sink,artnet}.rs`, `sync/link.rs`, `audio/{live,autopilot}.rs`, `show/{undo,patch,bundle}.rs`, `midi/mod.rs`, `fx/scene.rs`, `mixer/color.rs`, `oflBuilder.ts`, `FixtureBuilder.tsx`, `HazerSafetyPanel.tsx`, `LiveControlView.tsx`, `TimelineEditor.tsx`, `DmxMonitor.tsx`, `docs/` |
| **Drop 10.2** | **Post-Refactor Data Safety, Auto-Pilot, Unicast & UI Uniformity Pass** | Implemented | P0 data-safety fixes (`loadShowSnapshot` `isDirty` reset & vanishing empty Studio banks, missing context-menu `Escape`), P0/P1 Live Auto-Pilot fixes (`Sync Tap` BPM lock protection, independent tier speed multiplier, exclusive `Colors` bank release, `color_paused_by_manual` UI cue), Studio/Patch/Monitor functional fixes (`COLOR MAPPINGS` target reset, 2D `Clear`/group input/zoom, `POSITION`/`FADER` dock ergonomics, Art-Net/sACN Unicast IP config, static-wash `Stage Bounds` hiding, Live right-sidebar crowding & Group Mixer resolution), UI uniformity/anti-redundancy pass (`Switch` primitives, `h-7` toolbar heights, single-accent restraint, Settings deduplication), and stale-doc sync (`Fixtures` polish deferred to Drop 10.5) | `useTaktStore.ts`, `src-tauri/src/lib.rs`, `audio/autopilot.rs`, `state/runtime.rs`, `SceneAndFxManager.tsx`, `FixtureGrid2D.tsx`, `PalettesAndControls.tsx`, `PatchView.tsx`, `RdmAndStageBoundsPanel.tsx`, `LiveControlView.tsx`, `EnergyAutoPilotPanel.tsx`, `SettingsModal.tsx`, `TimelineEditor.tsx`, `DmxMonitor.tsx`, `KeyboardShortcutsModal.tsx`, `docs/` |
| **Drop 10.5** | **Fixtures Workspace Redesign, Offline Database & Rust-Backed Creator** | Implemented | 3-column master-detail `Fixtures` workspace (`#60`), bundled compressed offline Open Fixture Library + Apache-2.0 QLC+ (`.qxf`) + on-the-fly GDTF (`.gdtf`) unified search (`#34`, `#60`), Rust-backed OFL-style Fixture Creator behind `+ Create Custom Fixture` (copy-on-edit forking, 7 MCP/REST fixture CRUD tools & AI-agent banner), unbounded 2D shader gizmo extents, and Bottom Nav Bar reorder (`Fixtures → Patch → Studio → Live → Monitor`, `#61`) | `crates/taktlight-engine/src/ofl/{catalog,creator,qxf,gdtf}.rs`, `offline_fixtures.zip`, `GEMINI.md`, `FixtureBuilder.tsx`, `FixtureCreatorView.tsx`, `PatchView.tsx`, `BottomNavBar.tsx`, `src-tauri/src/api/`, `crates/taktlight-mcp/`, `docs/` |
| **Drop 11** | **Stabilization, Linux/MIDI Bugfixes & Quick UX Polish** | Implemented | P0/P1 bugfixes (`OrderRule::Blocks` crash `#67`, Linux WebKitGTK MP3 drag-drop `#74`, systemic WebKitGTK `scrollTop` clipping & `Rollover Split` default `false` `#79`/`#84`, `GROUPS` `+` wiring & `Use Selection` Target `#68`, MIDI `Idle`/bank-switch/shutdown LEDs + `APC mini mk1`/`mk2` + Launchpad SysEx + momentary Flash `NoteOff` `#77` Part 1), plus quick UX & cleanup wins (Studio red active tiles & resizable bank columns `#70`, `Motion 2D` in main FX Picker `#87`, Fixtures `SplitHandle` `#78`, Settings API URLs & merged `Appearance & Layout` `#80`/`#81`, Live Pads `auto-fill` reflow `#83`, dismissible AI-agent migration banner + `Copy Prompt` `#85`) | `show/spatial.rs`, `mixer/traits.rs`, `midi/mod.rs`, `patchLogic.ts`, `TimelineEditor.tsx`, `SettingsModal.tsx`, `AutomationSettingsModal.tsx`, `StudioWorkspace.tsx`, `SceneAndFxManager.tsx`, `MovingHeadControlPanel.tsx`, `LiveControlView.tsx`, `FixtureBuilder.tsx`, `PatchView.tsx`, `docs/` |
| **Drop 11.1** | **Fixtures & Patch Clean Separation** | Implemented | Strict single-responsibility split between `Fixtures` (2-column library browser & creator only; remove `Project Fixtures` & patch handoff) and `Patch` (full-viewport 3-pane console: Left unified database picker + drag-to-grid/footer patcher, Center attached Universe tab bar + 512-ch grid + multi-select Patched Rig Table, Right full Fixture Inspector with in-place DMX Mode switching & smart neighbor shift), native `ofl/*` & `qlcplus/*` catalog resolution without `fixtures/user/` clone clutter, and slim header modals/menus (`Art-Net RDM` modal, `Export ▾`, `AI Migration` popover) | `ofl/{library,catalog}.rs`, `show/{patch,undo,bundle}.rs`, `src-tauri/src/{lib.rs,api/}`, `crates/taktlight-mcp/`, `App.tsx`, `FixtureBuilder.tsx`, `PatchView.tsx`, `RdmAndStageBoundsPanel.tsx`, `useTaktStore.ts`, `docs/` |
| **Drop 11.5** | **Studio FX Pack & Scene Stacks** | Implemented | Parallel `Scene Stack` (`FxElementDef::SceneStack`, isolated scratch-buffer LTP overrides, per-entry mute, overlap badges, Edit Scene jump) + WYSIWYG Live `Save Look as Scene Stack` (`#69`, retiring Settings `Snapshot Live` `#81`), Multi-Attribute `Step Phaser` FX (`#86`), `StepChase` `Order: Random` (32-bit Rust/TS hash) & discrete multi-color list (`#71`), Club & Stage FX Pack (`ReverseSaw`/`ExpDecay`, Comet trail, `Strobe` FX + Static Shutter dock control, `#72`), and `AudioMeter` FX (VU/Bass/24-band Spectrum, `#73`) | `show/xml.rs`, `fx/{scene,evaluators}.rs`, `state/runtime.rs`, `audio/live.rs`, `mixerLogic.ts`, `SceneAndFxManager.tsx`, `LiveControlView.tsx`, `SaveLookModal.tsx`, `SettingsModal.tsx`, `docs/` |
| **Drop 11.6** | **Architecture Refactor, Engineering Hardening & Save Look Fixes** | Implemented | Split oversized monoliths (`useTaktStore.ts`, `src-tauri/src/lib.rs`, `SceneAndFxManager.tsx`, `TimelineEditor.tsx`, `fx/scene.rs`, `show/xml.rs`; `#92`), add a workspace & CI file-size guardrail rule, add CI `cargo fmt`/`clippy` + Biome + Playwright smoke/layout audit, shared `src/components/ui/` primitives, `React.lazy` code splitting, incremental `ts-rs` Rust↔TS IPC DTO generation (`#93`), Save Look / `SceneStack` bugfixes (`#96`, `inline_overrides` blackout & modal reset), and 2D selection as default new-scene target (`#98`) | `.agents/rules/`, `GEMINI.md`, `.github/workflows/ci.yml`, `src/store/`, `src-tauri/src/commands/`, `src/components/{ui,fx,timeline}/`, `SaveLookModal.tsx`, `crates/taktlight-engine/src/{fx,show/xml,show/compiler}.rs`, `App.tsx`, `docs/` |
| **Drop 11.7** | **Studio Live FX Previews, Moving Head Limit Calibration & Getting Started** | Implemented | Live animated Studio FX previews synced to Rust engine telemetry (Step Chaser 1–8 strip, Step Phaser, AudioMeter, Strobe, Curve 1D, Motion 2D; `#97`), visual 2D safe-zone box on XY Pad + live DMX `Jog & Capture Min/Max` Moving Head calibration with multi-fixture symmetry (`#99`), and interactive 5-step `Getting Started` checklist walkthrough with workspace jumps & spotlight highlights (`#100`) | `src/components/fx/`, `MovingHeadControlPanel.tsx`, `RdmAndStageBoundsPanel.tsx`, `PatchView.tsx`, `GettingStartedTour.tsx`, `TopStatusBar.tsx`, `crates/taktlight-engine/src/state/runtime.rs`, `docs/` |
| **Drop 12** | **Pro Live Console Overhaul, Touch Remote, Pop-Out Windows & External Control** | Implemented | 2-zone `Pads & Faders` (DMX/Scene Intensity/Group Dimmer faders, remove right `Group Dimmers & Flash` box & `Flash All` everywhere) & unified `Priority (0–10)` system (default `5`, `8–10` Pass 2 override, v1.7 migration; `#75`), `Live Color Mix` (`MAIN`/`ACCENT` + `Group × Color Matrix`) & `Manual Cue List (GO)` (`#76`), Ableton-style 1-click `KEY`/`MIDI` Quick-Mapping (`#82`), `LiveFader`/`CueGo`/`CueBack` MIDI targets (`#77` Part 2), Detachable Pop-Out Windows (`↗`, `#76`/`#43.3`), Custom Live Tabs (`#43.2`), Tablet/Phone Touch Web Remote (`/remote` + opt-in LAN auth + offline SVG QR code), native Elgato Stream Deck USB driver, UDP OSC In/Out, and Art-Net/sACN DMX Input & `HTP`/`LTP` merge | `fx/scene/live_pass.rs`, `state/{runtime,cue_list}.rs`, `midi/mod.rs`, `show/{xml,undo,undo_refs}.rs`, `src-tauri/src/api/{remote,live_console_routes,external_control_routes}.rs`, `protocol/{streamdeck,dmx_input}.rs`, `sync/osc.rs`, `LiveControlView.tsx`, `components/live/*`, `ExternalControlSettings.tsx`, `qrCodeSvg.ts`, `docs/` |
| **Drop 13** | **Live Show Runner (Setlists, Advanced Cue Lists, Rig Morphing & Config Export/Import)** | Planned | Multi-song Setlist timeline queue, theatrical/band `GO` Cue Lists (extending Drop 12's `Manual Cue List` with per-cue `Delay` & `Follow / Wait` times), Timeline `Blend` vs. `Cover` clip modes, reusable Scene Groups, DAW ergonomics (Track Mute/Solo, Marquee multi-select/copy-paste, `Edit Scene` jump, `Kicks` target scope selector; `#51`, `#53`), Fixture Cloning / Venue Rig Morphing, and cross-show Export/Import of Effects (per Bank & per Project) and Fixture Setup (Patch + 2D Layout + Groups + Custom Profiles; `#44.3`) | `show/xml.rs`, `show/undo.rs`, `show/bundle.rs`, `engine/evaluator.rs`, `TimelineEditor.tsx`, `LiveControlView.tsx`, `PatchView.tsx`, `docs/` |
| **Drop 14** | **DJ Link & Hybrid Sync** | Planned | Pioneer/AlphaTheta Pro DJ Link & Denon StagelinQ ingestion, link-local NIC binding, lock-free beat/phrase sync, hybrid Energy Auto-Pilot drop anticipation, live deck status UI | `sync/{mod,prodjlink,stagelinq}.rs`, `protocol/nic.rs`, `state/runtime.rs`, `src-tauri/src/live_io.rs`, `audio/autopilot.rs`, `TopStatusBar.tsx`, `EnergyAutoPilotPanel.tsx`, `useLiveBeatPhase.ts` |
| **Drop 15** | **macOS Support & Localization (i18n)** | Planned | Native Apple Silicon & Intel `.dmg` builds, CI signing & notarization, CoreAudio loopback parity, macOS updater artifacts, and multi-language UI localization (`EN` / `DE`) with automated translation-completeness tests | `tauri.conf.json`, `.github/workflows/{ci,release}.yml`, `audio/live.rs`, `engine/runner.rs`, `src/i18n/`, `docs/` |
| **Drop 16** | **3D Preview & Video Pixel Mapping** | Planned | MVR/GDTF visualizer export, lightweight 2.5D/3D beam preview (trusses, fog, gobos, 3D followspot tracking coordinates), offline 3D Show Video Export from Timeline (`16:9`/`9:16`, muxed audio, custom logo, no watermark, `#88`), and image/shader/Spout/Syphon/NDI video pixel mapping onto 2D LED matrices | `show/export/`, 2.5D/3D preview canvas, `fx/media.rs`, `src-tauri/src/live_io.rs`, `docs/` |
| **Drop 17** | **Pro Redundancy** | Planned | Primary/Backup laptop sACN priority failover & heartbeat sync | `protocol/sink.rs`, `sync/failover.rs`, `TopStatusBar.tsx`, `docs/` |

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
* **Architectural Non-Goal (No Dynamic USB-DMX Plugin ABI):** TaktLight deliberately avoids a dynamic `.dll`/`.so` or WASM plugin interface for third-party USB-DMX hardware to preserve crash isolation, supply-chain security, and deterministic `44.0 Hz` timing. Ethernet (`Art-Net` / `sACN`) remains the primary transport; high-demand USB protocols may be added natively in Rust if needed, and exotic USB dongles are supported via external OLA / Art-Net bridges.

---

## Drop 9.5: Stabilization, Unified Settings, Studio FX Unification & Pro Live Console

Consolidates findings from full end-to-end live-show QA (`#25`–`#44` and operator usage notes) into five focused implementation phases prior to Moving Heads (Drop 10), anchored by the workspace uniformity rule file (`.agents/rules/ui-and-feature-uniformity.md`) enforced via `GEMINI.md` and CI/PR skills.

### Phase 1: Core Engine, API, Linux & Autosave Stabilization (`#25`–`#29`, `#33`, `#35`, `#36`, `#39`, `#42.1`)
* **Engine & Serialization Fixes:** Accept both `"blocks(2)"` and `{"blocks": 2}` in `OrderRule` serde (`#39`); derive `Warm White` / `Cold White` levels from RGB luminance and correlated color temperature on non-RGB bi-color fixtures (`#28`); exclude Timeline Super-Scenes (`timeline_ref != null`) from Auto Timeline candidate pools (`#26`); and add a background `60 s` dirty-check timer for `.autosave` snapshots alongside revision-count triggers.
* **Multi-Surface & Linux Parity:** Synchronize Local Runtime HTTP API (`/api/v1/runtime/*`) mutations into `EngineSnapshotDto` and `LiveControlView` (`#25`); route `POST /api/v1/show/timelines/{id}/analyze` and persisted `audio_file` Auto Timeline analysis through `symphonia` (`#26`); support Linux WebKitGTK `file://` (`text/uri-list`) audio drag-and-drop via Rust `symphonia`; and ensure 2D gizmo auto-fit updates cleanly on fixture drags across Windows and Linux.
* **Global Controls, Feedback & Accessibility:** Render severity-aware info/warning/error toasts globally (`#25`); provide global `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y` Undo/Redo and global Studio/Live `keyBindings` with text-input and modifier guards (`#25`); derive Studio MIDI labels from `showState.midi_mappings` with a Hazer lane selector in MIDI Learn (`#27`); suppress duplicate native `title` tooltips inside `<HelpTooltip>` wrappers (`#33`); fix inspector `scrollTop` resets (`#35`), stuck `GROUPS` `+` popovers (`#42.1`), 2D empty-canvas deselection (`#36`), multi-cell 2D auto-layout overlap (`#28`), Patch numeric input draft clamping (`#28`), `BottomNavBar` scroll padding, modal focus traps / `Escape` handling, Monitor lifetime vs. window dropped-frame stats + Reset (`#29`), and Playwright E2E selectors (`#28`).

### Phase 2: Unified Settings Modal, UI Scaling & Visual Color Restraint (`#31`)
* **Unified Tabbed Settings Modal (`SettingsModal.tsx`):** Consolidate scattered dropdown toggles, `AutomationSettingsModal`, and `ReleaseCheckModal` into a single visual Settings modal (`⚙` in Top Bar / `Ctrl+,`) covering **Appearance & Help** (with visual toggle previews and a global **Show Help Tooltips** toggle), **Project & Safety** (`Autosave`), **Audio / MIDI / Network Defaults**, **Automation & API**, and **Updates**, keeping `File` and `View` menus focused strictly on file actions and live workspace overlays.
* **Persistent UI Scale & Offline Typography (`#31`):** Add persistent **UI Scale** (`90%–130%` presets/slider plus `Ctrl++` / `Ctrl+-` / `Ctrl+0`), bundle local `.woff2` `DM Sans` (`font-sans`) and `Fira Code` (`font-mono`) offline assets, and enlarge typography and click targets (`28–32 px`) in dense panels such as Live I/O sub-tabs.
* **AGE Design System Color Restraint:** Audit buttons and panel chrome across all workspaces so resting controls use neutral `ink` / `slate` / `steel` surfaces, reserving accent colors (`ember`, `pine`, `cobalt`, `plum`, `signal`) strictly for active states, primary actions, and safety alerts.

### Phase 3: Studio 4-Tile FX Unification, 2D Group Clarity & Timeline Entry (`#37`, `#38`, `#40`, `#41`, `#42.2–3`, `#30`)
* **Unified 4-Tile FX Picker (`#37`):** Consolidate the 6 FX picker tiles into 4 clear choices — **`COLOR FX`** (`[2D Stage | 1D Order]`), **`DIMMER WAVE`** (`[2D Stage | 1D Order]`), **`STEP CHASER`**, and **`DIMMER STEP`** — defaulting to visual `2D Stage` gizmos with `1..N` fixture order badges in `1D Order` mode and full `.takt.xml` backward compatibility.
* **Trait-Space Step Chaser Color & Daslight `FX` Badges (`#38.1`):** Extend `StepChase` with a normalized Trait-Space **Color / Palette** mode (Chase Color + optional Background Color, working identically on 3ch RGB-only, RGB+Dimmer, RGBW, and multi-cell bars); render compact **`FX`** pill badges on modulated channel strips in `PalettesAndControls.tsx`; and fix the `SEGMENT` `0%` dimmer trap (`#30`) by hiding `SEGMENT` on 1-cell targets and initializing newly activated dimmer faders to `100%`.
* **Studio Auto-Play, `BLIND` Mode & Honest WYSIWYG Dark-Output Hint (`#40`, `#41`):** Auto-play scenes in Studio when `TX OFF` or when an explicit Studio **`BLIND`** local-preview toggle is active, and display a dismissible inline quick-fix hint whenever a playing Studio scene evaluates dark due to missing Color (`[+ Set White]`) or `0%` Dimmer (`[+ Set Dimmer 100%]`) — never injecting fake non-WYSIWYG preview values.
* **Sequence Builder Simplification, Random Order & Drag-Song-to-Studio:** Streamline `SCENE SEQUENCE` with sequence-level `Beats / Seconds` and default step duration/fade, compact 1-line draggable steps, active-step highlighting, plus seeded deterministic **Random Step Order** and optional **Random Next-Scene Jump** at sequence completion; allow dragging an audio file directly onto Studio (or clicking `+ Timeline`) to auto-create and open a Timeline Super-Scene immediately.
* **2D Group Highlighting, Patch Nicknames & Momentary Locate (`#38.2`, `#42.2–3`):** Dim non-member fixtures (`opacity: 0.25`) with a clear group border and `GROUP: name (M / N)` header badge when a Group is active (plus listing Groups under `2D View → Select`); add reversible per-fixture **Rename / Nickname** in Patch; and make **`Locate`** **Momentary (Hold-to-Locate)** by default (`Shift+Click` to latch with a prominent Top Bar `LOCATE` warning badge).

### Phase 4: Pro Live Control Console, Standalone Auto-Pilot Player & Real-Time FFT Spectrum (`#32`, `#43.1`)
* **Standalone Auto-Pilot Player Dock (`LiveControlView.tsx`, `audio/autopilot.rs`):** Elevate Energy Auto-Pilot into the primary standalone feature of the Live page via a persistent, full-width bottom player bar themed like a music player (always visible even when the right sidebar or 2D Stage Preview is collapsed):
  * **Left ("Now Playing" Effect(s)):** Distinct `lucide-react` effect icon(s) for the currently active Auto-Pilot scene/role lanes (`Wash`, `Pixel Bar`, `Blinder`, `Strobe`), active OKLAB palette swatch, and live Energy Tier badge.
  * **Center (Music-Player Transport):** Prominent circular **Play / Pause** button (`ember` when running, paused state on soft manual override), flanked by **Previous / Next Effect** and **Next Color** controls with an integrated beat-phrase progress bar.
  * **Right (Effects Waiting Queue):** Compact **3–5 item upcoming effects queue** exposed from a deterministic shuffle-bag lookahead in `AudioAutopilot` (`AutopilotStatusDto` + lock-free `RuntimeControl` skip/promote across IPC, REST/WS, OpenAPI/MCP, and `useTaktStore.ts` Web Simulation). Keep `EnergyAutoPilotPanel.tsx` in the sidebar focused strictly on profile and tier tuning to preserve one canonical control per outcome.
* **Collapsible Full-Screen Live Console & FOH Show Lock (`#32`, `#43.1`):** Add persisted draggable splitters and 1-click collapse toggles for both the **Right Sidebar** and **`LIVE 2D STAGE PREVIEW`** (keeping a slim persistent `BPM / Tap / Speed` header strip when collapsed) so `LIVE SCENE PADS` can expand to ~95–100% full screen, plus a one-click **FOH Show Lock** mode that restricts operation to `Live` only (disabling Patch/Studio edits, destructive context menus, Settings, and show loading during live gigs).
* **Live Scene Pad & Busking Upgrades (`#43.1`):** Add `S / M / L / Touch XL` pad sizing, subtle bank accent borders with high-contrast active glow, visible Hotkey / MIDI / Flash (`lucide-react`) pad badges, global **Live Fade-Time Override** (`Snap 0s | 0.5s | 2s | 4s`), and an 8-swatch **Live Quick-Color Bar** via `RuntimeControl`.
* **Real-Time Loopback FFT Spectrum Display:** Stream compact log-spaced FFT magnitude bars from Rust's `LiveAudioAnalyzer` into Live Control, replacing the plain energy bar with a live multi-band **Spectrum Display** and overlaid Energy Tier indicator (with optional toggle to classic meter).

### Phase 5: First-Time Onboarding, Pro Gig-Prep Helpers & WSLg WebDriver Harness (`#30`, `#44.1–2`)
* **Onboarding, Generic Fixtures & 2D Quick-Arrange (`#30`):** Ship 5 first-party static Generic OFL profiles (`Generic Dimmer 1ch`, `Generic RGB 3ch`, `Generic RGBW 4ch`, `Generic Dimmer+RGB 4ch`, `Generic Strobe 2ch`), an Empty-Patch Quickstart Strip (including an in-app `examples/*.takt.xml` Starter Show picker), a 2D Grid Quick-Arrange toolbar (`Line H`, `Line V`, `Arc/Circle`, `Grid`, `Distribute Evenly`), `Alt+1..5` workspace shortcuts, and high-blast-radius confirmation modals (`Delete Bank`, `Delete non-empty Track`, `MIDI Preset` overwrite) paired with non-blocking `[Undo]` toasts for single-item deletes.
* **Patch Sheet Export & 60-Second Pre-Show Rig Check (`#44.1–2`):** Add 1-click **Export / Print DMX Patch Sheet** (`CSV`, printable HTML, and formatted `PDF` sheet/table) and an interactive **Pre-Show Rig Check** stepper (`←` / `→` stepping through patched fixtures while cycling `White / Red / Green / Blue`).
* **WSLg Linux Real-App Workflow Testing:** Configure a **WSL2 / WSLg** Linux build-and-GUI verification flow and extend `real-app-workflow-test` (`ui-driver.mjs`) with a **WebKitGTK WebDriver** adapter alongside Windows WebView2 CDP, plus full post-Drop-6 documentation sync.

---

## Drop 10: Moving Heads (Roadmap M7)

Extends TaktLight from static LED, pixel-bar, tube, par, and strobe rigs to automated moving fixtures.

### 1. 16-Bit Pan/Tilt & Position Palettes (`#57.3`, `#58.2`)
* **Trait & Quantizer Expansion:** Add normalized `Pan` and `Tilt` traits with 16-bit coarse/fine DMX channel mapping and referenceable `<PositionPalette>` presets. Fix 16-bit `matrixChannels` template expansion with `fineChannelAliases` and `$pixelKey`-substituted `fine_channel_offset` in `crates/taktlight-engine/src/ofl/expander.rs` (`#57.3`).
* **XY Pad & Motion FX:** Interactive 2D XY Pad for live positioning plus procedural `Circle`, `Figure-8`, and `Lissajous` motion oscillators with phase spread across fixture groups.

### 2. Beam, Optical, Custom Channels & Extended Color Traits (`#58.2`, `#58.4`)
* **Optical Traits & `<BeamPalette>`:** Add normalized `Zoom`, `Focus`, `Iris`, `Gobo Wheel` (with rotation speed/index), `Prism` (with rotation), and `Frost` traits plus referenceable `<BeamPalette>` presets, and wire generic `channel:<name>` custom channel overrides in `FixtureTraitState` / `quantize_fixture_to_dmx` so unmapped channels no longer fall through into cell dimmer (`#58.2`).
* **Extended Color Mixing & Virtual Dimmer (`#58.4`):** Expand Stage 4 color extraction to support `Amber`, `UV`, `Lime`, and subtractive `CMY` mixing (for discharge moving heads), and add automatic **Virtual Dimmer** scaling so `Master Dimmer` scales fixtures without a dedicated hardware master dimmer channel (3ch RGB pars, RGB tubes, per-cell bars).

### 3. Per-Fixture Stage Bounds (`<StageBounds>`), Move-in-Black & Live Stage Tracking
* **Physical Calibration:** Per-fixture `Pan Invert`, `Tilt Invert`, `Pan/Tilt Swap`, and `Min/Max` angle bounding boxes so fixtures stay aimed at the stage and avoid blind spots or rigging obstructions.
* **Move-in-Black (Pre-Positioning):** Automatically pre-position Pan/Tilt, Gobo, and Color channels while dimmer is at `0` before upcoming timeline clips or cue transitions so beams do not visibly sweep across the stage during fade-in.
* **Live Stage Tracking / Followspot Targets:** Support one or more live target points dragged on the stage plan (or steered via MIDI faders) with assigned moving heads automatically solving Pan/Tilt aim, per-target zoom, and arrival-gated dimmer/color, fading cleanly back to active scenes on release.

### 4. Art-Net RDM (`ArtTodRequest` / `ArtRdm`)
* **Remote Fixture Management:** Discover RDM-capable fixtures behind Art-Net nodes and inspect or reconfigure DMX start addresses and operating modes directly from the Patch View.

### 5. Documentation & How-To Updates
* **Moving-Head & RDM Guides:** Document Pan/Tilt calibration, `<StageBounds>`, `<PositionPalette>` / `<BeamPalette>` workflows, OFL moving-head authoring, and Art-Net RDM discovery in the user manual, API/MCP docs, Troubleshooting FAQ, and contextual in-app help links.

---

## Drop 10.1: Post-Drop-10 Stabilization, Stage Safety & Bugfix Pass

Addresses P0/P1 stage-safety, data-integrity, Linux/networking, IPC/FX-engine, and UI bugs discovered in the second deep code & live QA audit (`#45`–`#50`, `#52`, `#54`–`#59`) immediately after Drop 10 and before the Drop 10.5 Fixtures Workspace overhaul.

### 1. P0 Stage Safety: Art-Net Clearing Frames & Hazer Hardening (`#55`)
* **Art-Net Clearing Zero-Frame Burst (`#55.1`):** Track previously active Art-Net universes (and include `plan.hazer_lanes` in `universe_has_active_output` in `crates/taktlight-engine/src/engine/runner.rs`) so unpatched/hazer/parked universes transmit 2–3 clearing `[0u8; 512]` `ArtDmx` frames on transition to zero, preventing Art-Net Hold-Last-Look nodes from leaving hazers stuck outputting fog after **E-STOP ALL**, per-lane disarm, burst end, or Unpark.
* **Hazer Cooldown & Burst Enforcement (`#55.2`):** Derive natural burst expiry (`start + burst_duration_sec`) when checking `cooldown_sec` in `state/runtime.rs` and reject re-triggers while a burst is already active so `max_burst_sec` cannot be bypassed.
* **Hazer Universe Validation, Disarm Safety & Panel Sync (`#55.3`–`#55.5`):** Validate or auto-create target universes in `upsert_hazer_lane`; reset `output_level = 0.0` on per-lane disarm and disable sliders while `SAFE` so re-arming cannot trigger surprise blasts; expose `cooldown_sec` and lane editing in `HazerSafetyPanel.tsx`, require confirmation before deleting an armed lane, disable the 100 ms web-sim timer in Tauri, and include active hazers in `LiveControlView` snapshot polling.

### 2. P0 Data Integrity, Backend Panic & File/Security Fixes (`#54`)
* **Referential Integrity on Delete (`#54.1`):** Block or atomically unlink/restore references in `fx_library`, `scenes[].block_refs`, and `timelines[].tracks[].clips[]` when executing `DeleteColorPalette`, `DeleteDimmerPalette`, or `DeleteFxBlock` in `show/undo.rs` so saved `.takt.xml` files can never be bricked by dangling references.
* **Non-Contiguous Universe Gap Panic (`#54.2`):** Fix `ensure_universe_cfg()` in `show/patch.rs` to insert missing universe IDs directly instead of assuming contiguous `1..=max` and panicking on `unwrap()`.
* **Bearer Token Preservation (`#54.3`):** Distinguish "keep existing token" from an explicit "Clear Token" action in `AutomationSettingsModal.tsx` / `SettingsModal.tsx` and `src-tauri/src/api/mod.rs` so toggling or applying API settings with an empty draft never silently disables authentication.
* **Bundle Import Safety (`#54.4`):** Route `File → Import Bundle (.takt.zip)` through `requestProjectAction` (unsaved-changes guard), validate XML and patch collisions before writing OFL JSONs to `fixtures/user/`, isolate extracted audio per bundle stem/hash, and refresh banks/audio/file-handle in `useTaktStore.ts`.
* **Save, Close Project & Recovery Modals (`#54.5`):** Add `try/catch` + error toasts around Tauri `Save` / `Save As` invokes; disable `output_enabled` (TX OFF) in `AppState::new_project()`; run `validate_patch_no_collisions` in `import_missing_fixture_json`; and catch/display decode errors in `MissingAudioModal.tsx`.

### 3. P0 Linux, Networking, Sync & Live Audio Fixes (`#47`, `#48`, `#56`)
* **Linux Art-Net Broadcast Discovery & SMPTE (`#56.1`):** Bind Art-Net RX socket to `0.0.0.0:6454` (keeping directed NIC TX) so Linux/BSD/macOS receives broadcast `ArtPollReply` and `ArtTimeCode` packets.
* **Art-Net 4 `BindIndex` Offset (`#56.2`):** Fix `parse_artpoll_reply()` in `protocol/artnet.rs` to read `BindIndex` at byte `211` (`buf.len() >= 212`) instead of byte `207` (`BindIp[0]`) so multi-port Art-Net 4 gateways do not overwrite port pages.
* **Ableton Link Unix Co-Existence & Early-Boot Safety (`#56.3`):** Enable `SO_REUSEPORT` on Unix in `sync/link.rs` and replace `Instant::now() - Duration::from_secs(10)` with `checked_sub`.
* **Live Audio Capture Error Recovery (`#56.4`):** Reset `enabled = false` when `open_capture_stream()` fails/times out, break the Linux `parec` infinite 1 s respawn loop with `cpal` fallback, expose `LiveAudioCapture.last_error()` in `EngineSnapshotDto`, and render `last_error` states for Audio, MIDI, and External Sync in `LiveControlView`.
* **Linux WebKitGTK Drag-and-Drop & Trackpad Pinch-Zoom (`#47`, `#48`):** Complete the Drop 9.5 `text/uri-list` audio drag-and-drop fix on `timeline-new-track-dropzone` and never fall back to `paletteSelectedSceneId` on external OS file drags (`#47`); disable native WebView pinch-zoom (`zoomHotkeysEnabled: false`, viewport meta, `gesturestart`/`gesturechange` prevention) and forward trackpad pinch gestures to Timeline / 2D Stage zoom (`#48`).

### 4. P0 IPC Parity, FX Evaluator & Fixture Builder Data-Loss Fixes (`#57`, `#58`)
* **Auto-Pilot `MidiTarget` Serde Alignment (`#58.1`):** Align Rust `MidiTarget` serde names (`#[serde(rename = "autopilot_...")]`) with TypeScript (`autopilot_toggle`, `autopilot_lock_tier`, `autopilot_next_scene`, `autopilot_next_color`) plus a contract test so Auto-Pilot MIDI Learn, bindings, and presets work end-to-end.
* **FX Engine & Color Wheel Fixes (`#58.3`, `#58.5`, `#58.6`):** Integrate `dt_beats * audio_fx_speed_scale` per tick instead of multiplying cumulative `b_local` (eliminating phase teleportation); match `"open"` color-wheel slots in `resolve_named_css_color_to_oklab`; fix `StepChase` and `Curve1D` `master_dimmer` evaluation at `u = 0.0`, `StaticTrait` `else` branch scalar dispatch, `SpatialShader2D` per-cell `master_dimmer` multiplication, and `SceneSequence` HTP 50% crossfade dip.
* **Immediate Fixture Builder Data-Loss & UX Guards (`#57.1`, `#57.2`, `#57.4`):** Preserve `dimmer16Bit`, `dimmerPosition`, strobe settings, `wheelSlots`, `channelOrder`, and `customChannels` in `parseOflJsonToDraft()`; fix 1D Y/Z (`1×N×1`, `1×1×N`) pixel-bar mode keys in `FixtureBuilder.tsx`; and add delete confirmation (checking active patch usage + bumping `fixture_library_revision`), rename/import collision protection, unsaved-changes prompts, and upper-clamped finite pixel counts ahead of Drop 10.5's full Rust-backed creator.

### 5. P1 Live, Studio, Timeline & Monitor Functional Bugs + Quick UX Polish (`#45`, `#46`, `#49`, `#50`, `#52`, `#59`)
* **Live Console & Auto-Pilot (`#59.1`, `#59.2`):** Commit BPM edits on `Enter`/blur; persist and enforce `stackableBanks` in Rust & `.takt.xml`; pass `hazerNames` to the MIDI Learn banner; block `Next Scene`/`Next Color` while Auto-Pilot is OFF; restore speed/kick-flash overrides on manual takeover; prevent Fixed Rotate inputs from unmounting on `0`; cross-clamp energy thresholds; and fix stale Managed Bank labels.
* **Studio (`#46`, `#59.3`):** Hide the redundant `TARGET` selector bar on `SCENE SEQUENCE` scenes (`#46`); scope `BEAM` Shutter edits to the selected scene instead of trapping a global Priority-3 `Open` override in `liveLayers`; add `coalesceKey` to slider and 2D Hue-Sat drags; validate hex color inputs; fix Key Mapping `Escape` cancellation and modifier/open-modal guards; and add `Escape` close + viewport clamping to context menus.
* **Timeline & DMX Monitor (`#49`, `#50`, `#59.4`, `#59.5`):** Close `Tools ▾` popover on click-outside/Escape (`#50`); reorder Timeline toolbar left-to-right (`Music → Auto Timeline → Kicks → Split / Stretch / Duplicate → Curves`) with visible shortcuts (`#49`); fix Rate-Stretch and loop ticks on `ref_scene` clips, fractional Beats duration (`0.25`, `0.5`, `1.5`), Timeline Super-Scene filtering & fade clamping in `TimelineRightInspector`, `ClipAutomationDrawer` (`t=0` duplicate, sort selection drift, `4x`/`8x` Y-axis clamp, pointer capture), and `AutoTimelinePanel` stale `loop_region` scope & modal Escape; fix DMX Monitor `PARK OVERRIDE` reset (unpark instead of park-at-0), per-universe `Clear Parked`, and `hazer_lanes` channel ownership.
* **Scene Type Icons & Plain-Language Tooltips (`#45`, `#52`):** Add consistent small `lucide-react` type icons (Static, Single FX, Multi-FX Stack, Scene Sequence, Timeline) across Studio and Live Scene Pads (`#45`), and complete a plain-language 1–2 sentence `<HelpTooltip>` pass across all menus, popovers, and FX tools (respecting Drop 9.5's global **Show Help Tooltips** setting) (`#52`).

### 6. Documentation & How-To Updates
* **Docs & Troubleshooting Sync:** Update troubleshooting entries (Linux Art-Net broadcast/firewall, Ableton Link co-existence, Hazer safety interlocks), keyboard shortcuts, and workspace guides to match the stabilized behavior.

---

## Drop 10.2: Post-Refactor Data Safety, Auto-Pilot, Unicast & UI Uniformity Pass

Addresses verified data-loss, Auto-Pilot, Studio/Patch/Monitor workflow, UI uniformity/anti-redundancy, and documentation drift findings discovered in the post-Drop-10.1 real-app workflow audits (`SCENE_CREATION_FINDINGS.md`, `LIVE_PAGE_FINDINGS.md`, `REMAINING_PAGES_FINDINGS.md`) before starting the Drop 10.5 Fixtures Workspace overhaul. *(Legacy `Fixtures` builder polish items are intentionally deferred to Drop 10.5's full redesign; locale-aware formatting is deferred to Drop 14.)*

### 1. P0 Data Safety & Studio Bank Persistence (`useTaktStore.ts`, `SceneAndFxManager.tsx`)
* **Fix `isDirty` Silent Wipe Race:** Stop background `externalShowChanged` refreshes in `applyEngineSnapshot()` / `loadShowSnapshot()` from unconditionally passing `{ markClean: true, replaceBanks: true }`; honor `ShowSnapshotDto.is_dirty` from Rust and track in-flight local command revisions so `File → New Project` always triggers the unsaved-changes confirmation modal when edits exist.
* **Preserve Empty Studio Banks & Context-Menu `Escape`:** Preserve empty user-created banks across snapshot refreshes (avoiding orphaned `bank_energy_tiers` / `bank_colors` metadata) and add the missing `keydown` `Escape` handler to Bank/Scene context menus in `SceneAndFxManager.tsx`.

### 2. P0/P1 Live Auto-Pilot & Tempo Lock Integrity (`src-tauri/src/lib.rs`, `audio/autopilot.rs`, `state/runtime.rs`)
* **Honor `Sync Tap` BPM Lock & Separate Speed Master:** Guard live audio PLL nudges (`src-tauri/src/lib.rs`) against `TapSyncMode::SyncTap` so `BPM (LOCKED)` is never overwritten by audio beat tracking; compose Auto-Pilot's per-tier speed multiplier separately from the operator's `RuntimeControl` busking `Speed Master` (and restore clean state on stop).
* **Exclusive `Colors` Bank Release:** Release already-active manual scenes in the matching Studio `Colors` bank whenever Auto-Pilot triggers a color scene in `__autopilot_color__` so two scenes never remain `ACTIVE` simultaneously in an exclusive bank.
* **Manual Override Clarity (`color_paused_by_manual`):** Surface a clear UI indicator when a manual `Colors` bank click yields only color rotation (`color_paused_by_manual`) while FX Auto-Pilot continues, and align manual-override behavior + docs for non-Color FX banks.

### 3. P1 Studio, Patch, Live & Monitor Functional Fixes
* **Studio Scene & 2D Stage Ergonomics:**
  * Preserve `selectedScene.target_group` when adding `COLOR MAPPINGS` (2D Stage FX) instead of resetting to `All Fixtures` via stale `fxTargetGroup`.
  * Enable 2D toolbar `Clear` when `activeGroupFilterId` is active; clear `quickGroupName` after group creation; stop group creation from resetting 2D zoom to `100%`.
  * Switch the right inspector back to `FX Rack` when creating a new scene; clarify `×` (close/back) vs. trash (delete active FX layer).
  * Expand `POSITION` tab layout height in the bottom dock and unify its `TARGET` selector with Studio selection; consolidate the `FADER` tab (remove duplicate inline Color Palette builder, label Dimmer Palette inputs cleanly, and surface Dimmer Palettes consistently).
* **Patch Art-Net & sACN Unicast + Stage Bounds Scoping:**
  * Add **Broadcast / Unicast** (Art-Net) and **Multicast / Unicast** (sACN) mode + target IPv4 address inputs to the Universe Protocol bar in `PatchView.tsx` (matching documented capabilities).
  * Hide `Stage Bounds (Pan / Tilt Limits)` when the selected fixture has no Pan/Tilt traits, and improve Patch inspector placement/discoverability.
* **Live Control Sidebar Layout & Group Mixer Resolution:**
  * Improve `1440×900` Live right-sidebar discoverability (prevent `FFT SPECTRUM` clipping and `MIDI`/`Sync`/`Atmo` sitting below the fold; add scroll cue for Group Dimmers overflow; hide empty-state card in `Atmo` while the `+ Add Lane` form is open).
  * Resolve the **Group Mixer Strips** gap (either re-expose per-group `Hue Shift`, `Saturation`, `Strobe`, `Full`/`Excl Full`, `Flash`/`Excl Flash`, and group `Blackout` in `LiveControlView.tsx`, or formally scope Live Group strips to Dimmer-only and update docs).
* **Monitor Channel Park Ergonomics:** Clarify `Park Channel Value` numeric editing vs. the `Park` / `Unpark` button in `DmxMonitor.tsx` so typing a value doesn't unexpectedly flip the primary button to `Unpark` on the next click.
* **Release Build Warning Hygiene (`src-tauri/src/lib.rs`):** Gate `DebugDialogOverride` behind `#[cfg(any(debug_assertions, test))]` and the `run_file_dialog` override branch behind `#[cfg(debug_assertions)]` (removing the release stub) so `--release` builds compile cleanly without `dead_code` warnings on `DebugDialogOverride::Path` and `DebugDialogOverride::Cancel`.

### 4. UI Uniformity, Anti-Redundancy & Visual Polish (`.agents/rules/ui-and-feature-uniformity.md`)
* **Strict Anti-Redundancy Deduplication:** Remove `Next Scene` / `Next Color` transport buttons from `Settings → Auto-Pilot` (`EnergyAutoPilotPanel.tsx`); deduplicate `Automatic Show Autosave`, `DMX Universe Rollover Split`, and `Network DMX Output Interface` between Settings and `File` / `Patch` / `TopStatusBar`; deduplicate `GROUPS` bar / `SELECTIONS` list and `Clear`/`Clr`/`None` controls in 2D View.
* **Canonical Primitives & Restraint:** Replace remaining raw HTML checkboxes (`COLOR MAPPINGS`, `CHASER FX`, `Stage Bounds`) and `ON`/`OFF` text pills (`Bank` stackable toggle, `MIDI` `Pickup`/`LED Feedback`, `Settings` tabs) with the shared `Switch` primitive; enforce single-accent restraint per panel (`Timeline`, `2D View`, `FX Rack`, `Beat Sync`, `MIDI`, `Auto-Pilot`) and uniform `h-7` toolbar button heights.
* **Readability & Micro-Polish:** Align FX tile vs. tab naming (`COLOR FX` / `DIMMER WAVE` / `STEP CHASER` / `DIMMER STEP`), add a canvas-level `BLIND` preview banner, enlarge `COLOR` `FAVORITES` swatches and widen truncated selects (`FIXTURE MODE`, `2D Pattern`, `Target Channel`, `SCENE SEQUENCE`), fix `"1 clips"` grammar typo and `SCENE SEQUENCE` `Beats`/`s` fade unit mismatch, replace raw Unicode arrows in Timeline Curves with `lucide-react` icons, improve contrast on red destructive buttons and MIDI pad badges, and fix `KeyboardShortcutsModal` `UI Scale` label wrapping.

### 5. Documentation & How-To Sync
* **Workspace & Show-Programming Guides:** Remove stale `View →` menu references (`docs/guide/workspaces.md`, `docs/howto/show-programming.md`), update `Live → Moving Heads` to `Studio → Scene Controls → POSITION`, document `BEAM` and `FADER` tabs, align `Fade` vs. `Fade In` / `Fade Out`, and clarify `AUTO · PAUSED` vs. Color-bank manual override behavior.

---

## Drop 10.5: Fixtures Workspace Redesign, Offline Database & Rust-Backed Creator (`#34`, `#60`, `#61`)

Scheduled after **Drop 10 (Moving Heads)** and **Drop 10.1–10.2 (Stabilization)** so every static and automated trait in the Open Fixture Library (`Intensity`, `RGB/RGBAW+UV/CMY`, `WW/CW`, `Virtual Dimmer`, `ShutterStrobe`, `WheelSlot`, `Multi-Cell`, `16-bit Pan/Tilt`, `Zoom`, `Focus`, `Iris`, `Gobo`, `Prism`, `Frost`) works natively out of the box and the `Fixtures` tab becomes a fast, technician-first workspace.

### 1. 3-Column Master-Detail `Fixtures` Workspace & Unified Multi-Source Browser (`#34`, `#60`)
* **Left Column (`Project Fixtures`):** Keep the always-visible overview of all loaded/project fixtures with `4× patched` / `Unused` badges and safe quick actions (`Patch to Show`, `Clone & Edit`, `Export JSON`, confirmed `Delete`).
* **Center Column (`Unified Fixture Database`):** Single unified search bar merging:
  1. **Open Fixture Library (OFL — MIT / CC-BY-4.0):** Bundled 100% offline inside the installer (~4,000+ profiles, updating `GEMINI.md` to permit the compressed release pack).
  2. **QLC+ Fixture Library (`.qxf` — Apache-2.0):** Bundled 100% offline via an automated release-time Rust `.qxf → OFL` converter for deep DJ/club/budget fixture coverage (Stairville, Eurolite, Showtec, Varytec, etc., with upstream license/notice attribution).
  3. **GDTF / GDTF Share (`DIN SPEC 15800`):** Optional online GDTF Share search + local `.gdtf` / `.qxf` / `.json` drag-and-drop import via an on-the-fly Rust converter (`< 5 ms`), saved permanently offline in `fixtures/user/` and `.takt.zip` bundles.
  * Includes global **`★ Favorites` (`My Rig`)**, category/channel-count filters, deduplicated source badges (`OFL` / `QLC+` / `GDTF`), and a prominent **`+ Create Custom Fixture`** CTA.
* **Right Column (`Fixture Details & Import Settings`):** Interactive DMX mode comparison tabs (`3ch` | `6ch` | `12ch`), clean channel list (`Ch 1 .. N`), optional **Default Group** and **Alias Prefix** presets carried into `Patch`, and 1-click **`Add to Project / Patch`** or **`Edit / Use as Template`**.

### 2. Streamlined Rust-Backed OFL-Style Fixture Creator (`#60`, structurally resolves `#57`)
* **Rust as Single Source of Truth:** Move OFL parsing, round-trip editing, schema validation, matrix/channel expansion, and JSON generation into `crates/taktlight-engine/src/ofl/` (retiring the lossy TypeScript builder `src/lib/oflBuilder.ts`) to guarantee 100% parity with the 44 Hz DMX engine.
* **Focused Creator UX:** Place the creator behind **`+ Create Custom Fixture`** and non-destructive Copy-on-Edit **`Edit / Use as Template`** from any search result — offering quick-start templates, drag-and-drop visual channel list, capability range & color-wheel slot editors, 16-bit coarse/fine pairing, human-readable matrix ordering (`Per Pixel` vs. `Per Channel`, `Z`-axis under *Advanced*), multi-mode matrix assembly, clean right-pane DMX Channel Map summary, and `Export OFL JSON`.

### 3. AI-Agent MCP / REST Fixture Tools & Discoverable Banner (`#60`)
* **Structured Fixture API & MCP Tools:** Expose `search_fixture_database`, `get_fixture_profile`, `validate_fixture_profile`, `create_or_update_fixture`, `clone_fixture_from_database`, `import_fixture_file` (`.json`/`.gdtf`/`.qxf`), and `delete_fixture` across Tauri IPC, Local HTTP/OpenAPI, and `crates/taktlight-mcp`, bumping `fixture_library_revision` for instant live UI sync.
* **Discoverable AI-Agent Tip Banner:** Add a subtle, dismissible banner in `Fixtures` / Creator explaining how to feed PDF/photo DMX manuals to Antigravity, Claude Code, or any MCP agent, with a direct `[ Setup MCP / API → ]` shortcut into Settings.

### 4. Bottom Navigation Bar Workflow Order (`#61`)
* **Natural Left-to-Right Show Flow:** Reorder `src/components/BottomNavBar.tsx` (and `Alt+1..5` shortcuts) from `Patch → Studio → Live → Fixtures → Monitor` to **`Fixtures → Patch → Studio → Live → Monitor`**, matching the real-world setup order once `Fixtures` is the primary library browser.

### 5. Unbounded 2D Shader Gizmo Extents
* **Remove Hard `2.0` Half-Extent Cap:** Remove the `2.0` upper clamp on `box_half_x` / `box_half_y` in `crates/taktlight-engine/src/fx/evaluators.rs` (`resolve_gizmo_half_extents`), `src/lib/mixerLogic.ts` (`resolveGizmoHalfExtents`, `computeTargetGizmoBounds`), and `src/components/FixtureGrid2D.tsx` (`shader_scale`, `shader_scale_x`, `shader_scale_y` drag handlers), keeping only the `0.05` minimum and finite-value guard so the 2D gizmo can be dragged across wide tube/pixel-bar rigs that exceed `4.0` normalized canvas units.

### 6. Documentation & How-To Updates
* **OFL/QLC+/GDTF Browser & Creator Guides:** Update `GEMINI.md`, Quickstart, Workspace Reference, Custom Fixture Authoring, and MCP/API docs to cover the redesigned `Fixtures` workspace, unified database search, Rust-backed creator, new MCP fixture tools, and updated Bottom Nav order.
* **README Images & Documentation Refresh:** Regenerate stale `README.md` screenshots to reflect the current UI (including the redesigned `Fixtures` workspace, updated Bottom Nav order, and Drops 9–10.5 features) and review/update `README.md` documentation prose accordingly.
* **Architecture Reference Catch-Up (Fix Needed):** Update `docs/ARCHITECTURE.md` (currently stopping at Section 13 / Drop 8 and `.takt.xml` `v1.3`) to document Drop 9–10.2 additions and `.takt.xml` `v1.4`/`v1.5` schemas (`CURRENT_SHOW_SCHEMA_VERSION = "1.5"`).

---

## Drop 11: Stabilization, Linux/MIDI Bugfixes & Quick UX Polish (`#67`, `#68`, `#70`, `#74`, `#77` Part 1, `#78`–`#81`, `#83`–`#85`, `#87`)

Prioritizes P0/P1 bugfixes, Linux WebKitGTK stability, MIDI LED bugfixes, and high-impact Studio/Live/Settings/Fixtures UX cleanups immediately following Drop 10.5 (closing out the Drop 10 series).

### 1. P0/P1 Core, Linux WebKitGTK & MIDI Bugfixes (`#67`, `#74`, `#77` Part 1, `#79`, `#84`)
* **`OrderRule::Blocks` UI Crash (`#67`):** Implement explicit `Serialize` via `Display` on `OrderRule` in `crates/taktlight-engine/src/show/spatial.rs` so `OrderRule::Blocks(k)` serializes as `"blocks(k)"` (with a unit test), and add a defensive guard/normalizer in `computeOrderU` (`src/lib/patchLogic.ts`).
* **Linux WebKitGTK 4.1 MP3 Drag-and-Drop (`#74`):** Fix external OS audio file drops on WebKitGTK 4.1 via native Tauri/GTK OS drop handling (or migrating internal drag-and-drop to pointer events so `dragDropEnabled: true` can be enabled) and avoid misleading "Unsupported file drop" errors when WebView redacts drop payloads.
* **Systemic WebKitGTK `scrollTop` Clipping & Safe Rollover Default (`#79`, `#84`):** Separate `flex-col` from `overflow-y-auto` scroll containers and reset/clamp `scrollTop` on tab, filter, and pad-size changes across `SettingsModal.tsx`, `LiveControlView.tsx`, and affected dynamic scroll containers app-wide. Default `DMX Universe Rollover Split` to `false` (OFF) in `src-tauri/src/lib.rs` and `src/store/useTaktStore.ts`.
* **MIDI Output LED & Momentary Flash Bugfixes (`#77` Part 1):** Add `Idle` LED state to `MidiBindingDef` and clear previously lit LEDs on MIDI bank switch, disconnect, and app shutdown (`crates/taktlight-engine/src/midi/mod.rs`); split `APC mini (mk1)` vs. `APC mini mk2` (`0x96` full brightness) presets and send Novation Launchpad Programmer-Mode SysEx on connect; fix momentary Flash `SceneTrigger` latching on `MidiEvent::NoteOff`.

### 2. Studio, Live & Fixtures UX Improvements (`#68`, `#70`, `#78`, `#83`, `#85`, `#87`)
* **Expose `Motion 2D` in Main FX Picker & Inspector (`#87`):** Place `Motion 2D` (`Circle`, `Figure-8`, `Lissajous`) directly alongside `Curve 1D`, `Step Chase`, `2D Shader`, and `Scene Sequence` in `SceneAndFxManager.tsx` while keeping static Moving Head authoring (16-bit XY Pad, Position Presets, Beam controls) in the bottom dock (`EDIT → POSITION` / `BEAM`, with an optional *"+ Add Motion 2D FX"* shortcut).
* **2D Selection → `GROUPS` `+` & Scene `Target` (`#68`):** Wire `GROUPS` `+` (`handleSaveGroup`) to `selectedFixtureIds` in Fixtures mode with a selection count badge; add `Current Selection` / `Use Selection` to Scene `Target` backed by comma-separated `TargetRef` support in `resolve_target_cells_and_fixtures` (Rust + TS, avoiding hidden auto-groups); highlight/pulse `Target` specifically when the active 2D selection or group differs from the edited scene's target.
* **Studio Bank Columns & Red Active Tiles (`#70`):** Remove per-tile Play/Stop buttons in Studio bank columns, use a full red active background for running scenes, and add drag-resizable bank column widths. Keep left-click on the tile body as **select for editing only**, toggling Play/Stop via the thin left status/color edge strip, `Shift+Click`, or the Inspector header button to prevent accidental live flashes or stopping a running scene while editing.
* **Dynamic Live Scene Pad Reflow (`#83`):** Replace viewport-based grid columns in `PAD_SIZE_GRID` (`LiveControlView.tsx`) with container-adaptive `repeat(auto-fill, minmax(..., 1fr))` so pads reflow smoothly when resizing the split pane.
* **Fixtures `SplitHandle` & AI-Agent Migration Banners (`#78`, `#85`):** Add persisted `<SplitHandle>` resizing across the `Fixtures` workspace panes (`#78`) and a subtle, permanently dismissible AI/coding-agent migration hint banner with a 1-click `Copy Prompt` button in `Fixtures` (OFL JSON conversion) and `Patch` (`.takt.xml` show migration from Daslight/QLC+) (`#85`).

### 3. Settings Simplification (`#80`, `#81` Part 1)
* **Clean Endpoint URLs (`#80`):** Simplify `Settings → Automation & API` (`AutomationSettingsModal.tsx`) to server controls plus copyable Endpoint URLs (`REST`, `MCP`, `OpenAPI`) and an optional collapsed generic `<details>` snippet, retiring per-client snippet tabs.
* **Merge `Workspace & View` into `Appearance & Layout` (`#81` Part 1):** Replace the oversized 2-toggle mini-map in `SettingsModal.tsx` with 2 standard `SettingsSwitch` rows plus `Reset Layout` and merge into `Appearance & Layout`. *(Removing `Snapshot Live` from Settings completes in Drop 11.5 once `#69` ships.)*

### 4. Documentation & How-To Updates
* **Docs & Troubleshooting Sync:** Update workspace, Settings, MIDI controller preset, and Linux troubleshooting docs to match the stabilized behavior.

---

## Drop 11.1: Fixtures & Patch Clean Separation

Eliminates the overlapping responsibilities between `Fixtures` and `Patch` and replaces the vertically scrolling card stack in `Patch` with a cohesive full-viewport 3-pane console matching `Fixtures`, `Studio`, and `Live`.

### 1. Strict Single-Responsibility Tab Split & Native Offline Catalog Resolution
* **Pure 2-Column `Fixtures` Workspace (`FixtureBuilder.tsx`):** Focus `Fixtures` exclusively on fixture profile discovery, inspection, import (`.json` / `.qxf` / `.gdtf`), and authoring (`+ Create Custom Fixture`). Remove the `Project Fixtures` left column, `ALIAS PREFIX` / `DEFAULT GROUP` inputs, and `Patch to Show` handoff controls, leaving a clean 2-column resizable layout:
  * **Left Column (`Unified Fixture Database`):** Search across all profiles with `All | Custom | Standard | OFL | QLC+ | ★ Favorites` filter pills plus category and channel-range filters.
  * **Right Column (`Profile Inspector`):** Interactive DMX mode comparison tabs, expanded channel/trait table, `★ Favorite`, `Edit Fixture` / `Edit as Template`, `Export JSON`, and confirmed `Delete` (for `Custom` profiles).
* **Zero-Clutter Native Catalog Resolution (`ofl/{library,catalog}.rs`, `show/bundle.rs`):** Allow `<Fixture profile="..." />` and `FixtureLibrary` to resolve `ofl/*` and `qlcplus/*` catalog IDs directly from the embedded `offline_fixtures.zip` on demand without copying unmodified database profiles into `fixtures/user/`. Keep `fixtures/user/` (`Custom`) strictly for user-created, user-edited, or user-imported profiles (while maintaining full backward compatibility with older shows referencing `user/*.json` and embedding referenced profile JSON snapshots inside `.takt.zip` exports for archival portability).

### 2. Full-Viewport 3-Pane `Patch` Console (`App.tsx`, `PatchView.tsx`)
* **Full-Viewport Console Shell:** Add `patch` to `isFullViewportWorkspace` in `App.tsx` with persisted `<SplitHandle>` pane widths (resettable via `Settings → Reset Layout`) and a single slim workspace header bar matching `Fixtures`:
  * **Header Left:** `Patch` title, live patched fixture/universe summary badge, and `Patch Docs` `<HelpLink>`.
  * **Header Right:** `Rig Check`, `RDM` (modal trigger), `Auto-Detect Categories`, `Export ▾` dropdown (`CSV` + `Print / PDF`), and a compact `AI Show Migration` popover (retiring the full-width top orange banner in `Patch`).
* **Left Pane (`Fixture Picker & Patch Dock`):**
  * Search the entire unified offline database (`Standard + Custom + OFL + QLC+`) directly inside `Patch` with `All | ★ Favorites | In Show` quick filters (plus a `+ Create / Import in Fixtures →` jump link when a search returns 0 matches).
  * Support **both** dragging a profile directly onto any 512-channel grid cell (with live collision/rollover ghost preview) **and** a compact bottom **Patch Controls** footer (`Mode`, `Qty`, `Name Prefix`, optional `Group`, auto-filled next-free or grid-clicked `Universe` / `Address`, and `Patch` button).

### 3. Attached Universe Navigator, 512-Channel Grid & Multi-Select Patched Rig Table
* **Attached Universe Header & Tab Bar (Center Top):** Attach the **Universe Tab Bar** (`U1`, `U2`, `…`, `+ Universe`) directly to the top of the Center Universe card (eliminating the disconnected top-of-page stepper). Show **1 spacious 512-channel grid** by default with an optional **`Dual View`** toggle for checking universe rollover splits, keeping per-universe Protocol configuration (`Art-Net` / `sACN` / `USB-DMX` Broadcast/Multicast/Unicast) and `Rollover` switch directly in the active Universe header. Render the `Quickstart` & `Starter Shows` onboarding card inside the Center empty state only when `0` fixtures are patched.
* **Scrollable Patched Rig Table (Center Bottom):** Below the 512-channel grid, render a structured scrollable table (`Addr`, `Name`, `Profile / Mode`, `Category`, `Locate`, `Unpatch`) with a `This Universe | All Universes (N)` scope toggle and `Ctrl/Shift+Click` multi-select for batch `Auto-Pilot Category`, `Calibration`, or `Unpatch` operations.

### 4. Full Right Fixture Inspector & In-Place DMX Mode Switching
* **Single Canonical Fixture Inspector (Right Pane):** Consolidate all per-fixture properties into the Right Pane (removing duplicate inline `Rename` and `Move` icon buttons from table rows):
  * `Name` editing, direct numeric `Universe` + `Start Address` move (validated via `MoveFixturePatch`), `Locate` / `Unpatch`, and an `Inspect / Edit Profile in Fixtures →` jump link.
  * In-place **`DMX Mode`** switcher backed by a reversible `ShowCommand` across all four control surfaces (Tauri IPC, Local HTTP/OpenAPI/WS, MCP, and `useTaktStore.ts` Web Simulation): switches immediately when channels are free, or offers a 1-click **`Shift Following Fixtures`** / **`Move to Next Free Spot`** atomic Undo transaction when switching to a wider mode collides with adjacent fixtures.
  * `Auto-Pilot Category`, `Dimmer & White Calibration` (`Gamma`, `Min/Max Dimmer DMX`, `White Mode`, `White Gain`), and `Stage Bounds` (shown automatically for fixtures with Pan/Tilt traits), supporting batch updates when multiple fixtures are selected.
* **Dedicated `Art-Net RDM` Modal (`RdmAndStageBoundsPanel.tsx`):** Move `Art-Net RDM Discovery & Remote Management` out of the main scroll flow into a clean modal dialog (`Esc` / focus-trapped shared shell) opened from the `Patch` header bar.

### 5. Documentation & How-To Updates
* **Workspace, Quickstart & API/MCP Docs:** Update `docs/FEATURES.md`, `docs/ARCHITECTURE.md`, `docs/guide/{quickstart,workspaces}.md`, `docs/howto/{hardware-and-network,show-programming,api-and-mcp,troubleshooting}.md`, and `src/lib/helpLinks.ts` to reflect the 2-column `Fixtures` library, 3-pane `Patch` console, native `ofl/*`/`qlcplus/*` resolution, and in-place DMX mode switching.

---

## Drop 11.5: Studio FX Pack & Scene Stacks (`#69`, `#71`, `#72`, `#73`, `#81` Part 2, `#86`)

Expands TaktLight's core Studio authoring and procedural FX engine with parallel composite scenes (`Scene Stack`) and the most requested club/stage FX primitives, establishing the foundation for Drop 12's Live Console Overhaul.

### 1. Parallel `Scene Stack` & Live `Save Look as Scene Stack` (`#69`, `#81` Part 2)
* **Isolated Scratch-Buffer `Scene Stack` (`FxElementDef::SceneStack`):** Evaluate non-muted child scenes in parallel into an isolated scratch buffer at internal `alpha = 1.0` with strict bottom-overrides-top **LTP** conflict resolution per touched trait category (`dimmer`, `color`, `shutter`, `position`, `beam`), then blend the finished stack once onto outer state with `stack_alpha` (preventing crossfade bleed-through and HTP dimmer swallowing).
* **Authoring UX & Safety:** Support drag-and-drop reordering, per-entry mute toggles, inline target labels + fixture-overlap badges, direct `Edit Scene` jump, hidden scene-level `TARGET` bar, cycle prevention, and delete-reference warnings. Allow `Loop`/`Bounce`/`OneShot` `Scene Sequence`s inside a `Scene Stack`, while disallowing `manual_go` Cue Lists inside stacks.
* **WYSIWYG Live `Save Look as Scene Stack`:** Add a 1-click Live toolbar capture dialog storing `SceneStackEntryDef { scene_id, muted, weight }` plus optional `inline_overrides: Vec<FxElementDef>` directly on `SceneStack` (zero auto-generated clutter scenes), with auto-flattening of active stacks, per-item checkboxes, create-new or update-active-stack modes, and phase-preserving seamless handover. Retires `Snapshot Live` from Settings (`#81` Part 2).

### 2. `StepChase`: `Order: Random` & Discrete Multi-Color List (`#71`)
* **Deterministic `Order: Random`:** Use a 32-bit integer hash (`u32::wrapping_mul` in Rust, `Math.imul` in TS) for bit-identical Rust/TS preview parity and evaluate a clean per-step temporal envelope (with 1-step lookback for smooth lingering sparkles).
* **Discrete Multi-Color Assignment:** Add `chase_colors: Vec<String>` alongside existing single-color/palette fields with `Cycle`, `Random (per Step)`, and `Random (per Fixture)` assignment modes.

### 3. Club & Stage FX Pack (`#72`)
* **`Curve1D` Impulse Waveforms:** Add `ReverseSaw` and normalized unipolar `ExpDecay` (reusing `duty` for decay steepness so `p = 1.0` hits exact `0.0`), keeping impulse waveforms unipolar `[0..+amplitude]` even when `op == Add`.
* **Asymmetric `StepChase` Comet / Trail:** Add separate `lead_fade` / `tail_fade` controls using signed ring distance for crisp leading heads and lingering scanner tails.
* **Dedicated `Strobe` FX & Static Shutter Control:** Add a Studio dock **Static Shutter / Strobe** control alongside Master Dimmer, plus a dedicated `Strobe` FX (Sync & Async/Random modes, Rate, Duty, optional Flash Color) defaulting to **Software Phase-Synced** (snapping high frequencies `> 11 Hz` to clean 44 Hz loop divisors) with **Hardware Shutter** opt-in.

### 4. `AudioMeter` FX (`#73`)
* **Native Audio-Reactive Meter (`FxElementDef::AudioMeter`):** Forward `mid_energy` and `spectrum_bands: [f32; 24]` from `LiveAudioAnalyzer` into `RuntimeControl`, supporting `Bass`, `Full (RMS)`, `Mid`, `High`, and `Spectrum (Multi-Band)` sources across Classic VU, Single Color, and Palette modes.
* **Timeline Fallback & Symmetry:** Feed `AudioMeter` from Timeline audio playback when no live mic/loopback capture is active, compute peak-hold dots in `u`-space so `Mirror` and `Center Out` stay symmetric, Max-Pool adjacent FFT bins when targeting `< 24` cells, and restrict synthetic beat preview strictly to Studio.

### 5. Multi-Attribute `Step Phaser` FX (`#86`)
* **Synchronized Multi-Attribute Generator:** Add **`Step Phaser`** directly in the main FX Picker with 2..N steps driving only touched attributes (`Dimmer`, `Color`, `Pan/Tilt` or Position Preset, `Zoom/Focus/Shutter`), per-step transitions (`Snap`, `Linear`, `Smooth / Sine`) and relative step width/hold, BPM speed, `0°–360°` phase spread, and existing `Order` rules (forward-compatible with Drop 12's `"var:main"` / `"var:accent"` live color variables).

### 6. Documentation & How-To Updates
* **FX & Scene Stack Guides:** Document `Scene Stack`, Live `Save Look`, `Step Phaser`, `StepChase` Random/Multi-Color/Comet, `ReverseSaw`/`ExpDecay`, `Strobe` FX + Static Shutter, and `AudioMeter` FX across the user manual, `.takt.xml` schema docs, API/MCP specs, and in-app help links.

---

## Drop 11.6: Architecture Refactor, Engineering Hardening & Save Look / Selection Fixes (`#92`, `#93`, `#96`, `#98`)

Prepares the codebase for Drop 11.7, Drop 12 (Live Console Overhaul, Pop-Out Windows & External Control), and Drop 13 (Timeline DAW Ergonomics) by decomposing the largest Rust and TypeScript monoliths, adding a binding file-size guardrail rule, closing CI blind spots, introducing shared UI primitives and typed Rust↔TS IPC bindings, and resolving the `Save Look` / `SceneStack` P1 bug and Studio 2D selection default UX.

### 1. Save Look & Scene Stack P1 Bugfixes & Studio Selection Default (`#96`, `#98`)
* **Exempt Container Blocks from `MissingTargetGroup` (`#96`):** Update `compile_show` in `crates/taktlight-engine/src/show/compiler.rs` (both Scene and Timeline validation loops) so pure delegation/container `FxBlock`s containing only `SceneStack` / `SceneSequence` elements do not require a redundant `target_group`, and preserve existing `target_group` on update in `SaveLookModal.tsx`.
* **Fix `Save Look & Switch` Dark-Output Bugs (`#96`):** Fix `inline_overrides` evaluation in `crates/taktlight-engine/src/fx/scene.rs` so `op: "scale"` overrides (such as Group Dimmer overrides) scale the evaluated stack instead of multiplying a zero-initialized scratch buffer to `0.0` and LTP-overwriting the stack dimmer; preserve per-group/per-target override targeting; and reset `SaveLookModal.tsx` local state whenever the modal opens so switching to the newly saved stack immediately produces the expected live output.
* **2D Selection as Default Scene Target (`#98`):** Default newly created scenes in Studio to the active 2D fixture selection (or active Group, falling back to `All` only when nothing is selected). Remove the separate **`Use Selection`** button next to the Scene Target dropdown while keeping **`Apply Current Selection (N)`** as an option inside the `Target` dropdown for retargeting existing scenes.

### 2. Monolith File Rework (`#92`)
* **`src/store/useTaktStore.ts` → Domain Slices:** Decompose into focused Zustand slices (`show`, `patch`, `live`, `timeline`, `audioMidi`, `ui`) while preserving the existing `useTaktStore` public hook API and Web Simulation fallback.
* **`src-tauri/src/lib.rs` → Domain Command Modules:** Move `#[tauri::command]` handlers into `src-tauri/src/commands/{show,patch,fixtures,dmx,live,audio,midi,window}.rs`, keeping `lib.rs` focused on app bootstrap and state registration.
* **`src/components/SceneAndFxManager.tsx` → Subcomponents:** Extract the bank/scene grid and individual FX inspectors into `src/components/fx/` (`StepChaseInspector`, `StepPhaserInspector`, `AudioMeterInspector`, `StrobeInspector`, `Curve1DInspector`, `Motion2DInspector`, `SceneSequenceEditor`, `SceneStackEditor`).
* **`src/components/TimelineEditor.tsx` → Subcomponents & Hooks:** Extract `TimelineToolbar`, `TimelineCanvas`, `AudioTrackLane`, `ClipInspector`, and drag-and-drop / keyboard hooks into `src/components/timeline/`.
* **Rust Engine Hotspots:** Split `crates/taktlight-engine/src/show/xml.rs` into `show/xml/{mod,read,write,migrate}.rs` and `crates/taktlight-engine/src/fx/scene.rs` by FX family / evaluation stage.

### 3. Anti-Monolith File-Size Rule & Guardrail (`#92`)
* **Workspace Rule & `GEMINI.md` Policy:** Add a dedicated rule in `.agents/rules/` (referenced from `GEMINI.md`) setting clear file-size budgets (e.g., `< 800` lines per React component / `< 1,200` production lines per Rust module) and requiring decomposition before adding new features to files approaching the cap.
* **Automated CI Check:** Add a lightweight file-size budget script in `scripts/` wired into `.github/workflows/ci.yml` (with an explicit, shrinking allowlist for any remaining Tier 2/3 legacy files) so new monoliths cannot silently accumulate in future Drops.

### 4. CI Hardening, Shared UI Primitives, Code Splitting & Typed IPC (`#93`)
* **CI Quality Gates (`.github/workflows/ci.yml`):** Add `cargo fmt --check`, `cargo clippy --workspace --all-targets`, **Biome** (lint + format for `src/`), and a headless Playwright smoke + `e2e/ui-layout-audit.spec.ts` job in `test-linux`.
* **Shared UI Primitives (`src/components/ui/`):** Introduce a WebKitGTK-safe `<ScrollArea>` wrapping `useClampScroll` across all `overflow-y-auto` containers, plus shared `Modal` and `NumberInput` primitives so platform fixes live in one place.
* **Workspace Code Splitting (`React.lazy`):** Lazy-load top-level workspaces (`Fixtures`, `Patch`, `Studio`, `Live`, `Monitor`) to split the `1.49 MB` single JS chunk ahead of Drop 12's Pop-Out `WebviewWindow`s.
* **Incremental Rust↔TS IPC Typing:** Pilot `ts-rs` on core `crates/taktlight-engine` show/FX/runtime DTOs with a CI binding-sync check, establishing the pattern for all new Drop 12+ DTOs (with full command migration and `src/lib/*.ts` shadow-engine trimming proceeding incrementally across Drop 12/13+).

### 5. Documentation & Architecture Sync
* **Architecture & Contributor Docs:** Update `docs/ARCHITECTURE.md`, `GEMINI.md`, and `.agents/rules/` to reflect the new module layout, file-size guardrail rule, CI checks, and `ts-rs` binding regeneration workflow.

---

## Drop 11.7: Studio Live FX Previews, Moving Head Limit Calibration & Interactive Getting Started (`#97`, `#99`, `#100`)

Focuses on immediate visual feedback while programming FX in Studio, fast physical Pan/Tilt safe-zone calibration for moving heads, and a guided onboarding flow for new operators.

### 1. Live Animated Studio FX Previews (`#97`)
* **Real-Time Inspector Feedback:** Synchronize all major Studio FX inspectors (`src/components/fx/`) with the live Rust engine phase/state whenever the edited scene is playing (including Blind Preview), using imperative `requestAnimationFrame` updates to avoid React re-render overhead:
  * **Step Chaser:** Animate the `1–8` step strip highlighting active step(s) and comet trail live (and fix clipped `Order` dropdown sizing).
  * **Step Phaser:** Highlight the active step live.
  * **AudioMeter:** Render live audio level / multi-band meter bars.
  * **Strobe:** Live flash indicator synced to strobe phase.
  * **Curve 1D:** Animated playhead dot tracking along the waveform curve.
  * **Motion 2D:** Live cursor tracking along the trajectory preview.

### 2. Moving Head Movement Limit Calibration (`#99`)
* **Visual 2D Safe-Zone Box:** Overlay per-fixture `StageBounds` (Pan/Tilt `min`/`max`, invert, swap) as a visual safe-zone rectangle directly on the Studio XY Pad (`MovingHeadControlPanel.tsx`) and Patch inspector (`RdmAndStageBoundsPanel.tsx`) with draggable limit handles.
* **Live `Jog & Capture Min/Max` Calibration Mode:** Entering Calibration mode drives a temporary live preview (white dimmer + active jog position) to the selected moving head(s) with a prominent **`CALIBRATING`** banner so operators can physically aim beams at stage edges and click `Set Min/Max`, supporting multi-fixture symmetric calibration (e.g., inverted Pan on opposing truss sides) and automatically restoring normal show output on exit.

### 3. Interactive `Getting Started` Guided Walkthrough (`#100`)
* **Persistent 5-Step Checklist Drawer / Overlay (`GettingStartedTour.tsx`):** Guide new users across workspaces with clickable **Go there** jumps and spotlight highlights on key controls:
  1. **Browse / Add Fixture** *(with an optional `Load Starter Show` shortcut to explore Studio & Live immediately)*
  2. **Patch & Network Output**
  3. **Arrange 2D Stage & Groups**
  4. **Build a Scene / FX in Studio**
  5. **Perform in Live & Monitor DMX**
* **Show-Safe Triggering:** Auto-show on first launch when `0` fixtures are patched (dismissible with *"Don't show again"*), and re-openable anytime from `Help → Getting Started`.

### 4. Documentation & How-To Updates
* **Studio, Moving Head & Onboarding Docs:** Update Quickstart, Workspace Reference, Moving Head Calibration recipes, and in-app help links to cover live Studio FX previews, `Jog & Capture Min/Max` calibration, and the interactive Getting Started walkthrough.

---

## Drop 12: Pro Live Console Overhaul, Touch Remote, Pop-Out Windows & External Control (`#43.2`, `#43.3`, `#75`, `#76`, `#77` Part 2, `#82`)

Upgrades TaktLight's Live workspace into a modular, pro-console performance surface and expands control beyond the host laptop with multi-monitor pop-out windows, touch web remotes, custom live decks, native Stream Deck hardware, OSC, and DMX input merging.

### 1. Live Faders (`Pads & Faders`), Right Sidebar Cleanup & Unified `Priority (0–10)` (`#75`)
* **2-Zone `Pads & Faders` Layout:** Keep the uniform Scene Pad Grid on top and add a dedicated auto-hidden bottom **Fader Bank** supporting **Raw DMX Channel(s)** (`0%` = Released by default), **Scene Faders** (intensity-only scaling on `Dimmer`/`MasterDimmer` so Pan/Tilt/Color Wheel do not interpolate), and optional **Group Dimmer Faders** (added manually by the user). Remove the cramped right-sidebar `Group Dimmers & Flash` box **and** remove `Flash All Fixtures` everywhere (operators create dedicated Flash scenes/pads when needed).
* **Unified `Priority (0–10)` System (replaces `Super Priority` naming):**
  * Expose a single **`Priority` (`0–10`, default `5`)** control on Scenes and Live Faders (Scene Faders inherit their Scene's priority), with a subtle badge on tiles/pads whenever `priority !== 5`.
  * **Precedence & Bank Auto-Release:** Same-bank scenes of equal priority auto-release as usual; higher-priority scenes overlay without releasing lower-priority scenes underneath (and releasing restores the lower scene smoothly via `fade_out_sec`).
  * **2-Pass Override Tier (`8–10`):** Priorities **`8–10`** evaluate in **Pass 2** (`fx/scene.rs`) after `Color Mix`, Group Dimmers, and Audio-Mod (giving 3 override tiers such as Front Wash < Strobe < Emergency; only `Grand Master`, `Blackout`, `Hazer Safety`, and `Channel Park` sit above Pass 2).
  * **Schema Migration (`v1.5` → `v1.6`):** Migrate legacy `.takt.xml` shows by mapping unset/default `0` → `5` and clamping legacy priority values to `0–10`.

### 2. `Live Color Mix`, `Manual Cue List (GO)` & 1-Click `KEY`/`MIDI` Quick-Mapping (`#76`, `#77` Part 2, `#82`)
* **`Live Color Mix` Tab (`#76`):** Replace the legacy Live Quick-Color Bar with a dedicated `Color Mix` tab featuring editable Color Lists, global `MAIN`/`ACCENT` FX color variables (`"var:main"` / `"var:accent"`), and an LTP-sorted `Group × Color Matrix` (with smooth fade-out on `Rel [×]` and protection for WW/dimmer-only fixtures so RGBW extraction never zeroes them out).
* **`Manual Cue List (GO Mode)` (`#76`):** Extend `Scene Sequence` with `manual_go` backed by a stateful `CueListRuntime` in Rust for smooth multi-step crossfades on `GO` / `BACK` / direct jump (preserving global `b_now` phase on shared child scenes), capture-phase `Space = GO` guard, and optional `Clear Color Mix overrides on GO`.
* **Ableton-Style `KEY` & `MIDI` Quick-Mapping (`#82`, `#77` Part 2):** Add 1-click `KEY` and `MIDI` mapping mode toggles directly in Live/Studio headers covering Scene Pads, Live Faders, `GO`/`BACK`, `Color Mix` swatches, Blackout, Flash, and Auto-Pilot (removing the hidden Settings overlay toggle), and add `LiveFader { fader_id }` (with `MidiSoftTakeoverTracker`), `CueGo`, and `CueBack` `MidiTarget` variants.

### 3. Multi-Monitor Pop-Out Windows & Custom Live Tabs (`#76`, `#43.2`, `#43.3`)
* **Detachable Pop-Out Windows (`↗`, `#76` / `#43.3`):** Detach `Pads & Faders`, `Color Mix`, `Cue List`, Custom Live Tabs, 2D Stage Preview, or DMX Monitor into lean secondary Tauri v2 `WebviewWindow`s (`?popout=...`, always starting docked on app startup, re-docking on close, sharing global shortcuts, and syncing via canonical Rust `RuntimeControl` + `show-state-updated` events without unnecessary 44 Hz preview streams).
* **Custom Live Tabs (`#43.2`):** Keep the auto-populated bank-grouped **`Scenes`** view as the pinned, non-removable default tab inside the `Live Scene Pads` panel header (keeping the right sidebar and 2D Stage Preview persistent across tab switches, and never stopping active scenes on tab switch) while letting operators create, rename, duplicate, reorder, and delete (confirmed when non-empty) custom Live tabs built from reusable scene references:
  * **Layout & Sections:** Reuse the responsive `S / M / L / XL` pad grid starting with a flat default grid plus optional named/colored sections (`+ Add Section`), allowing the same scene on multiple tabs and multiple times on one tab (e.g., Latch + Flash pads).
  * **Per-Button Overrides & Atomic Cleanup:** Support optional per-button **label**, **accent color**, **trigger mode** (`Inherit` / `Latch` / `Flash` momentary press-and-hold on pointer & keyboard), and **per-tab keyboard hotkey**; deleting a scene atomically removes its referencing tab buttons inside the same reversible `ShowCommand` so `Ctrl+Z` restores both.
  * **Show-Safe Edit Mode & Scene Picker:** Gate layout authoring behind an explicit **Edit Mode** toggle on custom tabs (disabled under FOH Show Lock) with a multi-select, bank-filterable **Add Scenes** picker, drag/reorder across sections, and a quick send-to-tab action from the default `Scenes` tab.
  * **Strict Tab Hotkey Isolation & Persistence:** When a custom tab is open, only that tab's button hotkeys fire (global scene hotkeys apply on `Scenes`; global console keys like `T`, `Shift+B`, `Ctrl+Z`/`Y` and global per-scene MIDI bindings remain active). Persist `live_tabs` in `.takt.xml` (`ShowState`, `#[serde(default)]`, reversible `ShowCommand` Undo/Redo, full Tauri IPC / HTTP-WS-OpenAPI / MCP / `useTaktStore.ts` parity) and share custom tabs with Pop-Out Windows and the Touch Web Remote.

### 4. Tablet & Phone Touch Web Remote
* **Responsive Busking Web UI:** Serve a touch-optimized live control interface (scene trigger pads, Grand Master, Blackout, Flash/Strobe, Tempo/Sync Tap, Group Dimmers, and Energy Auto-Pilot toggle) directly from TaktLight's existing Axum HTTP/WebSocket server (`src-tauri/src/api/`).
* **Venue-Safe Opt-In LAN Access:** Keep `127.0.0.1` loopback-only as the default; add an explicit opt-in LAN bind toggle with mandatory PIN or Bearer token authentication and a QR code quick-connect modal for tablets and phones.

### 5. Native Elgato Stream Deck USB, OSC In/Out & Art-Net/sACN DMX Input
* **Direct USB HID Driver (`protocol/streamdeck.rs`):** Drive Elgato Stream Deck hardware directly over USB on a non-blocking background I/O thread (no Bitfocus Companion middleman required), rendering live scene names, colors, active states, and multi-page navigation across devices plus Stream Deck+ rotary dials.
* **Native UDP OSC Bridge (`sync/osc.rs`):** Receive and transmit OSC messages over UDP for TouchOSC, Lemur, Bitfocus Companion, DAWs, and VJ software (Resolume, TouchDesigner) with low-latency routing into `RuntimeControl` and live state feedback.
* **External Fader Wing & Console Merge:** Listen for incoming Art-Net or sACN universes on a background I/O task and either merge (`HTP` / `LTP`) them with TaktLight's output or map incoming DMX channels to live scene triggers, group dimmers, and Grand Master overrides.

### 6. Documentation & How-To Updates
* **Live Console, Remote, Pop-Out, Stream Deck, OSC & DMX-In Guides:** Document Live Faders, `Priority (0–10)`, `Live Color Mix`, `Manual Cue List (GO)`, `KEY`/`MIDI` Quick-Mapping, Pop-Out Windows, Custom Live Tabs, Web Remote LAN security, Stream Deck USB/udev setup, OSC address maps, and Art-Net/sACN DMX-In merge recipes in the user manual, API reference, Troubleshooting FAQ, and in-app help links.

---

## Drop 13: Live Show Runner (Setlists, Advanced Cue Lists, Rig Morphing & Config Export/Import)

Equips TaktLight for full multi-song concerts, live bands, theatrical cueing, and touring across venues with different lighting rigs.

### 1. Setlist & Multi-Song Timeline Queue
* **Ordered Live Setlists:** Chain multiple timelines/songs into an ordered Setlist view with per-song notes, configurable pause-between-songs vs. auto-advance transitions, and one-click/MIDI/hotkey `Next Song` and `Previous Song` triggers.

### 2. Theatrical & Band Cue Lists (Extended `GO` Stack)
* **Advanced Timing & Cue Stack Controls:** Extend Drop 12's `Manual Cue List (GO)` with numbered theatrical Cue Lists, split per-cue `Fade In` / `Fade Out`, `Delay`, and `Follow / Wait` auto-advance times, cue notes, and jump/skip controls alongside existing busking scenes and audio timelines.

### 3. Timeline `Blend` vs. `Cover`, Reusable Scene Groups & DAW Ergonomics (`#51`, `#53`)
* **Explicit Clip Layering Semantics:** Allow per-clip selection between **Blend** (overlay/flash clips that fade cleanly back into the tracks beneath them) and **Cover** (exclusive masking over lower tracks) in `engine/evaluator.rs` and `.takt.xml`.
* **Reusable Timeline Scene Groups:** Group multi-track clip segments into named reusable timeline blocks for recurring choruses, drops, and transitions.
* **Timeline DAW Ergonomics (`#53`):** Add per-track **`Mute` (`M`)** and **`Solo` (`S`)** toggles (including isolating individual lighting/FX tracks), **Marquee rubber-band multi-select** with block move and `Ctrl+C` / `Ctrl+V` paste at playhead, and a quick **`Edit Scene`** jump from the Clip Inspector with a 1-click **`Back to Timeline`** return breadcrumb.
* **Scoped `Kicks ▾` (`Auto-Fill Hits`) (`#51`):** Add a **`Scope`** selector to `Auto-Fill Hits` targeting **Structural Zones** (by zone type such as `Drop`/`Build` or individual zone), **A/B Loop Region** (auto-selected when active), **Beat-Grid Bar Range**, or **Full Track**, with a live preview hit count before applying.

### 4. Fixture Cloning, Venue Rig Morphing & Cross-Show Effect / Fixture Setup Export & Import (`#44.3`)
* **Non-Destructive Rig Remapping:** Clone or remap an existing show's fixtures to a different venue's fixture count or OFL profile (for example, scaling 8 pixel bars to 12 bars or swapping wash models) while automatically preserving groups, palettes, scenes, FX, and timeline clips via reversible `ShowCommand` transactions.
* **Export / Import Effects (Per Bank & Per Project) & Fixture Setup (`#44.3`):**
  * Support **both** direct cherry-pick import from any existing `.takt.xml` / `.takt.zip` show (`File → Import from Show...`) **and** dedicated **`Export Bank`**, **`Export All Effects`**, and **`Export Fixture Setup`** actions saved as clean `.takt.xml` / `.takt.zip` files.
  * **Fixture Setup Transfer:** Bundles Patch + 2D Stage Layout + Fixture Groups + referenced Custom OFL Profiles, offering **Replace Current Rig** (clean swap preserving scenes/groups by name match) or **Merge / Append** (auto-shifting colliding DMX addresses to the next free channels) inside a single reversible `ShowCommand` Undo transaction.
  * **Effect / Bank Transfer:** Imports Color/Dimmer Palettes, FX Blocks, and individual or full-project Scene Banks with automatic Group matching by name and a quick remap modal for any missing groups.

### 5. Documentation & How-To Updates
* **Live Show Runner Guides:** Add Setlist, extended Cue List (`GO` stack), Timeline Blend/Cover, DAW ergonomics (`Mute`/`Solo`, marquee multi-select, scoped `Kicks`), Scene Group, Cross-Show Import, and Venue Rig Morphing walkthroughs to the user manual, update `.takt.xml` schema and API/MCP docs, and wire contextual in-app help links.

---

## Drop 14: DJ Link & Hybrid Sync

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

## Drop 15: macOS Support & Localization (i18n)

Brings native Apple Silicon and Intel desktop support to macOS alongside multi-language UI localization, expanding TaktLight to Mac-based and international lighting operators while preserving cross-platform parity.

### 1. Packaging, Signing & CI/CD
* **Universal / Architecture `.dmg` Builds:** Add `macos-latest` build, test, and release jobs to `.github/workflows/{ci,release}.yml` producing signed and notarized `.dmg` installers, macOS `taktlight-mcp` binaries, and Ed25519-signed Tauri updater artifacts (`latest.json`).

### 2. macOS Audio & Realtime Parity
* **CoreAudio Loopback & Scheduling:** Support macOS system audio capture (ScreenCaptureKit / CoreAudio loopback or virtual audio devices such as BlackHole) in `audio/live.rs` and add a `#[cfg(target_os = "macos")]` real-time thread priority guard in `engine/runner.rs` to maintain the `< 500 µs` p99 44 Hz jitter SLA.

### 3. Localization (`EN` / `DE` i18n)
* **Typed Translation Catalog (`src/i18n/`):** Extract UI chrome copy into an offline translation catalog starting with English (`en`) and German (`de`, preserving universal lighting terms such as `LIVE`, `BLIND`, `FX`, `BPM`, `DMX`, `HTP`/`LTP`), backed by an automated Vitest completeness check (`all_texts_translated`) so new UI keys cannot ship untranslated.

### 4. Documentation & How-To Updates
* **macOS & Localization Guides:** Document macOS installation, firewall permissions, CoreAudio loopback setup, and UI language selection in `README.md`, the Hardware & Network Recipes, Troubleshooting FAQ, and in-app help links.

---

## Drop 16: 3D Preview & Video Pixel Mapping

Adds spatial visualization for moving-head and multi-fixture rigs alongside media-driven pixel mapping for LED bars and matrices.

### 1. MVR / GDTF Export & 2.5D / 3D Beam Preview
* **Visualizer Interop (`MVR` / `GDTF`):** Export patched fixtures, 3D stage positions, and universe assignments to **MVR** for offline pre-programming in external visualizers (Capture, Depence, Vision).
* **Lightweight 2.5D / 3D Stage Preview:** Add an optional WebGL/Canvas 2.5D/3D beam preview mode visualizing trusses/venue geometry, fixture Pan/Tilt aim, Zoom/Beam angle, Color, Dimmer, Fog, Gobos, and Strobe directly inside TaktLight (and upgrading Drop 10's Live Followspot Tracking to full 3D room coordinates) without impacting the 44 Hz Rust engine.

### 2. High-Quality 3D Show Video Export from Timeline (`#88`)
* **Client Preview & Social Reel Export:** Render offline 3D stage videos directly from a full Timeline or selected **A/B loop region** with the synchronized audio track muxed in, supporting **16:9 Landscape** (`1080p`/`4K`) and **9:16 Portrait** (`1080×1920`) presets plus fixed and smooth sweep camera presets.
* **Custom User Branding (No Forced Watermark):** Allow uploading/placing a custom DJ/company logo (virtual backdrop/banner/gobo or subtle overlay) with zero intrusive corner watermarks (any TaktLight branding remains strictly optional/toggleable).

### 3. Video & Image Pixel Mapping
* **2D Media Sampler (`fx/media.rs`):** Sample static images, animated GIFs, procedural shaders, or live video feeds (Spout on Windows, Syphon on macOS, or NDI/pipe bridges) onto 2D LED matrices and pixel-bar arrays using existing fixture `(X, Y)` stage coordinates.

### 4. Documentation & How-To Updates
* **Visualizer, 3D Export & Pixel Mapping Guides:** Document MVR export workflows, 3D preview & video export setup, and video pixel-mapping performance tips in the user manual, Troubleshooting FAQ, and in-app help links.

---

## Drop 17: Pro Redundancy

Targets mission-critical touring reliability with automatic failover between redundant show laptops.

### 1. Primary / Backup Laptop Failover
* **sACN Priority & Heartbeat Failover (`sync/failover.rs`):** Synchronize show state and live triggers between a Primary and Backup TaktLight instance so the standby machine automatically takes over DMX output via sACN priority if the primary laptop drops off the network.

### 2. Documentation & How-To Updates
* **Redundancy Guides:** Document Primary/Backup failover network topology and sACN priority configuration in the Hardware & Network Recipes, Troubleshooting FAQ, and in-app help links.
