<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/taktlight-wordmark-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/brand/taktlight-wordmark-light.svg">
    <img alt="TaktLight" src="docs/assets/brand/taktlight-wordmark-dark.svg" width="400">
  </picture>
</p>

# TaktLight

**TaktLight** (*Takt* = musical beat and deterministic clock cycle) is an offline-first, Ethernet-native DMX512 lighting controller and show designer built with **Tauri v2 (Rust + React/TypeScript)**.

Designed as a streamlined studio lighting controller inspired by the **Daslight 5** workflow, TaktLight focuses on Ethernet lighting rigs: a deterministic **44 Hz Rust real-time engine**, **Art-Net v4** and **sACN (ANSI E1.31)** output, native **Open Fixture Library (OFL) `.json`** profiles, a **2D spatial fixture grid**, a normalized **float Trait-Space Mixer**, procedural **1D/2D FX blocks**, **Scene Sequences**, **Live Busking controls**, and audio-synced **Timelines** with offline transient detection.

![TaktLight Studio Workspace — Scene Banks, 2D Spatial Stage Grid & Interactive 2D Shader Gizmo](docs/assets/screenshots/studio-workspace.png)

| Live Control, Busking & Energy Auto-Pilot | Unified Offline Fixture Database & 2-Column Browser |
| :---: | :---: |
| ![TaktLight Live Control & Energy Auto-Pilot](docs/assets/screenshots/live-control.png) | ![TaktLight Fixtures Workspace — 2,200+ Offline OFL & QLC+ Profiles](docs/assets/screenshots/fixture-builder.png) |

| Multi-Track Timeline & Bezier Keyframe Automation | Patch View & 512-Channel Universe Grid |
| :---: | :---: |
| ![TaktLight Multi-Track Timeline & Keyframe Curves](docs/assets/screenshots/timeline-automation.png) | ![TaktLight Patch View — Multi-Universe DMX Grid](docs/assets/screenshots/patch-view.png) |

---

## Core Features

* **Offline-First Ethernet DMX Engine (Rust):**
  * Runs completely offline with zero cloud dependencies, automatic `OfflineSink` fallback when a network adapter drops, and periodic NIC reconnection.
  * **Art-Net v4 (`UDP 6454`):** Unicast and Broadcast `ArtDmx` (`0x5000`), unicast-aware multi-universe frame sync via `ArtSync` (`0x5200`), continuous multi-port node discovery via `ArtPoll` / `ArtPollReply`, and **Art-Net 4 RDM** (`ArtTodRequest`/`ArtTodData`/`ArtRdm`) for remote fixture discovery, DMX addressing, operating personality selection, and Identify.
  * **sACN / ANSI E1.31 (`UDP 5568`):** Multicast (`239.255.x.x`) and Unicast streaming with configurable universe priorities and non-blocking 3-packet `Stream_Terminated` pacing.
  * **Optional Native USB-DMX (`ENTTEC Pro / Mk2` & `Open DMX / FTDI`):** Per-universe USB-DMX output running concurrently with Art-Net/sACN on isolated background worker threads (zero `44 Hz` jitter impact), with USB serial-number matching and `2 s` hot-plug auto-reconnect.
  * **DMX Monitor, Channel Park, Locate & Telemetry:** Real-time 512-channel byte inspector per universe (`DEC` / `HEX` / `PCT`) with patched fixture/channel ownership, channel parking/override, one-click fixture Locate/Identify, microsecond frame-time jitter histogram, and live `NET ERR` socket diagnostics.
