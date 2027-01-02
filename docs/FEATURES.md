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
  * Continuous multi-port node discovery via `ArtPoll` / `ArtPollReply`, tracking nodes by IPv4 address and Art-Net 4 `BindIndex` (byte `211`), with `0.0.0.0:6454` broadcast RX on Unix/Linux and 3-frame `[0; 512]` clearing bursts whenever an active Art-Net universe transitions to zero (preventing Hold-Last-Look nodes from latching hazers or unparked channels).
  * **Art-Net 4 RDM** (`ArtTodRequest` `0x8000`, `ArtTodData` `0x8100`, `ArtRdm` `0x8300` carrying ANSI E1.20 RDM payloads) for discovering RDM responders behind Art-Net nodes and remotely configuring DMX start address, operating personality, and Identify mode (rate-limited inside the 44 Hz loop).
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

* **Unified Offline Fixture Database (2,200+ OFL & QLC+ Profiles) & `.qxf`/`.gdtf` Converters:**
  * Ships with a single compressed offline fixture database (`crates/taktlight-engine/assets/offline_fixtures.zip`, `~1.3 MiB`) bundling **2,221 schema-validated profiles** (`567` Open Fixture Library MIT/CC-BY-4.0 + `1,654` deduplicated QLC+ Apache-2.0 profiles with attribution in `THIRD_PARTY_LICENSES.md`) alongside built-in **`RLCV3`** and **5 first-party Generic static OFL profiles**.
  * Pure-Rust on-the-fly converters (`ofl/qxf.rs`, `ofl/gdtf.rs`) import local **`.json` (OFL)**, **`.qxf` (QLC+ XML)**, and **`.gdtf` (DIN SPEC 15800 ZIP)** files in `< 5 ms` via drag-and-drop or file picker and persist them under `%APPDATA%\TaktLight\fixtures\user\` (Windows) or `~/.config/TaktLight/fixtures/user/` (Linux).
* **2-Column `Fixtures` Library Browser & Rust-Backed Creator:**
  * Focused **2-column Master-Detail `Fixtures` workspace** (`Unified Fixture Database` | `Profile Inspector` with persisted `<SplitHandle>` sizing) dedicated to profile discovery, inspection, import, and authoring: filter across **`All` / `Custom` / `Standard` / `OFL` / `QLC+`** combinable with **`★ Favorites`**, category, and channel count, inspect DMX mode comparison tabs & `Ch 1..N` trait tables, hand off directly via **`Patch in Show`**, `Edit Fixture` / Copy-on-Edit `Edit as Template`, `Export JSON`, and confirmed `Delete` for custom profiles.
  * **Zero-Clutter Native Offline Catalog Resolution:** `FixtureLibrary` resolves `ofl/*` and `qlcplus/*` catalog IDs directly on demand from `offline_fixtures.zip` without copying unmodified database profiles into `fixtures/user/` (while embedding referenced profile JSON snapshots in `.takt.xml` and `.takt.zip` exports for full archival portability).
  * **Rust-Backed OFL-Style Fixture Creator:** Lossless round-trip editing via `taktlight-engine::ofl::creator`, quick-start templates, drag-and-drop channels auto-synced with DMX modes, structured OFL capability type dropdowns & color/gobo wheel editors, 16-bit coarse/fine pairing, smart reversible **Multi-Cell Matrix** grouping (`Per Pixel` / `Per Channel`), mode-entry chip reordering, Raw OFL JSON mode, live Rust DMX Channel Map validation, **`Save & Patch`** direct handoff, and a persistent **`AI Convert`** header popover.
  * Supports 8-bit and 16-bit (`fineChannelAliases`) `Intensity`, `Pan`, `Tilt`, `ColorIntensity` (`Red`, `Green`, `Blue`, `White`, `Warm White`, `Cold White`, `Amber`, `Lime`, `UV`, and subtractive `Cyan`, `Magenta`, `Yellow`), `ShutterStrobe` (open, closed, variable Hz strobe, random strobe), `WheelSlot` (physical color wheels with perceptual OKLAB slot matching and hysteresis), Beam & Optical traits (`Zoom`, `Focus`, `Iris`, `Frost`, `Gobo Wheel` + `Gobo Rotation`, `Prism` + `Prism Rotation`), and custom control/no-function channels.
  * Expands multi-cell pixel bars and LED matrices via `matrix.pixelCount`, `pixelGroups`, and `templateChannels` directly onto individual stage cells.
* **Full-Viewport 3-Pane `Patch` Console & Gig-Prep Tools:**
  * **Left Pane (`Fixture Picker & Patch Dock`):** Search the entire unified offline database (`Standard + Custom + OFL + QLC+`) with **`All` | `★ Fav` | `In Show`** quick filters, drag profiles directly onto any 512-channel grid cell with live collision/rollover ghost previews, or use the bottom **Patch Controls** footer (`Mode`, `Name Prefix`, optional `Group`, `Qty`, `Universe`, `Address`) to patch natively without cloning into `fixtures/user/`.
  * **Center Pane (Attached Universe Tab Bar, 512-Channel Grid & Multi-Select Rig Table):** Switch universes via the attached **`U1 | U2 | + Universe`** bar with a spacious single 512-channel grid by default plus an optional **`Dual View`** toggle for rollover inspection, inline **`Rollover`** switch (defaults to **OFF**), empty-state **Quickstart** & **Starter Show** cards when `0` fixtures are patched, and a scrollable **Patched Rig Table** (`This Universe | All Universes`) with `Ctrl/Shift+Click` multi-select for atomic batch `Auto-Pilot Category`, `Calibration`, and `Unpatch`.
  * **Right Pane (Canonical `Fixture Inspector` & In-Place DMX Mode Switching):** Consolidates per-fixture `Name` editing (`ShowCommand::RenameFixture`), `Inspect / Edit Profile in Fixtures →` jump, direct numeric `Universe` + `Address` move (and `Pick Address on Grid`), **`DMX Mode`** switching (`ShowCommand::ChangeFixtureMode`, synchronized across IPC/REST/OpenAPI/MCP with 1-click **`Shift Following Fixtures`** or **`Move to Next Free Spot`** atomic Undo resolution on overlap), `Auto-Pilot Category`, `Dimmer & White Calibration`, and `Stage Bounds` (for moving fixtures).
  * **Slim Header Modals & Menus:** **`Rig Check`** stepper (`←`/`→`, `Space` cycling White/Red/Green/Blue), dedicated **`Art-Net RDM`** modal (`Esc` / focus-trapped), **`Auto-Detect Categories`**, **`Export ▾`** dropdown (`CSV` & printable HTML/`PDF` DMX Patch Sheet), and a compact **`AI Migration`** popover with `Copy Prompt` and `MCP / API` link.
  * **Momentary `Locate / Identify`:** Hold to drive the selected fixture to full open white (`100%`) and release cleanly; `Shift+Click` latches Locate with a prominent Top Status Bar `LOCATE` warning badge.
* **Per-Fixture Calibration, Stage Bounds & Behavioral Roles:**
  * Configurable perceptual **Gamma ($\gamma$)** curve (default `2.2`), **Min / Max Dimmer DMX** deadzone clamping (with exact `0.0 → 0` bypass), **RGBW White Extraction** (`Off`, `Replace`, `Add` with `White Gain` and luminance compensation), extended `Amber`/`Lime`/`UV` emitter extraction, subtractive `CMY` mixing, and automatic **Virtual Dimmer** scaling on fixtures lacking a hardware master dimmer channel.
  * Per-fixture `<StageBounds>` (`pan_invert`, `tilt_invert`, `pan_tilt_swap`, `pan_min`/`pan_max`, `tilt_min`/`tilt_max`) evaluated in `f64` precision prior to 16-bit Pan/Tilt quantization, with an interactive **2D Safe-Zone overlay & draggable handles** in both **Patch** and **Studio XY Pad**, plus a live **`Jog & Capture Min/Max` Calibration Mode** (`RuntimeControl.calibration_preview`, open white + raw physical Pan/Tilt bypassing StageBounds, multi-fixture symmetric Pan mirroring, and automatic output restoration on exit).
  * Optional **Fixture Roles** (`Wash`, `Pixel Bar`, `Blinder`, `Strobe`) with one-click **Auto-Detect Categories** from OFL metadata to unlock concurrent role-aware lanes in Energy Auto-Pilot and Auto Timeline.
* **Embedded Profiles & Missing-Fixture Recovery:** Automatically embeds custom OFL profiles used in a show inside `.takt.xml` and `.takt.zip` files, and opens a guided recovery modal if a show references an unavailable profile.

---

## 3. 2D Spatial Stage Grid & Grouping

* **Interactive 2D Stage Canvas:**
  * Smooth pan and zoom (`15%` to `1200%`) with dynamically scaled pixel cells and legible cell index numbers when zoomed in.
  * Supports negative stage coordinates, optional snap-to-grid, one-click `Auto-Fit` framing, **2D Quick-Arrange** presets (`Line H`, `Line V`, `Arc / Circle`, `Grid`, `Distribute Evenly` with single-step atomic Undo), fixture rotation handles, marquee multi-selection, and empty-canvas click deselection.
  * **2D Group Highlighting & 1D Order Badges:** Selecting a Group dims non-member fixtures (`opacity: 0.25`) with a clear `GROUP: name (M / N)` header badge, lists Groups directly inside `Select`, and overlays `1..N` fixture order badges when editing 1D Order FX.
  * Live per-cell RGB and dimmer preview rendered directly from the Rust engine's evaluated DMX frame (accurately reflecting Color Wheel slots, hardware/software strobe gating, and parked channels).
* **Fixture & Partial-Cell Grouping:**
  * Switch between **`Fixtures`** mode (whole fixtures) and **`Cells`** mode (individual pixel cells inside multi-segment bars/matrices) with quick pattern selectors (`1/2`, `1/3`, `1/4`, `Invert`, `Clear`).
  * 1D spatial ordering rules per group: `Linear`, `Reverse`, `Center Out`, `Mirror`, `Odd/Even`, and `Blocks`.
* **Interactive 2D Spatial Shader Gizmos:**
  * Manipulate 2D shaders directly on the stage canvas with draggable, scalable, rotatable bounding boxes plus `Fit`, `Auto-Fit`, and `mirror_x` / `mirror_y` symmetry transforms. Gizmo visibility persists cleanly across workspace layout switches.

---

## 4. Trait-Space Mixer, Palettes & Procedural FX Engine

* **Referenceable Multi-Stop Palettes:**
  * Named `<ColorPalette>` presets edited in the visual **Color Palette Builder** with live OKLAB gradient previews, stop reordering, and multi-stop editing, plus normalized `<DimmerPalette>` (`0%–100%`), smart `<PositionPalette>` (16-bit Pan/Tilt, bipolar `-100%..+100%` `Pan Fan` / `Tilt Fan`, optional per-fixture `<FixtureOverride>` convergence points, and 1-click in-place `Update`), and `<BeamPalette>` (Zoom, Focus, Iris, dynamic OFL Gobo Wheel slots, Gobo Rotation, Prism, Prism Rotation, Frost) presets.
  * Updating any palette propagates automatically to every referencing FX block, scene, and timeline clip without manual re-programming.
* **Unified Studio FX Picker & Trait-Space Generators:**
  * **Main FX Picker & Live Animated Previews:** **`COLOR FX`** (`[2D Stage | 1D Order]`), **`DIMMER WAVE`** (`[2D Stage | 1D Order]`), **`STEP CHASER`** (with normalized Trait-Space **Chase Color / Background Color** mode working across RGB, RGB+Dimmer, RGBW, and pixel bars), **`DIMMER STEP`**, **`STROBE`**, **`AUDIO METER`**, **`STEP PHASER`**, and **`MOTION 2D`** (`Circle`, `Figure-8`, `Lissajous` Pan/Tilt oscillators with `0°–360°` phase spread, directly editable in the main FX Inspector alongside a *`+ Add Motion 2D FX`* shortcut from **Scene Controls → `POSITION`**), plus static trait fanning, compact **`FX`** badges on modulated channel strips, and **imperative `requestAnimationFrame` live animated previews** across Step Chaser (1–8 strip & comet trail), Step Phaser (active step highlight), AudioMeter (16-bar VU/Spectrum + peak hold), Strobe (sync/async flash cells), Curve 1D (animated playhead & fixture dots), and Motion 2D (live trajectory cursor) synced to active and Blind-preview scenes.
  * **2D Selection → Groups & Default Scene Target:** Wire `GROUPS +` directly to 2D fixture or cell selections (with count badge). Newly created Studio scenes automatically default their `Target` to the active 2D fixture/cell selection (or active Group, falling back to `All` when nothing is selected), and existing scenes can be retargeted anytime via **`Apply Current Selection (N)`** inside the `Target` dropdown (backed by comma-separated `TargetRef` resolution and visual target-diff highlighting).
  * **Studio `BLIND` Mode & Honest WYSIWYG Dark-Output Hint:** Preview scenes locally in Studio when Studio **`BLIND`** preview is active, and surface an inline quick-fix banner (`[+ Set White]` / `[+ Set Dimmer 100%]`) whenever a playing scene evaluates dark — never fabricating non-WYSIWYG preview light.
  * **Dual Timing Modes:** Lock effect rates to musical tempo (`BPM` / `Beats`) or absolute time (`Hz` / `Seconds`).
* **Layering & Precedence:** Combine independent color, dimmer, and modulation FX blocks cleanly using `HTP` (dimmer), `LTP` (color/base), and `Relative` (`Add`) blend modes.

---

## 5. Scenes, Sequences, Live Busking & Safety Controls

* **Bank-Organized Scenes & Live Snapshots:**
  * Organize scenes into color-coded, **drag-resizable Studio Bank columns** (`140px–360px`, persisted) with full-red active scene backgrounds, thin left edge-strip / `Shift+Click` play/stop triggers (so plain tile clicks safely select for editing without accidental live flashes), and per-scene `Fade In` / `Fade Out` envelopes.
  * **Live `Save Look as Scene Stack` (`Live → Save Look`):** Captures active scenes (auto-flattening active stacks) plus active Quick Color, Group Dimmer, Position/Beam, and Live Layer overrides into a reusable parallel **`Scene Stack`** (create new or update active stack) with optional **Save & Switch** seamless handover (replacing legacy Settings `Snapshot Live`).
  * **Drop 11.5 Studio FX Pack & Scene Stacks:** Parallel **`Scene Stack`** (`<SceneStack>` isolated scratch-buffer bottom-overrides-top LTP, per-entry mute/weight/overlap badges, `Edit Scene` jump), Multi-Attribute **`Step Phaser`** (`Dimmer`, `Color` including `var:main`/`var:accent`, `Pan/Tilt`, `Zoom`/`Focus`/`Shutter`), **`AudioMeter`** FX (Bass/RMS/Mid/High/24-Band Spectrum with Timeline fallback & symmetric `u`-space peak hold), dedicated **`Strobe`** FX (Software Phase-Synced with 44 Hz divisor snapping `> 11 Hz`, Async Random, and Hardware Shutter opt-in) + authored Static Shutter/Strobe in Studio `DIMMER` tab, **`Curve1D`** unipolar impulse waveforms (`ReverseSaw`, `ExpDecay`), and **`StepChase`** `Order: Random` (32-bit hash), discrete multi-color list (`Cycle` / `Random per Step` / `Random per Fixture`), and asymmetric Comet `Lead Fade` / `Tail Fade`.
  * **On-Surface `Keys` & `MIDI Map` Click-to-Learn:** Assign keyboard shortcuts and MIDI controls directly on Live Scene Pads, Group Dimmers, Speed Master, Tap Tempo, and Flash/Strobe (`Live → Keys` / `MIDI Map`) or inside **Studio → Scene Properties** (`Learn Key` / `Learn MIDI`).
  * **Interactive 5-Step `Getting Started` Guided Walkthrough (`Help → Getting Started`):** Non-blocking persistent checklist drawer that auto-opens on first launch when `0` fixtures are patched (dismissible with *"Don't show again"* and hidden under FOH Show Lock), providing clickable **`Go there`** workspace jumps, non-blocking **`ember`** spotlight rings around key controls, live progress tracking, and a 1-click **`Load Starter Show`** shortcut in Step 1.
  * **Unified Settings (`Ctrl+,`), UI Scaling & Shortcuts (`?`):** Deduplicated 6-tab **Settings Modal** (`Appearance & Layout` combining `90%–130%` persistent UI Scale + `Ctrl++/-/0`, Show Help Tooltips toggle, Workspace Layout switches & `Reset Layout`; `Project & Safety`; `Live Audio`; `Auto-Pilot`; `Automation & API`; `Updates`), `Alt+1..5` workspace navigation, high-blast-radius confirmation modals (`Delete Bank`, `Delete non-empty Track`, `MIDI Preset` overwrite) paired with non-blocking `[Undo]` toasts, and `?` Keyboard Shortcuts modal.
* **Multi-Step Scene Sequences & Direct Timeline Entry:** Build beat-synced or time-synced playlists of existing scenes with sequence-level defaults, compact 1-line draggable steps, `Loop`, `One-Shot`, `Bounce`, seeded deterministic **`Random`** step order, and optional **Random Next-Scene Jump** at sequence completion. Pick the **`TIMELINE`** tile in the FX Picker or drag an audio file directly onto Studio to create and open a Timeline Super-Scene immediately.
* **Pro Live Control Busking Console (`Live`):**
  * **Standalone Auto-Pilot Player Dock:** Persistent full-width bottom bar with active role icons, OKLAB palette swatch, Energy Tier badge, **Play / Pause / Prev / Next / Next Color** transport, beat-phrase progress bar, and a clickable **3–5 item upcoming effects queue** backed by deterministic shuffle-bag lookahead in Rust.
  * **Collapsible Full-Screen Console & FOH Show Lock:** Persisted draggable splitters and 1-click collapse toggles for both the Right Sidebar and `LIVE 2D STAGE PREVIEW` (retaining a slim `BPM / Tap / Speed` header strip when collapsed), **`S / M / L / XL`** pad sizing, bank accent borders, Hotkey/MIDI/Flash pad badges, global **Live Fade-Time Override** (`Scene | Snap 0s | 0.5s | 2s | 4s`), an 8-swatch **Live Quick-Color Bar**, and one-click **FOH Show Lock** restricting operation to `Live` only during gigs.
  * **24-Band Real-Time FFT Spectrum Display:** Streams log-spaced FFT magnitude bars from Rust's `LiveAudioAnalyzer` into Live Control with overlaid Energy Tier badge and optional toggle to classic meters.
  * **Scene Pads with Bank Filter Pills:** Filter pads to `All Banks` or focus any single bank, with live active indicators and one-click `Stop All`.
  * **Switchable Tempo Tap / Sync Tap (`T` hotkey):** `Tempo Tap` calculates live BPM from consecutive taps and aligns phase; `Sync Tap` aligns the downbeat immediately without altering a locked numeric BPM.
  * **Global Speed Master & Momentary Flash/Strobe:** Lock-free `0.25x`, `0.5x`, `1x`, `2x`, `4x`, and `Freeze` beat multipliers plus momentary `Flash / Strobe` applied via `RuntimeControl` (never recompiling `RenderPlan` or dirtying `.takt.xml`).
  * **Per-Group Live Mixer Strips:** Adjust live Dimmer, Hue Shift, Saturation, Strobe toggle/rate, `Full`, `Exclusive Full`, `Flash`, `Exclusive Flash`, and group `Blackout` overrides.
  * **Unified Settings (`Ctrl+,`), UI Scaling & Shortcuts (`?`):** 6-tab **Settings Modal** (`Appearance & Layout` combining `90%–130%` persistent UI Scale + `Ctrl++/-/0`, Show Help Tooltips toggle, Workspace Layout switches & `Reset Layout`; `Project & Safety`; `Audio / MIDI / Net`; `Auto-Pilot`; `Automation & API`; `Updates`), `Alt+1..5` workspace navigation, high-blast-radius confirmation modals (`Delete Bank`, `Delete non-empty Track`, `MIDI Preset` overwrite) paired with non-blocking `[Undo]` toasts, and `?` Keyboard Shortcuts modal.
* **MIDI Controller Integration (`midir`):**
  * Connect USB-MIDI input/output ports with one-click **MIDI Learn**, bidirectional Note/CC LED feedback (with mapped **`Idle`** standby states, automatic LED clearing on bank switch/disconnect/shutdown, and Novation Launchpad Programmer-Mode SysEx initialization), momentary Flash `SceneTrigger` release on `NoteOff`, and built-in hardware presets (**Akai APC Mini (mk1)**, **Akai APC Mini mk2** with `0x96` full-brightness LEDs, **Novation Launchpad**, **Behringer X-Touch Mini**) automatically wired to the current show's scenes, groups, transport, Auto-Pilot, and Hazer lanes.
  * **8-Bank Paging (`Bank 1–8`) & Fader Soft-Takeover:** Switch pages via UI buttons, keys `1–8` (when the MIDI tab is open), or mapped hardware `MIDI Bank Prev / Next` pads. `MidiSoftTakeoverTracker` (`Pickup ↑/↓`) prevents non-motorized faders from jumping DMX values until the physical fader reaches or crosses the software level.
* **Hazer / Fogger Safety Lanes (`Live → Atmo`, `<HazerLanes>`):**
  * Dedicated atmospheric fixture lanes with explicit **`SAFE` / `ARMED`** interlocks (always booting disarmed at DMX `0`, resetting `output_level` to `0` and disabling sliders when disarmed), deterministic **`max_burst_sec`** (`1–60 s`) auto-cutoff timers and **`cooldown_sec`** (`0–120 s`) safety cooldowns enforced inside the `44.0 Hz` Rust loop, **`Max DMX`** (`1–255`) venue smoke-detector ceilings, inline lane editing, confirmation before deleting an armed lane, emergency **`E-STOP ALL`**, and strict immunity from global Blackout, Grand Master, Flash/Strobe, and Energy Auto-Pilot.
* **Live Audio-Reactive Engine & Zero-Touch Energy Auto-Pilot (`cpal`):**
  * Captures microphone, line-in, or system audio loopback (Windows WASAPI loopback / Linux PipeWire & PulseAudio `*.monitor` sources) with pre-FFT **Auto-Gain (AGC)** (rolling `12 s` dBFS normalization, digital-silence guard, soft-knee limiter), `dt`-invariant 4-band multi-rate log-spectral-flux onset detection (`30–130 Hz` sub/kick, `130–500 Hz` low-mid, `500–2500 Hz` mid/harmonic, `2500–12000 Hz` high), `6.5 s` tempogram autocorrelation + comb-filter PLL beat tracking, and a `25 ms` WASAPI silence watchdog with automatic device failover reconnect.
  * Direct audio-reactive routing for **Live Beat Sync**, additive **Kick Flash** overlay (with `Reaction` speed and style-adaptive decay), **RMS Dimmer Modulation**, and **Bass/RMS FX Speed Modulation**, with per-machine preferences persisted in `live_io_config.json`.
  * **4-Tier Music Energy Estimator (`Silence`, `Low`, `Medium`, `High`):** Genre-adaptive scoring across beat-driven grooves and beatless orchestral/ambient music (`mid_energy` + `tempo_confidence` shifting), rolling adaptive AGC, instant bass-drop promotion (`drop_triggered`), silence gate, hysteresis deadband, and asymmetric attack/release dwell.
  * **One-Click Zero-Config Auto-Pilot (`AUTO` Top Bar Pill):** Accessible globally from the Top Status Bar or `Live → Auto-Pilot`, automatically enabling live audio + beat sync and running a dedicated `20 Hz` Auto-Pilot decision loop with a **3-tier fallback resolver**:
    1. Explicit Studio Bank roles (`Idle`, `Low`, `Medium`, `High`, `Color`) or curated `<EnergyProfile>` pools.
    2. Heuristic auto-classification of untagged show scenes.
    3. Zero-config procedural `__auto_*` scenes and OKLAB palettes synthesized directly into `RenderPlan` for newly patched rigs.
  * Supports concurrent per-`FixtureRole` lanes (`Wash`, `Pixel Bar`, `Blinder`, `Strobe`), per-field **Auto / Hold / Fixed** phrase-quantized shuffle-bag rotation (`Auto` adapts `8–64` beat FX phrases and ~2× Color phrases to BPM and musical texture), automatic half-time (`0.5x`) scaling above `152 BPM` on breakbeats (composed independently from the operator's busking `Speed Master` while honoring `Sync Tap` BPM lock), beatless fade widening with strobe suppression, isolated `__autopilot_color__` bed layering beneath FX scenes with exclusive `Colors` bank release, **Soft Manual Override** (`AUTO · PAUSED` on managed-bank takeover, `Color Manual` cue when overriding only the `Colors` bank), manual `Lock Tier` / `Next Scene` / `Next Color` controls in the Live Player Dock, and clean project-switch resets.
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
* **Versioned `.takt.xml` Project Format (`v1.6`):**
  * Human-readable, diff-friendly XML show format storing universes (Art-Net, sACN, and USB-DMX bindings), palettes (`<ColorPalette>`, `<DimmerPalette>`, `<PositionPalette>`, `<BeamPalette>`), patch, calibration, `<StageBounds>`, fixture roles, groups, FX library (including `<Motion2D>`, `<Strobe>`, `<AudioMeter>`, `<StepPhaser>`, and `<SceneStack>`), scenes, sequences, timelines, keyframe automation curves, loop regions, markers, Auto Timeline zones/settings, custom track heights, bank colors, key bindings, group mixer strips, MIDI mappings (`<MidiMappings>`), Hazer safety lanes (`<HazerLanes>`), Energy Auto-Pilot profiles (`<EnergyProfiles>`), and embedded custom OFL fixtures.
  * Automatic backward-compatible migration of older show files (`v0.9` through `v1.5` → `v1.6`) and read-only safety protection when opening files from newer schema versions.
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
  * Exposes **28 validated JSON-Schema tools** (covering universes, USB-DMX discovery/preference, fixture grid patching, fixture renaming, Stage Bounds, groups, color harmony, dimmer, position & beam palettes, FX blocks including `motion_2d`, scenes, audio analysis, timelines, beat/transient-snapped clip placement, OFL validation/saving, live runtime control including live XY/beam overrides, Art-Net RDM management, Auto-Pilot queue promote, live fade override & quick-color bar, Hazer safety lanes, MIDI hardware presets, Undo/Redo, and `.takt.zip` bundle export) and **8 read-only `taktlight://` inspection resources**.
  * Supports built-in **Streamable HTTP** (`POST /mcp`) and a standalone zero-bloat **stdio wrapper binary** (`taktlight-mcp`) restricted strictly to loopback connections.
  * Surfaces clean copyable **Direct Endpoint URLs** (`REST`, `MCP`, `OpenAPI`, `WebSocket`) plus a collapsed generic MCP JSON / `taktlight-mcp` stdio hint inside **Settings (`Ctrl+,`) → Automation & API** (while keeping `GET /api/v1/mcp/configs` available for automation tools).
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

---

## 10. Pro Live Console Overhaul, Touch Web Remote, Pop-Outs & External Control (Drop 12)

* **2-Zone `Pads & Faders` & Unified `Priority (0–10)` (`#75`):**
  * Auto-hidden bottom **Fader Bank** under the Live Scene Pad Grid supporting **Raw DMX Channel(s)** (`HTP`/`LTP`, `0%` = Released), **Scene Intensity Faders** (intensity-only scaling preserving Pan/Tilt & Color Wheel slots), and **Group Dimmer Faders**; retired right-sidebar `Group Dimmers & Flash` and `Flash All`.
  * Single unified **`Priority (0–10)`** (default `5`) across Scenes and Live Faders with a **2-Pass Override Tier (`8–10`)** evaluated after Color Mix, Group Dimmers, and Audio-Mod (strictly below Grand Master, Blackout, Hazer Safety, and Channel Park), with monotonic pre-v1.7 `.takt.xml` migration onto Pass 1 (`1..=7`).
* **`Live Color Mix`, `Manual Cue List (GO)` & 1-Click `KEY`/`MIDI` Quick-Mapping (`#76`, `#77` Part 2, `#82`):**
  * Dedicated **`Color Mix`** tab replacing the legacy Quick-Color Bar with editable Color Lists, live **`MAIN` / `ACCENT`** FX color variables (`"var:main"` / `"var:accent"`), and an LTP-sorted **`Group × Color Matrix`** with smooth `Rel [×]` fade-outs and WW/dimmer-only fixture protection.
  * **`Manual Cue List (GO)`** (`SequencePlaybackMode::ManualGo`) backed by Rust `CueListRuntime` for smooth multi-step crossfades on `GO` / `BACK` / Jump (preserving global beat phase on shared scenes), capture-phase `Space = GO`, and optional `Clear Color Mix overrides on GO`.
  * Ableton-style 1-click **`KEY`** and **`MIDI`** header mapping toggles in Live and Studio with `Delete`/`Backspace` unbinding and `LiveFader` (soft-takeover), `CueGo`, and `CueBack` MIDI targets.
* **Custom Live Tabs & Detachable Pop-Out Windows (`#43.2`, `#43.3`, `#76`):**
  * Persisted **`live_tabs`** (`.takt.xml` v1.7, reversible `ShowCommand` undo, atomic scene-delete unlink) featuring flat grids + optional named sections, FOH-Lock-gated **Edit Mode**, multi-select bank-filterable **Add Scenes** picker, per-button overrides (`Inherit` / `Latch` / `Flash` + label + per-tab hotkey), `"Send to Tab"` context action, and strict per-tab hotkey isolation.
  * Detachable multi-monitor **Pop-Out Windows (`↗`)** for `Pads & Faders`, `Color Mix`, `Cue List`, Custom Live Tabs, `2D Stage Preview`, and `DMX Monitor` via async secondary Tauri v2 `WebviewWindow`s (`?popout=...`) that always start docked, synchronize live via Rust events without unnecessary 44 Hz streams, and re-dock cleanly on close.
* **Tablet & Phone Touch Web Remote (`/remote`), Stream Deck USB, OSC & DMX-In:**
  * Zero-CDN offline **Touch Web Remote** served at `GET /remote` from TaktLight's Axum HTTP/WS server with opt-in LAN bind (`0.0.0.0`), mandatory PIN/Bearer token authentication, and an offline pure-SVG **QR Code** generator (`src/lib/qrCodeSvg.ts`).
  * **Direct Elgato Stream Deck USB Driver (`protocol/streamdeck.rs`):** Zero-C-dep background HID driver for Mini, Original, MK.2, XL, and Stream Deck+ (with rotary dials), live RGB key tile rendering, and dark-screen reset on disconnect.
  * **Native UDP OSC In/Out (`sync/osc.rs`):** Pure-Rust OSC 1.0 message & `#bundle` codec and non-blocking UDP bridge mapping `/taktlight/*` into `RuntimeControl` with optional state feedback transmit.
  * **Art-Net & sACN DMX Input + `HTP`/`LTP` Merge (`protocol/dmx_input.rs`):** Non-blocking external DMX listener with self-loop prevention (ignoring own sACN CID & local NIC IPs), lock-free Stage 4 `HTP`/`LTP` universe merge (below Blackout, Hazer Safety, and Channel Park), and DMX channel triggers (`Grand Master`, `Blackout`, `Cue GO`/`BACK`, `Scene`, `Live Fader`, `Group Dimmer`).
