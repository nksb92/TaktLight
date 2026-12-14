# Live Music Energy Measurement & Auto-Pilot Specification

## 1. Overview & Architecture

Extends TaktLight's Live Audio-Reactive pipeline (`cpal` mic/line-in/WASAPI loopback in `crates/taktlight-engine/src/audio/live.rs`) with 4-band multi-rate DSP, tempogram PLL tempo/phase locking, real-time multi-genre energy tier classification (`Silence`, `Low`, `Medium`, `High`), and zero-interaction lighting automation (**Energy Auto-Pilot**).

| Module | Scope |
| :--- | :--- |
| **1. Live Audio Capture & Multi-Rate DSP (`audio/live.rs`)** | Pre-FFT 12 s dBFS Auto-Gain + soft-knee limiter, 4-band multi-rate log-spectral-flux (`4:1` decimated `30–130 Hz` sub/kick, `130–500 Hz` low-mid, `500–2500 Hz` mid, `2500–12000 Hz` high), 1.2 s median/EMA baseline, 6.5 s tempogram autocorrelation + comb phase tracker, WASAPI loopback 25 ms silence watchdog (>80 ms stall synthesis) & stream failover reconnect |
| **2. Genre-Adaptive Energy Estimator (`audio/energy.rs`)** | Composite energy score across RMS, bass/mid/high bands, onset density & `tempo_confidence`, rolling adaptive AGC, beatless weight shift (`beatless_factor`), instant bass-drop promotion (`drop_triggered`), rolling 16 s texture vector, silence gate, asymmetric attack/release hysteresis |
| **3. Zero-Config Auto-Pilot Engine (`audio/autopilot.rs`)** | 3-tier fallback resolver (tagged Studio banks → untagged scene heuristic classification → internal `__auto_*` procedural archetypes), phrase-quantized shuffle bags, OKLAB mood-weighted palette scoring (`PaletteMoodScore`), automatic `0.5x` half-time scaling (>152 BPM breakbeats), beatless fade widening + strobe exclusion, `silence_blackout` release |
| **4. Dual-Layer Evaluator, PLL & Palette Override (`fx/scene.rs`, `state/runtime.rs`)** | `__autopilot_color__` evaluated underneath `__autopilot__` with dimmer stripped when FX active, dimmer ceiling across both banks, inline/grayscale color protection under `palette_override`, normalized `canvas_xy` dimmer-only gradient fallback, smooth `BeatClockAnchor::nudge_external_pll` |
| **5. Tauri App Lifecycle, Background Tick & Undo (`src-tauri/src/lib.rs`, `show/undo.rs`)** | Startup restore of `LocalLiveIoConfig`, 1-click `AUTO` activation (auto-starting live capture + beat sync), dedicated 20 Hz `"taktlight-autopilot-tick"` background loop, reversible `SetBankColor`/`SetBankAutoPilotRole` Undo commands, clean `autopilot` reset on project switch |
| **6. Top Bar Global Control & Verification (Rust + Vitest)** | Global `TopStatusBar` `AUTO` pill with live tier badge, `liveAudioConfig.auto_gain` toggle, friendly `__auto_*` labels, Rust + Vitest regression suites |

---

## 2. Live Capture, Multi-Rate FFT & Energy Classification (`audio/live.rs`, `audio/energy.rs`)

### 2.1 Live Capture Lifecycle & Pre-FFT Auto-Gain
- **Startup Restore & Reconnect Failover:** `AppState::new_with_fixtures_dir` restores persisted `audio_device_name`, `audio_loopback`, `audio_auto_gain`, `audio_gain`, `audio_sensitivity`, `audio_reaction_speed`, and `audio_beat_sync_enabled` from `live_io_config.json` into `LiveAudioCapture` immediately on launch. Inside the capture worker thread, `cpal` stream error callbacks set an atomic reconnect flag, triggering automatic re-open with default-device fallback.
- **WASAPI Loopback Silence Watchdog:** When Windows WASAPI loopback pauses callbacks during system audio silence, a worker watchdog detects silence gaps exceeding `80 ms` and injects `25 ms` synthetic silent ticks via `LiveAudioAnalyzer::process_silence_tick`, ensuring `rms_level`, pulses, and Auto-Pilot cleanly decay to `EnergyTier::Silence` regardless of active UI tab.
- **Pre-FFT Auto-Gain (`auto_gain: bool`, default `true`):** Tracks a rolling `12.0 s` dBFS peak/RMS distribution (`p88` target `-10 dBFS`), computes a smoothly bounded scalar multiplier (`0.1x..16.0x`, skipping digital silence `< 1e-4`), and applies a soft-knee limiter above `0.75` before FFT windowing so both quiet mixer line-ins and hot mics drive consistent dynamics; manual `Gain` acts as a `1.00x` trim multiplier when `AUTO ON` is active.