* **Unified Offline Fixture Database (2,200+ OFL & QLC+ Profiles), `.qxf`/`.gdtf` Importers & 3-Pane Patch Console:**
  * Clean single-responsibility separation between **`Fixtures`** (2-column library browser & Rust-backed Creator: `Unified Fixture Database` | `Profile Inspector`, positioned first in **`Fixtures → Patch → Studio → Live → Monitor`**, `Alt+1`–`Alt+5`) and **`Patch`** (full-viewport 3-pane console: Left unified offline database picker with drag-to-grid & Patch Controls footer, Center attached Universe tab bar + 512-ch grid + multi-select Patched Rig Table, Right full Fixture Inspector with in-place DMX mode switching & smart neighbor shifting, plus slim `Art-Net RDM` modal, `Export ▾`, and `AI Migration` popover).
  * Bundles **2,221 schema-validated offline fixture profiles** (`567` Open Fixture Library + `1,654` deduplicated QLC+ `.qxf` profiles in a ~1.3 MiB compressed archive, with attribution in [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md)) resolved natively on demand without cloning into `fixtures/user/`, alongside **`RLCV3`** (`standard/rlcv3.json`, 24-segment RGB LED tube up to 73ch) and **5 first-party Generic static OFL profiles**, plus instant `< 5 ms` drag-and-drop Rust conversion for local **`.json` (OFL)**, **`.qxf` (QLC+)**, and **`.gdtf` (DIN SPEC 15800)** files and global **`★ Favorites`**.
  * **Rust-Backed OFL-Style Fixture Creator:** Lossless round-trip editing, quick-start templates, drag-and-drop channels, capability range & color/gobo wheel editors, 16-bit coarse/fine pairing, multi-cell matrices (`Per Pixel` / `Per Channel`), multi-mode assembly, Copy-on-Edit forking, live Rust DMX Channel Map validation, and a dismissible AI-Agent MCP tip banner.
  * Supports `Intensity` (8/16-bit), `Pan` / `Tilt` (8/16-bit), `ColorIntensity` (`Red`, `Green`, `Blue`, `White`, `Warm White`, `Cold White`, `Amber`, `Lime`, `UV`, subtractive `CMY`), Beam & Optical traits (`Zoom`, `Focus`, `Iris`, `Frost`, `Gobo Wheel` + rotation, `Prism` + rotation), `ShutterStrobe`, and `WheelSlot`, plus automatic **Virtual Dimmer**, **Export/Print DMX Patch Sheet** (`CSV`/HTML/`PDF`), and **60-Second Pre-Show Rig Check**.
* **Moving Heads, Smart Position Palettes, 16-Bit XY Pad & Live Limit Calibration:**
  * Dedicated **Studio → Scene Controls → `POSITION`** console with a 2D Pan/Tilt XY Pad (overlaid with live **Stage Bounds safe-zone handles** and per-fixture preview dots), smart `<PositionPalette>` presets (bipolar `-100%..+100%` **`Pan Fan` / `Tilt Fan`** for instant symmetric V-fans `<>` or inward crosses `><`, optional per-fixture **`<FixtureOverride>`** convergence points, and **1-click in-place `Update`**), non-destructive **`Highlight` + `← / →` fixture stepper** (temporary open-white aiming beam on the focused head respecting `<StageBounds>` without modifying scene or palette dimmer/color), dynamic OFL **Gobo Wheel** slot names & DMX range tooltips (automatically hidden on non-gobo wash fixtures), `<BeamPalette>` presets, and procedural `<Motion2D>` oscillators (`Circle`, `Figure-8`, `Lissajous`) honoring `OrderRule` and custom Group fixture ordering.
  * Per-fixture `<StageBounds>` (`Pan Invert`, `Tilt Invert`, `Pan/Tilt Swap`, and `Min/Max` physical travel limits) with visual 2D Safe-Zone boxes and a live **`Jog & Capture Min/Max` Calibration Mode** (white open beam + raw physical Pan/Tilt jog + multi-fixture symmetric Pan mirroring) in both **Patch** and **Studio**, alongside **Art-Net RDM** remote addressing and Identify.
* **Interactive 2D Fixture Grid & Referenceable Palettes:**
  * Pan/zoom 2D stage canvas with negative-coordinate support, optional grid snapping, auto-fit framing, **2D Quick-Arrange** (`Line H`, `Line V`, `Arc / Circle`, `Grid`, `Distribute Evenly` with atomic Undo), 2D Group highlighting/dimming, multi-fixture selection, and live per-cell color/dimmer preview.
  * 1D selection ordering (`Linear`, `Reverse`, `Symmetrical Center Out`, `Mirror`, `Odd/Even`, `Blocks (k)`, `Random`) and custom Group fixture ordering across both cell-level and fixture-level FX, plus 2D $(X, Y)$ spatial mapping with interactive 2D shader gizmos.
  * **Referenceable Palettes:** Scenes, FX blocks, and Step Phasers reference named multi-stop `<ColorPalette>`, `<DimmerPalette>`, `<PositionPalette>`, and `<BeamPalette>` presets so 1-click palette updates propagate across the entire show.
