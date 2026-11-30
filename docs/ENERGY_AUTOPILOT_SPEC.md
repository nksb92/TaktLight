# Live Music Energy Measurement & Auto-Pilot Specification

## 1. Overview & Effort Breakdown

Extends TaktLight's existing Drop 2 Live Audio-Reactive pipeline (`cpal` mic/line-in/WASAPI loopback + dual-band FFT in `crates/taktlight-engine/src/audio/live.rs`) with real-time musical energy tier classification (`Silence`, `Low`, `Medium`, `High`) and automated scene/palette playback (**Energy Auto-Pilot**).

| Module | Scope | Estimated Effort |
| :--- | :--- | :--- |
| **1. Energy Estimator (`audio/energy.rs`)** | Composite energy score (RMS + bass/high bands + onset density), rolling adaptive AGC, silence gate, asymmetric attack/release hysteresis | **3–4 hrs** |
| **2. Auto-Pilot Engine (`audio/autopilot.rs`)** | Shuffle-bag no-repeat randomizer, beat/time independent rotation for Effect & Color pools, bank isolation, manual busking soft-override, tier lock/force | **3–4 hrs** |
| **3. Evaluator Palette Override (`fx/scene.rs`, `state/runtime.rs`)** | Zero-recompilation runtime `ColorPalette` substitution with smooth crossfade on Auto-Pilot managed scenes, per-scene `preserve_colors` opt-out, per-tier dimmer ceiling | **2–3 hrs** |
| **4. XML Persistence & Undo (`show/xml.rs`, `show/undo.rs`)** | Named `<EnergyProfiles>` per `.takt.xml` show file, `UpsertEnergyProfile` / `DeleteEnergyProfile` undoable commands, backward-compatible XML migration | **2–3 hrs** |
| **5. Tauri IPC, MIDI & Live Control UI** | Tauri snapshot & commands, MIDI targets (toggle, lock, next scene/color), Live Control Auto-Pilot sub-tab with energy meter, threshold markers, profile & tier pool editors | **4–6 hrs** |
| **6. Verification (Rust + Vitest)** | Unit tests for AGC/hysteresis/drops/breakdowns, shuffle-bag, palette crossfade, XML round-trip, and UI/store tests | **2–3 hrs** |
| **Total** | Complete end-to-end Live Energy Auto-Pilot | **~16–23 hrs** |

---

## 2. Energy Measurement & Classification (`audio/energy.rs`)

### 2.1 Composite Musical Energy Score
At every audio analysis chunk, `MusicEnergyEstimator` consumes `LiveAudioMetrics` (`rms_level`, `bass_energy`, `high_energy`, `kick_triggered`, `snare_triggered`) and computes:

1. **Onset Density (`onset_density ∈ [0, 1]`):** Counts kick and snare hits inside a sliding `2.5 s` window, normalized against `5.0` onsets/sec (saturated at `1.0`). Distinguishes energetic driving rhythms from loud steady vocals/pads.
2. **Raw Composite Energy (`raw_energy ∈ [0, 1]`):**
   $$E_{\text{raw}} = \text{clamp}\big(0.40 \cdot \text{RMS} + 0.25 \cdot E_{\text{bass}} + 0.15 \cdot E_{\text{high}} + 0.20 \cdot D_{\text{onset}},\, 0,\, 1\big)$$
3. **Adaptive Auto-Leveling (Rolling AGC):**
   - Tracks a rolling window (`agc_window_sec`, default `18.0 s`) of downsampled `raw_energy` bins (`~10 Hz` buckets).
   - Computes dynamic floor (`p10`) and dynamic ceiling (`p88`, clamped to `>= 0.20` with minimum `0.12` span so quiet room noise is never boosted into `High`).
   - Applies a concave lift (`linear^0.82`) and smooths `normalized_energy ∈ [0, 1]` via EMA (`tau ≈ 0.25 s` up / `0.48 s` down) so right-skewed musical peaks do not compress steady verses into `Low`.

### 2.2 Four-State Classification & Asymmetric Hysteresis
States: `Silence` (`Idle`), `Low`, `Medium`, `High`.

1. **Silence Gate:** If `rms_level < silence_threshold` (default `0.06`), candidate state is `Silence`.
2. **Tier Thresholds + Hysteresis:** Above the silence gate, `normalized_energy` is compared against `low_to_med_threshold` (default `0.26`) and `med_to_high_threshold` (default `0.70`) with deadband `± hysteresis / 2` (default `0.05`) around the currently active tier to eliminate boundary chatter.
3. **Directional Asymmetric Attack / Release Dwell:**
   - **Rising energy (e.g. `Low → Medium` or `Low → High`):** Dwell accumulates across any candidate above `current_tier` (so oscillating `Medium ↔ High` on kicks does not reset the timer) and promotes after `attack_sec` (default `0.55 s`).
   - **Falling energy (e.g. `High → Medium` or `→ Silence`):** Dwell accumulates across any candidate below `current_tier` and demotes after `release_sec` (default `2.8 s`), preventing 1-bar drum fills or brief pauses from prematurely dropping energy.