### 2.2 Multi-Rate 4-Band Spectral Flux & Tempogram PLL
1. **Decimated Low Band (`30–130 Hz`):** A 7-tap anti-aliased `4:1` decimator yields `~11.7 Hz/bin` resolution at `48 kHz` for sub-bass vs. kick separation, paired with full-rate FFT covering `130–500 Hz` (low-mid), `500–2500 Hz` (harmonic/vocal/guitar mid), and `2500–12000 Hz` (high/snare/hi-hat), all smoothed using true `dt`-invariant time constants (`1 - exp(-dt / tau)`) across arbitrary buffer sizes (`64..2048`) and sample rates.
2. **Self-Calibrating Median/`p90` Crest Thresholds & Decoupled Cooldowns:** Log-compressed spectral flux is normalized against a `1.17 s` rolling median/`p90` spread + EMA baseline so `sensitivity = 0.50` works cleanly across soft acoustic kits and compressed mixes (`Sensitivity` acts as a `±` trim bias). Transient refractory bounds (`0.095–0.15 s` kick, `0.080–0.12 s` snare) adapt only to physical tempo bounds—never `reaction_speed`—while `reaction_speed` governs RMS/flash envelope decay and feeds `filter_accent_pulse_ex` in Auto-Pilot.
3. **Tempogram Autocorrelation & Comb Phase Tracker:** A continuous `6.5 s` onset envelope evaluates lag candidates from `55 to 190 BPM` with harmonic octave preference and comb-filter phase alignment (`estimated_bpm`, `tempo_confidence`, `beat_phase`).
4. **Phase-Locked Beat Sync (`BeatClockAnchor::nudge_external_pll`):** When `beat_sync_enabled && tempo_confidence >= 0.40`, Rust gently steers internal BPM and beat phase (capped at `<= 0.06` beats per tick), eliminating off-beat phase stutters on Hip-Hop, DnB, and Rock.

### 2.3 Composite Energy, Beatless Adaptation & Instant Bass Drops
At every live audio update, `MusicEnergyEstimator::update_with_context` consumes `LiveAudioMetrics` (`rms_level`, `bass_energy`, `mid_energy`, `high_energy`, `kick_triggered`, `snare_triggered`, `tempo_confidence`):

1. **Authoritative Single Estimator:** `LiveAudioAnalyzer` does not run a duplicate estimator; `lib.rs` feeds live metrics once into `EnergyAutoPilotController`'s single `MusicEnergyEstimator` and writes the authoritative `EnergyReading` back to `shared_metrics`.
2. **Genre-Adaptive Composite Weighting:** Normal steady/groove weighting blends `RMS`, `bass_energy`, `mid_energy`, `high_energy`, and `onset_density`. When `tempo_confidence` and `onset_density` remain low (`beatless_factor → 1.0`, e.g., classical/orchestral/ambient swells), weight shifts toward `RMS` + `mid_energy` so dynamic crescendos still promote smoothly `Low → Medium → High`.
3. **Adaptive Auto-Leveling & Instant Drops:** Tracks an `18.0 s` rolling `raw_energy` AGC window (`p10`/`p88` floor/ceiling). After `active_audio_sec >= 1.2` of calm breakdown/build (`pre_drop_energy_ema`, `pre_drop_bass_ema`), a sudden bass/RMS impact sets `drop_triggered = true` and promotes directly to `EnergyTier::High` on a single tick (`< 50 ms`) bypassing `attack_sec`.
4. **Rolling 16 s Texture Vector:** Tracks `pulse_regularity`, `spectral_brightness`, and `sub_sustain` to adapt fades, rotation cadence, and kick/snare accent routing under `style_adaptation`.

---

## 3. Automated Scene & Color Selection (`audio/autopilot.rs`)

### 3.1 Three-Tier Zero-Config Resolution
1. **Tier 1 (Explicit Studio Bank Roles):** Uses Studio banks tagged `Idle`, `Low`, `Med`, `High` (`ShowState.bank_energy_tiers`) and `Color` (`ShowState.autopilot_color_banks`), with bank role and bank color edits routed through reversible `ShowCommand::SetBankAutoPilotRole` / `SetBankColor` undo commands.
2. **Tier 2 (Auto-Classified Authored Scenes):** If no banks are tagged, `resolve_show_autopilot_profile_with_assets` classifies existing authored scenes and FX blocks by dynamic rate/envelope/strobe characteristics into `Low`/`Medium`/`High` pools and populates OKLAB palettes automatically.
3. **Tier 3 (Procedural Rig Archetypes & Per-Category Role Lanes):** If a patched rig has fixtures (`cell_count > 0`) and zero usable scenes, `build_procedural_autopilot_assets_for_roles` generates internal `__auto_*` FX blocks, scenes, and 6 curated OKLAB palettes directly inside the compiled `RenderPlan` (never polluting `ShowState` or `.takt.xml`), ensuring 1-click Auto-Pilot always outputs coherent DMX out of the box.
   - **Optional Per-Fixture Categories (`FixtureRole`):** Fixtures may carry an optional instance-level `role` (`Wash`, `PixelBar`, `Blinder`, `Strobe`, persisted as `@role` on `<FixtureInstance>`). When all fixtures are unassigned (`None`), Auto-Pilot runs the single global `"all"` lane unchanged. When any fixture has a role, `compile_render_plan` synthesizes internal `__role_<role>` (and `__role_generic`) groups, and `EnergyAutoPilotController` drives independent per-role managed banks (`__autopilot_wash__`, `__autopilot_pixelbar__`, `__autopilot_blinder__`, `__autopilot_strobe__`) sharing the active `EnergyTier`, `BeatClockAnchor`, and `palette_override` while keeping `Blinder`/`Strobe` silent in `Silence`/`Low`/`Medium`, white-biased via inline colors in `High`, and strobe-excluded during beatless passages. Kick flashes also weight toward `Blinder`/`Strobe` (`1.0x`) over `Wash` (`0.20x`) when dedicated punch fixtures are present.