* **Normalized Float Trait-Space Mixer (`f32`) & Gamma Calibration:**
  * Active scenes, sequences, timelines, and live controls blend in normalized `0.0..1.0` trait space (`HTP` for dimmer, `LTP` crossfade for base traits, `Relative +/-` modulation for layered FX) before quantizing to DMX bytes or nearest Color Wheel slots.
  * **Per-Fixture Calibration:** Configurable gamma curve ($\gamma = 2.2$), dimmer min/max deadzone clamping, and RGBW white-channel extraction modes.
* **Procedural 1D & 2D FX Engine & Live Animated Studio Previews:**
  * **Static & Fanning:** Linear and symmetrical gradients across fixture groups.
  * **Step Chases, Step Phasers, AudioMeter & Strobe FX:** Multi-step chasers (with Random order, Multi-Color lists & Comet tails), multi-attribute Step Phasers, 24-band AudioMeter VU/Spectrum, and 44 Hz phase-synced/async Strobe FX—all paired with **live animated inspector previews** synced to active and Blind-preview scenes.
  * **1D Curve Oscillators:** `Sine`, `Triangle`, `Saw`, `Reverse Saw`, `Exp Decay`, `Square`, and `Pulse` generators with phase spread (`0° to 360°`) and live playhead tracking.
  * **2D Spatial Matrix Shaders:** `Linear Sweep`, `Radial Wave`, `Plasma`, and `Pinwheel` effects sampled at each cell's $(X, Y)$ canvas position.
  * **Dual Timing Modes:** Driven by absolute time (`Hz` / `Seconds`) or musical tempo (`BPM` / `Beats`) with tap tempo, plus an interactive 5-step **`Getting Started`** checklist (`Help → Getting Started`) for first-time operators.
* **Scenes, Scene Sequences & Live Control Console:**
  * Bank-organized scenes with exclusive or stackable bank playback, per-scene fade in/out, and multi-step **Scene Sequences** with hold/crossfade transitions.
  * **Live Busking, 2D Live Grid Pages & External Control (Drop 12):** Freeform **2D Live Grid Pages** (resizable Scene, Label, and Fader tiles — Raw DMX, Scene Intensity, and Group Dimmer faders — with auto-append & strict per-page hotkey isolation) + unified **`Priority (0–10)`** (Pass 2 override tier `8–10`), dedicated **`Live Color Mix`** (`MAIN`/`ACCENT` FX vars + LTP `Group × Color Matrix`), **`Manual Cue List (GO)`** (`Space = GO`), 1-click **`KEY` & `MIDI` Quick-Mapping**, detachable multi-monitor **Pop-Out Windows (`↗`)**, standalone bottom **Auto-Pilot Player Dock** (Play/Pause/Prev/Next/Color transport + clickable 3–5 item upcoming effects queue), **24-band Real-Time FFT Spectrum Display**, collapsible/resizable sidebar & 2D Stage Preview, global **Live Fade-Time Override** (`Snap 0s | 0.5s | 2s | 4s`), one-click **FOH Show Lock**, unified **Settings Modal** (`Ctrl+,`) with persistent **UI Scale (`90%–130%`)**, switchable **Tempo Tap / Sync Tap**, global **Speed Master** (`0.25x`–`4x`, `Freeze`), plus **Tablet/Phone Touch Web Remote (`/remote`)** with opt-in LAN auth + offline SVG QR code, direct **Elgato Stream Deck USB**, native **UDP OSC In/Out**, and **Art-Net/sACN DMX Input (`HTP`/`LTP` merge & triggers)**.
  * **MIDI Controllers (`midir`):** USB-MIDI input/output binding with MIDI Learn, one-click hardware presets (**Akai APC Mini (mk1)**, **Akai APC Mini mk2** with `0x96` full-brightness LEDs, **Novation Launchpad** with Programmer-Mode SysEx, **Behringer X-Touch Mini**), **8-bank paging**, **fader pickup / soft-takeover**, momentary Flash `NoteOff` release, and outgoing LED feedback (with `Idle` standby states and automatic bank-switch/shutdown LED clearing).
  * **Hazer / Fogger Safety Lanes (`Live → Atmo`):** Dedicated atmospheric DMX controls with explicit `SAFE` / `ARMED` interlocks, deterministic `max_burst_sec` auto-cutoff timers, `Max DMX` caps, `E-STOP ALL`, and immunity from Blackout, Grand Master, Flash/Strobe, and Auto-Pilot.
  * **Live Audio-Reactive & Energy Auto-Pilot (`cpal`):** Real-time line-in, microphone, or Windows WASAPI loopback capture feeding dual-band FFT kick/snare detection, live beat sync, kick flash, RMS dimmer/speed modulation, and **4-tier Music Energy Auto-Pilot** (`Silence`, `Low`, `Medium`, `High`) with rolling adaptive auto-leveling (AGC), named `.takt.xml` Mood Profiles, independent Effect Scene and Color Palette pools with smooth runtime palette crossfading, beat-quantized shuffle-bag randomization, and soft manual busking pause/resume.
  * **External Sync:** Lock live BPM, beat phase, or timeline playhead to **Ableton Link**, **MIDI Clock (24 PPQN)**, or **Art-Net Timecode (`ArtTimeCode`)**.