### 2.3 Rolling 16-Second Style Vector & Continuous Feel Adaptation
Without ever switching profiles automatically, `MusicEnergyEstimator` tracks three rolling `16.0 s` musical texture metrics (smoothed with `tau = 2.0 s`):
- **`pulse_regularity ∈ [0, 1]`:** Coefficient-of-variation + density score of inter-kick intervals (`1.0` = steady 4-on-the-floor grid, `0.0` = syncopated or beatless).
- **`spectral_brightness ∈ [0, 1]`:** Rolling high-band vs. total low+high spectral energy ratio.
- **`sub_sustain ∈ [0, 1]`:** Rolling `p35 / p90` bass envelope ratio weighted by bass presence (`0.0` = short punchy kicks, `1.0` = sustained 808 sub-bass).

Gated by the per-profile `style_adaptation` slider (`0.0..1.0`, default `0.45`):
1. **Adaptive energy weights:** Relentless 4/4 beats shift raw energy weight slightly toward high-band/spectral expansion (catching synth/hi-hat drops); syncopated sustained-sub grooves shift weight toward RMS and bass.
2. **Fade & rotation feel:** Steady 4/4 tightens transition/palette fades and slightly briskens rotation cadence; syncopated/sub-heavy grooves lengthen fades and hold looks slightly longer.
3. **Accent flash routing:** When `style_adaptation >= 0.25` on syncopated/sub-heavy grooves (`sub_sustain > 0.45 && pulse_regularity < 0.45`), accent flash triggers route from **snare** backbeats instead of kicks so sustained 808 notes do not cause erratic kick-flashes.

---

## 3. Automated Scene & Color Selection (`audio/autopilot.rs`)

### 3.1 Dual-Layer Studio Banks (FX Banks + Color Bank)
Each show uses a single Auto-Pilot configuration paired with Studio bank roles (`Off | Idle | Low | Med | High | Color`):
- **FX Layer (`__autopilot__`):** Studio banks tagged `Idle`, `Low`, `Med`, or `High` (`ShowState.bank_energy_tiers`) supply each tier's FX scenes.
- **Color Layer (`__autopilot_color__`):** Studio banks tagged `Color` (`ShowState.autopilot_color_banks`, e.g., `Colors`) run simultaneously in parallel with the FX layer, rotating color scenes every `color_rotate_beats`. Any `ColorPalette` referenced by the active Color scene is also mirrored onto `__autopilot__` so 2D color shaders re-skin smoothly in sync (unless `keep_baked_scene_colors` is checked for that tier).
- **Live Manual Color Override:** Clicking any button inside a `Color`-role bank while Auto-Pilot is running yields only the Color layer and re-skins active shaders to that color while FX rotation continues uninterrupted; clicking **Next Color** resumes automatic color rotation.
- `effect_rotate_beats` / `color_rotate_beats`: Independent beat-quantized rotation intervals while staying inside a tier (`0` disables in-tier rotation). Falls back to `fallback_bpm` (`120.0`) when live BPM is not locked.
- Optional per-tier live modifiers (each `Option<...>` defaulting to `None` = Inherit):
  - `speed_multiplier`: `0.25x..4.0x`
  - `transition_fade_sec`: override scene fade-in/out duration for Auto-Pilot transitions
  - `kick_flash_enabled` + `kick_flash_divider`: enable/disable live accent flash per tier (e.g. `ON` every `8` kicks on `High`)
  - `dimmer_ceiling`: `0.0..1.0` brightness cap for the managed tier

### 3.2 Shuffle-Bag Randomization
Each `(EnergyTier, PoolKind)` maintains a shuffle bag of remaining indices. When depleted, the bag reshuffles while guaranteeing the first pick of the new bag does not repeat the immediately preceding item (when `pool.len() > 1`).

### 3.3 Bank Isolation & Soft Manual Override
- Auto-Pilot triggers its chosen scene inside `profile.target_bank` (default `"__autopilot__"`) so manually busked overlay scenes, Flash/Strobe, and group dimmers always stack freely on top.
- Manually triggering a scene that belongs to `profile.target_bank` sets `paused_by_manual = true` so Auto-Pilot yields immediately without fighting the operator, until **Resume** is clicked.
- Operator controls (UI + MIDI): `Enable/Disable`, `Resume`, `Lock Tier`, `Force Tier` (`Silence` / `Low` / `Medium` / `High`), `Next Scene`, `Next Color`, and live `Profile / Mood` switching.

---

## 4. Runtime Palette Crossfade (`fx/scene.rs` & `state/runtime.rs`)

`RuntimeControl` carries `palette_override: Option<PaletteOverrideRuntime>`:
- `target_scene_id`: restricts override strictly to the Auto-Pilot's managed scene(s) so manual overlay scenes keep their own colors.
- `prev_palette_id`, `active_palette_id`, `fade_start_t_sec`, `fade_duration_sec`: evaluated inside `sample_color_palette_linear` / `sample_color_palette_linear_ex` by sampling both palettes at the FX generator's spatial/temporal coordinate `w` and blending linearly across `fade_duration_sec`.
- Zero `RenderPlan` recompilation and deterministic at any evaluation time `t_sec`.

---

## 5. Persistence (`.takt.xml`)

`ShowState` persists Studio FX bank tier tags under `<BankEnergyTiers>`, Color-layer banks under `<AutoPilotColorBanks>` (`<Bank name="Colors"/>`), and the show's Auto-Pilot timing/detector settings under `<EnergyProfiles>` (all omitted when empty for full backward compatibility). Legacy shows without `<BankEnergyTiers>` or `<AutoPilotColorBanks>` seamlessly fall back to per-tier `scene_ids` / `palette_ids`.