### 3.2 Musical Feel & OKLAB Palette Mood Selection
- **Phrase-Quantized & Auto Rotation:** Each tier's **FX Rotate** and **Color Rotate** independently support **Auto** (`effect_rotate_auto` / `color_rotate_auto`), **Hold** (`0` beats), or **Fixed** beat counts (`effect_rotate_beats` / `color_rotate_beats`). New profiles default `Low`/`Medium`/`High` to **Auto** and `Silence` to **Hold**; in **Auto** mode, `resolve_auto_rotate_beats` (shared with Auto Timeline) picks clean power-of-2 musical phrases (`8/16/32/64` beats for FX, `16/32/64/128` beats for Color — ~2× slower for visual cohesion) adapted to energy tier, BPM, rolling musical texture, and deterministic seeded variation. Fixed beat counts continue to align to phrase boundaries using `effective_rotate_beats`.
- **Automatic Half-Time Scaling:** At sustained high-tempo breakbeats (`estimated_bpm > 152 && (pulse_regularity < 0.55 || sub_sustain > 0.50)`), Auto-Pilot automatically sets `speed_multiplier = Some(0.5)` unless a tier override is locked.
- **Beatless Safe Behavior:** During ambient/beatless passages (`beatless_factor >= 0.55`), transition/palette fades widen to `2.5–4.0 s` and `strobe_or_step_scene_ids` are filtered out of eligible picks.
- **OKLAB Mood-Weighted Shuffle Bags:** `score_palette_mood` scores palettes on warmth, chroma, contrast, and alert-strobe detection (e.g., penalizing high-contrast red/blue "Emergency" palettes during calm/beatless passages).
- **Silence Release:** Entering `EnergyTier::Silence` with an empty silence pool releases both `__autopilot__` and `__autopilot_color__` and clears `palette_override` so fixtures black out cleanly.

### 3.3 One-Click Activation, Background Ticker & Soft Override
- **Global Top Bar `AUTO` Pill:** Clicking `AUTO` in `TopStatusBar` (or toggling Auto-Pilot without a forced tier) automatically enables `LiveAudioCapture` (restoring saved device/loopback or defaulting to loopback on Windows), turns on `auto_gain` and `beat_sync_enabled`, and displays live tier status (`AUTO · LOW/MED/HIGH/IDLE`).
- **Deterministic 20 Hz Ticker:** A dedicated `"taktlight-autopilot-tick"` thread in `src-tauri/src/lib.rs` drives `tick_beat_rotation_fallback` every `50 ms` across all workspaces cleanly decoupled from UI polling, and `new_project` / `import_show_xml` reset `EnergyAutoPilotController` state.

---

## 4. Dual-Layer Evaluator & Runtime Palette Crossfade (`fx/scene.rs`, `state/runtime.rs`)

- **Color Underlay Ordering:** `evaluate_scenes_and_live_layers` sorts `__autopilot_color__` underneath `__autopilot__` regardless of trigger order. When an Auto-Pilot FX scene is active, dimmer traits from `__autopilot_color__` are stripped so static `1.0` dimmers in Studio color banks never clamp underlying FX dimmer chases or overwrite 2D color shaders, while `autopilot_dimmer_ceiling` enforces per-tier brightness caps across both banks.
- **Palette Override Scoping & Protection:** `RuntimeControl.palette_override` crossfades palettes linearly in Stage 2 without recompiling `RenderPlan`. Substitution is restricted to `palette_ref`-driven elements (preserving `grayscale` shading and explicit inline white/blinder hex colors) and applies normalized spatial `canvas_xy` gradient fanning on dimmer-only Auto-Pilot scenes.

---

## 5. Persistence (`.takt.xml` & `live_io_config.json`)

- `.takt.xml` persists Studio FX bank tier tags under `<BankEnergyTiers>`, Color-layer banks under `<AutoPilotColorBanks>`, and show Auto-Pilot detector/mood settings under `<EnergyProfiles>` (backward-compatible `#[serde(default)]`).
- Per-machine audio device and WASAPI loopback selections persist separately in `live_io_config.json` (`%APPDATA%/TaktLight/`), keeping portable show files clean across machines.