* **Multi-Track Timelines, Keyframe Automation & Offline Transient Detection:**
  * DAW-style multi-track Timeline synchronized to `.wav` (16/24-bit PCM, 32-bit float), `.mp3`, `.flac`, `.ogg`, `.m4a`, `.aac`, and `.opus` audio via Web Audio API playback locked to the Rust engine's `InterpolatedAudioClock`.
  * Drag-and-drop audio and scene/FX clips, automatic track creation, beat/seconds grids, time-stretch resizing, **per-clip Speed & Dimmer keyframe automation** (with precomputed cumulative phase LUTs), **A/B loop regions**, named **section markers**, and missing-audio relinking with folder scan and SHA-256 verification.
  * **DJ-Style Multi-Band Waveforms, Offline Transient Detection & Auto Timeline:** 2nd-order Butterworth 3-band spectral waveforms (**3-Band** Blue/Amber/White default, **RGB** blended, and **Mono** via `W` hotkey) with high-contrast bar/downbeat lines, streaming radix-2 FFT dual-band analyzer (`40–140 Hz` kick and `1.5–8 kHz` snare), whole-track offline energy and downbeat analysis with waveform energy/tier overlay, interactive bar-snapped structural zone editing across **Electronic** and **Song / Band** vocabularies (11 unified section categories: `Intro`, `Verse`, `Pre-Chorus`, `Chorus`, `Build`, `Fill / Riser`, `Drop`, `Breakdown`, `Bridge`, `Solo`, `Outro`), per-track height resizing (`56–196 px`), and deterministic one-click Auto Timeline generation (Color underlay, generic and per-role FX tracks, Speed/Dimmer curves, transient accents, drop hits, and single-step atomic Undo).
* **Reliability, Autosave & Diagnostics:**
  * Automatic `.autosave` snapshots triggered every 20 edits or 60 seconds with one-click crash recovery on startup.
  * Rolling production log file (`%APPDATA%\TaktLight\logs\taktlight.log`, 2 MiB rotation), Rust panic hook, React `ErrorBoundary`, and global frontend error reporting.
* **Automation, Local API, MCP & Portable Show Bundles:**
  * **Opt-In Localhost / LAN HTTP, WebSocket & Touch Remote API:** Disabled by default and bound to `127.0.0.1` for venue safety (with opt-in `0.0.0.0` LAN access requiring a Bearer token/PIN for the embedded offline `/remote` Touch Web Remote & QR code), Live Runtime endpoints, undoable Show Authoring endpoints, bidirectional WebSocket events, OpenAPI 3.1 (`/openapi.json`), versioned JSON Schemas, and an offline interactive API explorer (`/docs`).
  * **MCP Server for AI-Assisted Show Authoring:** Built-in Streamable HTTP (`POST /mcp`) plus standalone `taktlight-mcp` stdio wrapper binary exposing 56 validated tools (unified offline fixture database, universes, USB-DMX, fixture grid patching, DMX mode switching, smart palettes, Stage Bounds, live XY/fan/beam overrides, non-destructive Aim Highlight, Art-Net RDM, timelines, Live Faders, Color Mix, Cue Lists, 2D Live Grid Pages, OSC/DMX-In/Stream Deck external control, MIDI presets, Hazer safety lanes, Undo/Redo, and `.takt.zip` export) and 8 read-only `taktlight://` resources.
  * **Portable `.takt.zip` Show Bundles:** Self-contained export/import bundling `show.takt.xml`, custom user OFL `.json` fixture profiles, and linked audio tracks with SHA-256 verification.
* **Cross-Platform Desktop Support (Windows & Linux):**
  * Native Windows (NSIS installer + portable EXE) and Linux (`.deb` + `AppImage`) releases with automated `windows-latest` and `ubuntu-24.04` CI/CD pipelines, PipeWire/PulseAudio monitor source loopback discovery, and optional Linux `SCHED_FIFO` / nice priority guard for the 44 Hz DMX loop.
* **Documentation, Starter Shows & In-App Help:**
  * Structured user manual, workspace reference, task-oriented How-To guides (Hardware & Network, Show Programming, API & MCP, Troubleshooting & FAQ), curated `.takt.xml` starter shows in `examples/`, searchable GitHub Pages documentation site (`https://nksb92.github.io/TaktLight/`), contextual in-app Help links, read-only offline-safe GitHub Release check (**Help → Check for New Releases...**, enabled by default and silent when offline), and modernized segmented **"T."** brand identity & desktop icons.
* **Future Roadmap:**
  * Live Show Runner / Setlists / Extended Theatrical Cue Lists / Rig Morphing (Drop 13), DJ Link & Hybrid Sync (Drop 14), macOS Support & i18n (Drop 15), 3D Preview & Video Pixel Mapping (Drop 16), and Pro Redundancy (Drop 17). See [docs/ROADMAP.md](./docs/ROADMAP.md) for Drops 13–17.

---

## Documentation & Repository Ground Rules

* **[Online Documentation Site](https://nksb92.github.io/TaktLight/)** — Searchable user manual, How-To guides, API/MCP reference, and Troubleshooting FAQ (built from `docs/`).
* [Quickstart Guide](./docs/guide/quickstart.md) — First-launch Art-Net/sACN setup, OFL patching, 2D stage layout, and live look walkthrough.
* [Workspace Reference](./docs/guide/workspaces.md) — Complete guide to Patch, Studio, Live Control, Timeline, Auto Timeline, Fixtures, Monitor, and Automation Settings.
* [Starter Show Examples](./examples/README.md) — Ready-to-run `.takt.xml` demo projects (`starter_wash_rig`, `pixel_bar_fx_showcase`, `autopilot_club_rig`, `timeline_automation_demo`).
* [Hardware & Network Recipes](./docs/howto/hardware-and-network.md) — Art-Net/sACN setup, static IPs (Windows/Linux), Ethernet DMX nodes, USB-MIDI, and WASAPI/PipeWire audio loopback.
* [Show Programming Workflows](./docs/howto/show-programming.md) — OKLAB palettes, 1D/2D procedural FX, Energy Auto-Pilot tuning, Auto Timeline refinement, and custom OFL fixture authoring.
* [API, MCP & Automation Guides](./docs/howto/api-and-mcp.md) — Localhost HTTP/WebSocket API, `curl`/Python/Companion examples, 56 MCP tools, client configs, and localhost security.
* [Troubleshooting & FAQ](./docs/howto/troubleshooting.md) — No DMX output checklist, OS firewalls (`UDP 6454`/`5568`), 0-based vs. 1-based universes, beat grids, and audio loopback diagnostics.
* [GEMINI.md](./GEMINI.md) — Engineering ground rules, real-time invariants, schema compatibility, AGE Design System constraints, doc-sync policy, and mandatory test commands.
* [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — System architecture, OFL `.json` and `.takt.xml` schemas, and the 4-stage 44 Hz Rust pipeline.
* [docs/FEATURES.md](./docs/FEATURES.md) — Complete inventory of implemented features across engine, Live Control, Energy Auto-Pilot, Timeline, automation, and docs.
* [docs/ENERGY_AUTOPILOT_SPEC.md](./docs/ENERGY_AUTOPILOT_SPEC.md) — Technical specification for live music energy estimation, AGC, hysteresis, and automated scene/palette selection.
* [docs/ROADMAP.md](./docs/ROADMAP.md) — Phased feature drops and implementation status.

---

## Tech Stack

* **Backend / Real-Time Core:** Rust (`Tauri v2`, `tokio`, `axum`, `zip`, `socket2`, `spin_sleep`, `parking_lot`, `arc-swap`, `cpal`, `midir`, `rustfft`, `symphonia`, `rubato`, `serde_json`, `jsonschema`, `quick-xml`, `sha2`, `if-addrs`, `rfd`)
* **Frontend / Studio UI:** React, TypeScript, Zustand, Tailwind CSS, HTML5 2D Canvas, Web Audio API
* **Design System:** Another German Engineer (AGE) Design System V1.0 (`VOID #0A0F18`, `PITCH #0D1117`, `SLATE_DARK #111827`, `SLATE #1A2535`, `STEEL #4A5A6A`, `MIST #E8EEF6`, `FOG #8898A8`, `EMBER #FF5500`, `COBALT #2255AA`, `PLUM #8833AA`, `PINE #1E6B35`, `SIGNAL #CC0000`; `DM Sans` + `Fira Code`)

---

## Building, Testing & Versioning

### Prerequisites
* **Rust toolchain** (`rustup`, `cargo`)
* **Node.js** (v18+) and `npm`
* **Windows 10/11** with WebView2 Runtime (preinstalled on Windows 11)
* **Linux (Ubuntu/Debian):** `sudo apt-get install libwebkit2gtk-4.1-dev libasound2-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev patchelf libssl-dev pkg-config libxdo-dev file`

### Build Scripts (Windows & Linux)
* **Windows Release Build (Standalone EXE + NSIS Installer):** Run `build-release.bat`
  * Automatically stamps the current calendar version (`YYYY.M.D`, e.g. `2026.11.25`) across `Cargo.toml`, `package.json`, `package-lock.json`, and `src-tauri/tauri.conf.json` via `scripts/sync-version.mjs` (pass an explicit version argument such as `build-release.bat 2026.11.25-rc1` to override).
  * Outputs `target\release\taktlight-app.exe`, `target\release\taktlight-mcp.exe`, and `target\release\bundle\nsis\TaktLight_<version>_x64-setup.exe`.
* **Windows Debug Build (Standalone Debug EXE):** Run `build-debug.bat`
  * Outputs `target\debug\taktlight-app.exe` with embedded frontend assets, console output, and DevTools enabled.
* **Windows Clean Build Artifacts:** Run `clean-build.bat` (full clean of `target\`, `dist\`, `coverage\`, and `test-results\`, keeping `node_modules\`), or `clean-build.bat --fast` to purge stale `taktlight-*` build/incremental/coverage caches while keeping third-party Cargo dependencies cached.
* **Linux Release Build (`.deb` + `AppImage`):** Run `./scripts/build-linux-release.sh`
  * Syncs version, runs Rust and frontend tests, builds `.deb`, `.AppImage`, and `taktlight-mcp-linux-x64`, and writes `target/release/linux-dist/SHA256SUMS-linux.txt`.
* **Linux System Audio Loopback (PipeWire / PulseAudio):** Select **System Default Output [Loopback]** or a detected `*.monitor` source in **Live Control -> Live Audio Input**; if using ALSA `pipewire`/`pulse` bridge, route the desired monitor sink via `pavucontrol` or `qpwgraph`.
* **Automated GitHub Releases:** Pushing a `vYYYY.M.D` tag (e.g. `git tag v2026.12.14 && git push origin v2026.12.14`) triggers `.github/workflows/release.yml` (SHA-pinned actions), which runs tests and builds both Windows (`.exe` + NSIS) and Linux (`.deb` + `.AppImage`) packages with combined `SHA256SUMS.txt` and publishes the GitHub Release automatically.

### Running Tests
* **Rust engine & backend tests (including `proptest` & `insta` golden frames):** `cargo test`
* **Frontend typecheck & Vitest suite:** `npx tsc --noEmit` and `npm run test -- --run`
* **Frontend V8 coverage gate (enforced in CI):** `npm run test:coverage` (`src/components/*.tsx` >= 95% lines/statements, >= 80% branches; `src/lib/*.ts` >= 85% lines, >= 78% branches)

### User Data Directory (Windows & Linux)
All runtime user data is stored under `%APPDATA%\TaktLight\` on Windows or `$XDG_CONFIG_HOME/TaktLight/` (`~/.config/TaktLight/`) on Linux:
* `fixtures\user\` — custom imported and authored OFL `.json` profiles (override path via `TAKTLIGHT_FIXTURES_DIR`)
* `recent_projects.txt` — recently opened `.takt.xml` shows
* `untitled.takt.xml.autosave` — fallback crash-recovery autosave
* `logs\taktlight.log` — rolling application, panic, and UI error log

---

## License

MIT License — see [LICENSE](./LICENSE).
