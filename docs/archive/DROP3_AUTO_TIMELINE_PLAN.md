# Drop 3: Auto Timeline, Implementation Plan

Target reader: an implementation agent working phase by phase. Every phase ends with a green test run. Do not start a phase before the previous one passes verification.

Source of truth for scope: [ROADMAP.md, Drop 3](../ROADMAP.md). Ground rules: [GEMINI.md](../../GEMINI.md). Read both before starting.

---

## 0. Ground Rules For This Drop

* **Rust computes, React edits.** All energy analysis, zone detection, and clip generation live in `crates/taktlight-engine`. TypeScript only renders, edits persisted data, and provides simplified browser fallbacks.
* **One undo step per generation.** The whole generation (new tracks, clips, markers, materialized scenes, blocks, palettes) is applied through one new `ShowCommand::Batch`.
* **Backward compatible schema.** Every new field uses `#[serde(default)]` plus `skip_serializing_if` when empty or default. Bump `CURRENT_SHOW_SCHEMA_VERSION` from `"1.2"` to `"1.3"`. No migration function is required because all changes are additive; add round trip tests instead.
* **Rust and TS parity.** Every schema change must be mirrored in:
  * `crates/taktlight-engine/src/show/xml.rs` (domain struct + `*Xml` struct + conversion both ways)
  * `src/lib/mixerLogic.ts` (TS types)
  * `src/store/useTaktStore.ts` (TS XML serializer near line 1400 and parser near line 2090)
  * `src/lib/mixerLogic.ts` timeline simulation (`evaluateSimulationLayersToDmx`, near line 2358) for engine primitives
* **Determinism.** Generation is a pure function of `(ShowState, TrackEnergyAnalysis, AutoTimelineSettingsDef)`. Randomness only through the existing xorshift `ShuffleBag` with an explicit seed.
* **No blocking on the 44 Hz thread.** Analysis and generation run in Tauri commands (use `tauri::async_runtime::spawn_blocking` for analysis).
* **Verification commands after every phase:**
  * `cargo test -p taktlight-engine --lib`
  * `cargo test -p taktlight-app`
  * `npx tsc --noEmit`
  * `npm run test -- --run`

### Key existing code you will touch or reuse

| Concern | Location |
| :--- | :--- |
| `ClipDef`, `TrackDef`, `TrackType`, `TimelineDef`, `TimelineMarkerDef` | `show/xml.rs` lines 305 to 422 |
| XML mirrors `TimelineXml`, `TrackXml`, `ClipXml` | `show/xml.rs` lines 1460 to 1607 |
| `ShowCommand`, `UndoHistory` | `show/undo.rs` |
| RenderPlan compile + timeline target validation | `show/compiler.rs` lines 226 to 333 |
| Timeline layer evaluation | `fx/scene.rs` `evaluate_scenes_and_live_layers_with_audio_clock`, lines 1420 to 1580 |
| Live color dimmer stripping reference | `fx/scene.rs` lines 1714 to 1784 |
| `ResolvedPaletteOverride` | `fx/scene.rs` line 311 |
| Tempo integration | `fx/scene.rs` `integrate_tempo_map_beats` line 1311 |
| Automation curve eval + clamp (Speed 0..8, Dimmer 0..1) | `fx/automation.rs` |
| Offline transient + BPM analyzer | `audio/mod.rs` `analyze_streaming_chunks` line 624 |
| Live feature extractor (rms, bass, mid, high, kick, snare) | `audio/live.rs` `LiveAudioAnalyzer::process_samples_ex` line 373 |
| Live composite energy weights | `audio/energy.rs` lines 350 to 380 |
| Profile resolver (pools, palettes, role pools) | `audio/autopilot.rs` `resolve_show_autopilot_profile_with_show` line 1410 |
| Procedural Tier 3 assets | `audio/autopilot.rs` `build_procedural_autopilot_assets_for_roles` line 443 |
| `ShuffleBag`, `next_u64`, `fisher_yates_shuffle` (currently private) | `audio/autopilot.rs` lines 1901 to 2033 |
| Palette mood weighting used live | `audio/autopilot.rs` near line 3948 (`palette_bags`) |
| `FixtureRole::implicit_group_id()` (`__role_wash` etc.) | `show/patch.rs` line 46 |
| Tauri `AppState`, `execute_show_command`, `analyze_audio` | `src-tauri/src/lib.rs` |
| Decoded browser audio (`monoPcm`, `sampleRate`) | `src/lib/audioEngine.ts` `DecodedAudioAsset` |
| Timeline UI, waveform drawing | `src/components/TimelineEditor.tsx` (waveform near line 223) |

---

## Phase 1: Schema Additions (`.takt.xml` v1.3)

### 1.1 Rust domain types (`show/xml.rs`)

Add to `TrackType`:

```rust
pub enum TrackType {
    #[default]
    Untyped,
    Effect,
    Music,
    Color, // new: color underlay track, always evaluated below FX tracks
}
```

Extend `ClipDef`:

```rust
#[serde(default, skip_serializing_if = "Option::is_none")]
pub ref_scene: Option<String>,        // clip plays all block_refs of a SceneDef
#[serde(default, skip_serializing_if = "Option::is_none")]
pub palette_override: Option<String>, // ColorPaletteDef id re-skinning palette_ref elements
```

Rule: a clip uses exactly one source. Precedence when several are set: `ref_scene`, then `ref_block`, then `inline_fx`, then `audio_file`. Add a helper enum and method in `xml.rs` so the evaluator, compiler, and UI agree:

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClipSourceKind<'a> {
    Scene(&'a str),
    Block(&'a str),
    Inline,
    Audio(&'a str),
    Empty,
}

impl ClipDef {
    pub fn source_kind(&self) -> ClipSourceKind<'_> {
        if let Some(id) = self.ref_scene.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            ClipSourceKind::Scene(id)
        } else if let Some(id) = self.ref_block.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            ClipSourceKind::Block(id)
        } else if !self.inline_fx.is_empty() {
            ClipSourceKind::Inline
        } else if let Some(f) = self.audio_file.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            ClipSourceKind::Audio(f)
        } else {
            ClipSourceKind::Empty
        }
    }
}
```

Also in `crates/taktlight-engine/src/show/mod.rs`:
* Add `#[error("auto timeline error: {0}")] AutoTimeline(String)` to `ShowError` (used by Phase 7 generator validation errors).
* Update `ShowError::ReadOnlyNewerSchema`'s error string from `'1.1'` to `'1.3'`.

New types (put them in a new file `show/auto_timeline_def.rs`, re-export from `show/mod.rs`, and import into `xml.rs`):

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum SectionKind { #[default] Intro, Build, Drop, Breakdown, Outro }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutoZoneDef {
    pub id: String,                       // "z_1", "z_2", ...
    pub start_sec: f64,                   // timeline seconds, bar snapped
    pub end_sec: f64,                     // exclusive
    pub section: SectionKind,
    pub detected_tier: EnergyTier,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tier_override: Option<EnergyTier>,
    #[serde(default)]
    pub user_edited: bool,                // set by any manual edit in the zone editor
}

impl AutoZoneDef {
    pub fn effective_tier(&self) -> EnergyTier { self.tier_override.unwrap_or(self.detected_tier) }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum AutoScope { #[default] Full, LoopRegion }

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum AutoTrackMode { #[default] ReplaceGenerated, NewTracks }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AutoTimelineSettingsDef {
    pub profile_id: Option<String>,       // None = first profile / default
    pub seed: u64,                        // default 1
    pub excluded_tiers: Vec<EnergyTier>,  // default empty
    pub scope: AutoScope,
    pub track_mode: AutoTrackMode,
    pub beats_per_bar: u8,                // default 4, clamp 2..=8
    pub phrase_bars: u8,                  // default 8, allowed 4, 8, 16
    pub color_underlay: bool,             // default true
    pub role_split: bool,                 // default true
    pub generate_markers: bool,           // default true
    pub automation_curves: bool,          // default true
    pub accents_enabled: bool,            // default false
    pub accent_density: f32,              // default 0.5, clamp 0..=1
    pub snare_accents: bool,              // default false
    pub drop_hits: bool,                  // default true
}
```

Implement `Default` for `AutoTimelineSettingsDef` with the defaults in the comments, and a `sanitized()` that clamps every numeric field.

Extend `TimelineDef`:

```rust
#[serde(default, skip_serializing_if = "Vec::is_empty")]
pub auto_zones: Vec<AutoZoneDef>,
#[serde(default, skip_serializing_if = "Option::is_none")]
pub auto_settings: Option<AutoTimelineSettingsDef>,
```

### 1.2 XML representation

Target XML (attributes omitted when default or empty):

```xml
<Timeline id="tl_1" name="Song" duration_sec="210.5" grid_offset_sec="0.12">
  <TempoMap>...</TempoMap>
  <AutoTimeline seed="42" profile_id="ep_default" excluded_tiers="silence" scope="full"
                track_mode="replace_generated" beats_per_bar="4" phrase_bars="8"
                color_underlay="true" role_split="true" markers="true" curves="true"
                accents="false" accent_density="0.5" snare_accents="false" drop_hits="true">
    <Zone id="z_1" start_sec="0" end_sec="15.12" section="intro" detected_tier="low" />
    <Zone id="z_2" start_sec="15.12" end_sec="30.12" section="build" detected_tier="medium"
          tier_override="high" user_edited="true" />
  </AutoTimeline>
  <Markers>...</Markers>
  <Track id="auto_color" name="Auto Color" track_type="color">
    <Clip ref_scene="sc_red_bed" palette_override="pal_sunset" start_sec="0" duration_sec="7.5" ... />
  </Track>
</Timeline>
```

Tasks:
1. Add `AutoTimelineXml` and `ZoneXml` structs; `excluded_tiers` is a comma separated string (parse with `EnergyTier::parse_lossy`, skip empty entries).
2. Write `<AutoTimeline>` only when `auto_settings.is_some() || !auto_zones.is_empty()`. When zones exist but settings are `None`, write default settings attributes.
3. Add `@ref_scene` and `@palette_override` to `ClipXml`.
4. Map `track_type="color"` in both directions where `TrackXml.track_type` is converted.
5. Bump `CURRENT_SHOW_SCHEMA_VERSION` to `"1.3"`. Check every test asserting the version string still passes; update the hard coded expectations that compare against `"1.2"`.

### 1.3 TypeScript parity

* `src/lib/mixerLogic.ts`: `TrackType` gains `"color"`; `ClipDef` gains `ref_scene?: string | null` and `palette_override?: string | null`; add `SectionKind`, `AutoZoneDef`, `AutoScope`, `AutoTrackMode`, `AutoTimelineSettingsDef`, `DEFAULT_AUTO_TIMELINE_SETTINGS`; `TimelineDef` gains `auto_zones?: AutoZoneDef[]` and `auto_settings?: AutoTimelineSettingsDef | null`.
* `useTaktStore.ts` serializer: emit the attributes and the `<AutoTimeline>` element exactly as Rust does (same attribute names, same omission rules). For `outVersion` (near line 1617), emit `"1.3"` whenever any timeline has `auto_zones.length > 0`, `auto_settings != null`, any track with `track_type === "color"`, or any clip with `ref_scene` or `palette_override`; otherwise preserve the existing `"1.2"` / `"1.1"` logic so existing v1.1/v1.2 parity tests stay green.
* `useTaktStore.ts` parser: read them back; unknown or missing values fall back to defaults.

### 1.4 Tests

* Rust `xml.rs`: `round_trips_v1_3_auto_zones_settings_color_tracks_and_scene_clips` (serialize, parse, compare structs; assert `version="1.3"`).
* Rust `xml.rs`: `loads_v1_2_show_without_auto_timeline_fields` (fixture string without new fields loads with defaults and empty zones).
* Rust `tests/xml_parity.rs` and TS `src/store/__tests__/xmlParity.test.ts`: extend the shared fixture with one Color track, one `ref_scene` clip with `palette_override`, and two zones; assert both sides produce the same parsed structure.

---

## Phase 2: Atomic Undo (`ShowCommand::Batch`)

File: `show/undo.rs`.

```rust
Batch {
    label: String,
    commands: Vec<ShowCommand>,
},
```

* `apply`: apply each sub command in order. If sub command `i` fails, revert sub commands `i-1..=0` in reverse order, then return the error. State must be identical to the pre call state on failure.
* `revert`: revert sub commands in reverse order.
* `coalesce_key`: always `None` (never merges).
* Nested `Batch` is allowed but the generator never emits it.

Add a convenience in `src-tauri/src/lib.rs`: generation calls the existing `execute_show_command(ShowCommand::Batch { .. }, Some(toast), false)`.

Tests (`undo.rs`):
* `batch_applies_in_order_and_reverts_in_reverse`
* `batch_failure_rolls_back_partial_application` (second command is an `UpsertScene` with a `before` that does not match, or any command that returns `Err`)
* `batch_counts_as_single_undo_entry` (`undo_len()` increases by 1; one `undo()` restores the original state; `redo()` reapplies)

---

## Phase 3: Engine Primitives

### 3.1 `ref_scene` clips (`fx/scene.rs`, timeline layer)

In the clip loop (lines 1499 to 1576), add a branch before `ref_block` (matching `ClipDef::source_kind()`):

1. Look up the scene in `scene_map`. Missing scene: `continue`.
2. For each `block_ref` in `scene.block_refs`: resolve the block; target precedence is **track target, then scene target, then block target**; no target: skip this block.
3. Call `fold_fx_block_into_states` with the same `clip_alpha`, `t_local`, `b_local` and `phase_scale` logic used by `ref_block`. For `time_stretch`, add a helper `compute_scene_natural_duration_sec(scene, plan.show_bpm)`:
   * `DurationUnit::Seconds => (scene.duration_value as f64).max(0.01)`
   * `DurationUnit::Beats => (scene.duration_value as f64).max(0.25) * (60.0 / (plan.show_bpm as f64).max(1.0))`
   Use `clip.source_duration_sec.unwrap_or_else(|| compute_scene_natural_duration_sec(scene, plan.show_bpm))`.
4. Pass the scene duration tuple `Some((scene.duration_value, scene.duration_unit))` instead of `None`, matching the live scene path.

Compiler (`show/compiler.rs`, lines 226 to 254): check `clip.ref_scene` **before** `clip.ref_block`. If `ref_scene` resolves in `show.scenes`, validate every `block_ref` in `scene.block_refs`: if `track_has_target`, `scene_has_target`, and `block_has_target` are all false, return `ShowError::MissingTargetGroup(block.id.clone())`. A missing scene id is not an error (matches current `ref_block` behavior).

### 3.2 Per clip `palette_override`

In the timeline loop, when `clip.palette_override` resolves in `color_map`, build:

```rust
let clip_palette_ov = ResolvedPaletteOverride { prev: None, active: Some(pal), blend: 1.0 };
```

and pass `Some(&clip_palette_ov)` as the palette override argument of `fold_fx_block_into_states` (currently `None` at lines 1534 and 1571). This applies to `ref_block`, `ref_scene` and inline clips. Explicit inline hex colors must stay untouched (existing behavior of the override path; add a test to prove it).

### 3.3 `TrackType::Color` underlay with dimmer stripping

Goal: identical semantics to the live `__autopilot_color__` bank, while ensuring color-only FX clips and partial-rig FX overlaps never leave untouched fixtures dark.

1. Before the track loop, compute `has_active_fx_clip`: true when any track whose type is not `Color` and not `Music` has a clip with `clip_alpha_at(clip, t_tl) > 0` that has a visual source (`ref_scene`, `ref_block` or non empty `inline_fx`).
2. Evaluate tracks in two passes: pass A evaluates all `Color` tracks (document order among themselves), pass B evaluates all other tracks (document order). This guarantees the underlay is always at the bottom even if the user reorders tracks.
3. **Per-fixture/per-cell dimmer stripping with fallback restoration:**
   * Before pass A (when `has_active_fx_clip` is true), snapshot pre-pass-A dimmers (`pre_fx_dimmers`, `pre_cell_dimmers`, copying the tuple pattern from lines 1717 to 1732).
   * Run pass A normally so Color tracks write both color and dimmer.
   * After pass A (when `has_active_fx_clip` is true): capture `color_fx_dimmers` and `color_cell_dimmers` (the dimmers produced by pass A), then restore `pre_fx_dimmers` and `pre_cell_dimmers` so pass B starts with un-clamped dimmers.
   * Run pass B (all non-Color tracks).
   * After pass B (when `has_active_fx_clip` is true): for every fixture where `!fs.master_dimmer_touched && !fs.any_cell_dimmer_touched` and pass A touched its dimmer, restore pass A's dimmer; for every cell where `!cs.dimmer_touched` and pass A touched its dimmer, restore pass A's cell dimmer (and set `fixture_states[fx_idx].any_cell_dimmer_touched = true`).
4. Result:
   * Dimmer FX chase + Color underlay -> Pass B touches dimmer -> Color dimmer stays stripped (no HTP clamping).
   * Color-only FX clip (e.g., 2D Plasma Wave) + Color underlay -> Pass B does not touch dimmer -> Pass A dimmer is restored (stage stays lit).
   * Partial-rig FX (e.g., FX on PixelBar only, Color on Wash + PixelBar) -> Pass B touches PixelBar dimmer only -> Wash keeps Color dimmer, PixelBar chase is unclamped.
   * No FX clip active (`has_active_fx_clip == false`) -> Pass A dimmer is never stripped.

Keep `clip_phase_luts` indexing by the original `(tl_idx, tr_idx, clip_idx)`; do not reorder the timeline vector itself.

### 3.4 TS simulation parity (`src/lib/mixerLogic.ts`)

Mirror 3.1 to 3.3 in `evaluateSimulationLayersToDmx` (timeline stage near line 2358). Exactness to the last DMX value is not required, but the same precedence, the two pass order and the dimmer stripping must be implemented so the browser preview behaves the same.

### 3.5 Timeline UI for primitives (minimal, needed before generation)

* `TimelineEditor.tsx`:
  * Render `ref_scene` clips with the scene name and the scene's bank color (reuse `ownerSceneByBlockId` style lookup by scene id). Render Color tracks with a small color swatch icon in the track header and a `Color` badge.
  * Update all drag-and-drop and clip placement track-type guards (around lines 954 to 1777) so `"color"` tracks accept effect/scene clips (same as `"effect"`) and reject `"music"` clips.
* Track type selector (wherever `track_type` is edited today): add `Color`.
* `TimelineRightInspector.tsx`: for a selected clip show a `Source` select (`Scene`, `Block`), a scene picker when `ref_scene` is used, and a `Palette Override` select (`None` plus all palettes). Switching `Source` from `Block` to `Scene` must clear `ref_block: null` (and switching to `Block` must clear `ref_scene: null`) so a clip never carries stale dual refs. Use `NumericSlider` and `HelpTooltip` conventions; keep copy short.

### 3.6 Tests

Rust (`engine/evaluator.rs` tests module, follow `evaluates_multi_track_timeline_with_clip_fades_and_scene_busking_overlay` as a template):
* `timeline_ref_scene_clip_folds_all_scene_blocks_with_track_scene_block_target_precedence`
* `timeline_clip_palette_override_reskins_palette_ref_but_not_inline_hex`
* `timeline_color_track_dimmer_is_stripped_only_while_fx_clip_active`
* `timeline_color_track_dimmer_preserved_for_color_only_fx_and_untouched_fixtures`
* `timeline_color_track_is_evaluated_below_fx_even_when_listed_last`
* Compiler: `compile_rejects_ref_scene_clip_without_any_target_group`

TS (`src/lib/__tests__/mixerLogic.test.ts` or a new `autoTimelinePrimitives.test.ts`): the same four behaviors through `evaluateSimulationLayersToDmx`.

Component: inspector shows the scene picker and palette override select, and edits call `upsertTimeline`.

---

## Phase 4: Beat Grid Helpers

New file `crates/taktlight-engine/src/show/beat_grid.rs`.

```rust
/// Inverse of integrate_tempo_map_beats: timeline second at which `beats` beats have elapsed since `grid_offset_sec`.
pub fn time_at_beat(tempo_map: &[TempoPointDef], show_bpm: f32, grid_offset_sec: f64, beats: f64) -> f64;

/// Beat count elapsed at timeline second t (negative before grid_offset_sec).
pub fn beat_at_time(tempo_map: &[TempoPointDef], show_bpm: f32, grid_offset_sec: f64, t_sec: f64) -> f64;

pub struct BarGrid { pub bar_starts_sec: Vec<f64>, pub beats_per_bar: u8 }

/// All bar start times covering [0, duration_sec], first bar starts at grid_offset_sec
/// (bars before the offset are extrapolated backwards with the first tempo point).
pub fn build_bar_grid(tl: &TimelineDef, show_bpm: f32, beats_per_bar: u8) -> BarGrid;

pub fn snap_to_nearest_bar(grid: &BarGrid, t_sec: f64) -> f64;
```

Implementation notes:
* Walk the sorted tempo map segment by segment (same sorting and clamping 20..300 BPM as `integrate_tempo_map_beats`); inside a segment the relation is linear.
* Empty tempo map uses `show_bpm`.
* Tests: round trip `beat_at_time(time_at_beat(b)) == b` within 1e-9 for constant and three point tempo maps; bar grid spacing equals `beats_per_bar * 60 / bpm`; snapping picks the closer bar.

---

## Phase 5: Offline Whole Track Energy Analysis

### 5.1 Engine module `crates/taktlight-engine/src/audio/track_energy.rs`

```rust
pub const ENERGY_FRAME_HOP_SEC: f64 = 0.1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TrackEnergyAnalysis {
    pub cache_key: String,            // sha256 of the PCM bytes + sample rate
    pub sample_rate: u32,
    pub duration_sec: f64,            // audio file seconds (not timeline seconds)
    pub frame_hop_sec: f64,           // ENERGY_FRAME_HOP_SEC
    pub energy: Vec<f32>,             // globally normalized and smoothed, 0..1, one per frame
    pub rms_dbfs: Vec<f32>,           // per frame, for the absolute silence gate
    pub estimated_bpm: f32,
    pub grid_offset_sec: f64,         // first downbeat estimate (audio seconds)
    pub downbeat_confidence: f32,     // 0..1
    pub phrase_offset_bars: u8,       // 0..phrase_bars-1, see 5.3
    pub transients: Vec<TransientMarker>,
    pub waveform_peaks: Vec<WaveformPeak>,
}

pub fn analyze_track_energy(mono_pcm: &[f32], sample_rate: u32, transient_sensitivity: f32) -> TrackEnergyAnalysis;
```

Algorithm:
1. **Transients, BPM, peaks:** call `analyze_streaming_chunks(sample_rate, 1, cache_key, sensitivity, mono_pcm.chunks(STREAM_CHUNK_FRAMES).map(|c| c.to_vec()))`. Copy `estimated_bpm`, `transients`, `waveform_peaks`.
2. **Band features:** create `LiveAudioAnalyzer::new(sample_rate)` (`sample_rate: u32`). Feed `mono_pcm` in blocks of 1024 samples through `process_samples_ex(block, 1.0, false, sensitivity, 0.35, t_block_end_sec)` where `t_block_end_sec = (block_end_sample_idx as f64) / (sample_rate as f64)`. Collect `rms_level`, `bass_energy`, `mid_energy`, `high_energy` per block. Shift every block timestamp back by `analyzer.dsp_group_delay_sec()` before binning.
3. **Frame binning:** average features into 0.1 s frames (`num_frames = (duration_sec / ENERGY_FRAME_HOP_SEC).ceil().max(1.0) as usize`). Count kick and snare transients from step 1 per frame. `onset_density` per frame = onsets in a centered 2.5 s window divided by 2.5, divided by 5.0 (same constant as `MAX_ONSETS_PER_SEC`), clamped 0..1.
4. **Composite score** per frame with the base weights from `energy.rs`: `0.34*rms + 0.22*bass + 0.12*mid + 0.14*high + 0.18*onset_density`. Extract these weights into a `pub(crate) const BASE_COMPOSITE_WEIGHTS` in `energy.rs` and use the constant in both places so they cannot drift.
5. **Global normalization (full lookahead):** compute the 5th and 95th percentile of the composite over frames whose `rms_dbfs > -55`. If no frames exceed `-55 dBFS`, set all normalized values to `0.0`. Otherwise `normalized = ((x - p5) / max(p95 - p5, 0.05)).clamp(0.0, 1.0)`.
6. **Zero phase smoothing:** forward then backward one pole EMA with `tau = 0.75 s` (`alpha = (1.0 - (-ENERGY_FRAME_HOP_SEC / 0.75).exp()) as f32`). Forward pass: `fwd[0] = norm[0]`, `fwd[i] = fwd[i-1] + alpha * (norm[i] - fwd[i-1])`. Backward pass: `out[n-1] = fwd[n-1]`, `out[i] = out[i+1] + alpha * (fwd[i] - out[i+1])`. Clamp result to `0.0..=1.0`.
7. **`rms_dbfs`:** `20.0 * rms.max(1e-6).log10()` per frame.
8. **Downbeat:** start from the first kick time. For each candidate shift `k in 0..beats_per_bar` (use 4), score = sum of kick strengths within 70 ms of beats where `(beat_index - k) % 4 == 0`, plus 0.5 times the positive energy rise at those beats. Best `k` sets `grid_offset_sec = first_kick + k * 60 / bpm`, wrapped to be the earliest downbeat at or after 0. `downbeat_confidence = (best - second_best) / max(best, 1e-6)`.
9. **Phrase offset:** compute mean normalized energy per bar. For each candidate `p in 0..8`, score = sum of `abs(bar_energy[i] - bar_energy[i-1])` over bars `i` where `(i - p) % 8 == 0`. Best `p` is `phrase_offset_bars`.

Performance: a 5 minute 48 kHz track must finish in under 3 s in release. Do not allocate per block inside the loop.

### 5.2 Synthetic test signal

Add `pub fn generate_synthetic_sectioned_track_chunks(sample_rate, bpm, sections: &[(f64 /*sec*/, f32 /*level 0..1*/, bool /*drums*/)]) -> Vec<Vec<f32>>` in `audio/mod.rs` (next to `generate_synthetic_drum_track_chunks`). Quiet sections use a low amplitude pad (sine at 220 Hz) without drums; loud sections add the kick and snare pattern and noise hats.

### 5.3 Tests (`track_energy.rs`)

* `sectioned_track_energy_rises_and_falls_with_sections` (intro 0.2, drop 1.0, breakdown 0.3: mean energy in the drop is at least 0.4 above the others).
* `normalization_ignores_digital_silence_lead_in` (2 s of zeros at the start does not change p5).
* `downbeat_estimate_matches_synthetic_grid_offset` (within 30 ms) and `bpm_matches_within_1_bpm`.
* `smoothing_is_zero_phase` (step input: the 50 percent crossing is within one frame of the true step).
* `analysis_is_deterministic` (two runs produce identical structs).

### 5.4 `AudioAnalysisCache` extension (`audio/mod.rs`) and Tauri command (`src-tauri/src/lib.rs`)

* Extend the existing `AudioAnalysisCache` in `crates/taktlight-engine/src/audio/mod.rs` (lines 137 to 171, already held by `AppState.audio_cache`) with:
  * `track_energy_entries: HashMap<String, TrackEnergyAnalysis>`
  * `track_energy_order: VecDeque<String>` (cap 8 entries, FIFO eviction of oldest insertion)
  * `pub track_energy_cache_hits: u64`
  * Methods `get_track_energy(&mut self, cache_key: &str) -> Option<TrackEnergyAnalysis>` and `insert_track_energy(&mut self, analysis: TrackEnergyAnalysis)` (using `analysis.cache_key`).
  * Add a unit test in `audio/mod.rs` verifying hit increment and 9th-entry FIFO eviction.
* Tauri command in `src-tauri/src/lib.rs` using the raw IPC body (`tauri::ipc::Request` / `tauri::ipc::InvokeBody::Raw`):

```rust
#[tauri::command]
async fn analyze_track_energy_command(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<TrackEnergyAnalysis, String>
```

  * Body: `InvokeBody::Raw(bytes)` containing little endian `f32` mono samples. Reject non-`Raw` bodies, empty bodies, or `bytes.len() % 4 != 0` with an `Err` string.
  * Headers: `x-sample-rate` (required `u32`, must be `>= 8000`), `x-transient-sensitivity` (optional `f32`, default `0.65`).
  * Compute the cache key as `format!("{}:{}:{}", compute_sha256_hex(bytes), sample_rate, (sensitivity.clamp(0.0, 1.0) * 1000.0).round() as u32)`. Check `state.audio_cache.lock().get_track_energy(&cache_key)`; on hit return clone immediately.
  * Miss: decode `bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect::<Vec<f32>>()`, run `analyze_track_energy` inside `tauri::async_runtime::spawn_blocking`, set `result.cache_key = cache_key`, insert into `state.audio_cache.lock()`, return.
* Register the command in `run()` next to `analyze_audio_command`.
* Tauri test: call the inner function (factor it as `AppState::analyze_track_energy(&self, pcm: Vec<f32>, sr: u32, sens: f32)`) twice with the synthetic track and assert `audio_cache.lock().track_energy_cache_hits == 1`.

---

## Phase 6: Zone Detection

New file `crates/taktlight-engine/src/audio/auto_zones.rs`.

```rust
pub struct ZoneDetectInput<'a> {
    pub analysis: &'a TrackEnergyAnalysis,
    pub timeline: &'a TimelineDef,       // uses tempo_map, grid_offset_sec, duration_sec
    pub show_bpm: f32,
    pub audio_clip_start_sec: f64,        // timeline second where the music clip starts
    pub profile: &'a EnergyProfileDef,    // thresholds
    pub beats_per_bar: u8,
    pub phrase_bars: u8,
}

pub fn detect_auto_zones(input: &ZoneDetectInput) -> Vec<AutoZoneDef>;
pub fn classify_energy_tier(normalized: f32, rms_dbfs: f32, profile: &EnergyProfileDef) -> EnergyTier;
```

Coordinate rule: `timeline_sec = audio_sec + audio_clip_start_sec`. Zones never extend past the music clip end or `timeline.duration_sec`.

Algorithm:
1. Build the bar grid with `build_bar_grid` (Phase 4) from the timeline's current tempo map and grid offset. This is why zone detection must run after the beat grid check. Define the active audio range `[range_start, range_end]` where `range_start = audio_clip_start_sec.max(0.0)` and `range_end = (audio_clip_start_sec + analysis.duration_sec).min(timeline.duration_sec)`. Skip bars completely outside `[range_start, range_end]`, and clamp the first/last bar interval to `[range_start, range_end]`.
2. Per bar, average `energy` and take the max of `rms_dbfs` over the frames inside the bar (converting timeline seconds back to audio seconds via `audio_sec = tl_sec - audio_clip_start_sec`). If a partial bar has zero frames, inherit `0.0` energy and `-120.0` dBFS.
3. Group bars into phrases of `phrase_bars`, aligned so phrase boundaries fall on bars where `(bar_index - (phrase_offset_bars as usize % phrase_bars as usize)) % phrase_bars as usize == 0`. The first partial phrase becomes its own phrase.
4. Per phrase: mean energy, then `classify_energy_tier`:
   * `Silence` if max `rms_dbfs < -50` or `energy < profile.silence_threshold`
   * `Low` if `energy < profile.low_to_med_threshold`
   * `Medium` if `energy < profile.med_to_high_threshold`
   * otherwise `High`
5. Merge adjacent phrases with equal tier into zones.
6. Minimum length: while `zones.len() > 1` and any zone is shorter than 4 bars, merge the shortest such zone into the neighbor whose mean energy is closer (ties go to the following zone). Repeat until stable.
7. Labels, applied in this order:
   * effective tier `High` gives `Drop`
   * a non High zone directly before a `Drop` gives `Build`; if that zone is longer than 16 bars, split it so only the last 8 bars are `Build` and the earlier part keeps the label decided by the remaining rules
   * non High zones before the first `Drop` (and not `Build`) give `Intro`
   * non High zones after the last `Drop` that reach the end give `Outro`
   * remaining non High zones give `Breakdown`
   * a track without any High zone: first zone `Intro`, last zone `Outro` (if more than one zone), the highest energy zone `Drop`, others `Breakdown`
8. Ids `z_1..z_n` in time order; `user_edited = false`; `tier_override = None`.

Pure helper functions for the zone editor (same file, also used by tests and later by the generator):
* `split_zone(zones, zone_id, at_sec, grid) -> Vec<AutoZoneDef>` (snaps `at_sec` to a bar, new id `z_{max+1}`, both halves `user_edited = true`)
* `merge_with_next(zones, zone_id)`
* `delete_zone(zones, zone_id)` (previous zone absorbs the range; first zone is absorbed by the next)
* `move_boundary(zones, left_zone_id, new_sec, grid)` (snapped, enforces at least 1 bar per zone)

Tauri command (pure, no mutation; the store persists the result through `upsertTimeline` so it is undoable):

```rust
#[tauri::command]
fn detect_auto_zones_command(state, timeline_id: String, cache_key: String,
    audio_clip_start_sec: f64, profile_id: Option<String>,
    beats_per_bar: u8, phrase_bars: u8) -> Result<Vec<AutoZoneDef>, String>
```

**Important multi-profile note:** `AppState.energy_profiles_cache` only caches a 1-element `Vec` resolved from `show.energy_profiles[0]` (see `build_cached_energy_profiles` at `src-tauri/src/lib.rs:195`). Add a helper `resolve_energy_profile_for_id(show, cell_count, cached_profiles, profile_id: Option<&str>) -> EnergyProfileDef` in `src-tauri/src/lib.rs`:
* If `profile_id` is `Some(id)` and matches a profile `p` in `show.energy_profiles` whose id differs from `cached_profiles[0].id`, call `resolve_show_autopilot_profile_with_show(&[p.clone()], &show.scenes, &show.fx_library, &show.color_palettes, &show.bank_energy_tiers, &show.autopilot_color_banks, &show.patch, &show.groups, cell_count)`.
* Otherwise return `cached_profiles[0].clone()`.
Use this helper in both `detect_auto_zones_command` and `generate_auto_timeline_command`.

Tests:
* `detects_intro_build_drop_breakdown_drop_outro_on_sectioned_track`
* `zone_boundaries_land_on_bar_starts` (every boundary within 1 ms of a bar start)
* `short_zones_are_merged`
* `track_without_high_energy_still_gets_a_drop_label`
* editor helpers: split, merge, delete, move boundary keep zones contiguous, ordered and non overlapping.

---

## Phase 7: Auto Timeline Generator

New file `crates/taktlight-engine/src/show/auto_timeline.rs`.

### 7.1 Interface

```rust
pub struct AutoTimelineInput<'a> {
    pub show: &'a ShowState,
    pub timeline_id: &'a str,
    pub analysis: &'a TrackEnergyAnalysis,
    pub audio_clip_start_sec: f64,
    pub profile: &'a EnergyProfileDef,   // fully resolved (resolve_show_autopilot_profile_with_show)
    pub compiled_fixtures: &'a [CompiledFixture], // for Tier 3 materialization
    pub cell_count: usize,
}

pub struct AutoTimelineOutput {
    pub commands: Vec<ShowCommand>,  // wrapped by the caller in ShowCommand::Batch
    pub report: AutoTimelineReport,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AutoTimelineReport {
    pub zones_used: usize,
    pub clips_created: usize,
    pub tracks_created: Vec<String>,
    pub tracks_updated: Vec<String>,
    pub materialized_scene_ids: Vec<String>,
    pub warnings: Vec<String>,
}

pub fn generate_auto_timeline(input: &AutoTimelineInput) -> Result<AutoTimelineOutput, ShowError>;
```

Settings come from `timeline.auto_settings.unwrap_or_default().sanitized()`. Zones come from `timeline.auto_zones`; if empty, return `Err(ShowError::AutoTimeline("Detect zones first".into()))`. All generator validation errors (missing timeline, empty zones, invalid loop region, all four tiers excluded) use `ShowError::AutoTimeline(...)`.

Command emission order: materialized palettes (`UpsertColorPalette`), blocks (`UpsertFxBlock`), scenes (`UpsertScene`), then one `UpsertTimeline { before: Some(old), after: new, coalesce_key: None }`.

### 7.2 Make autopilot helpers reusable

In `audio/autopilot.rs` change visibility to `pub(crate)` for: `ShuffleBag` and its methods `new`, `next_item`, `next_weighted_item`; `next_u64`; `fisher_yates_shuffle`; `classify_scene_intensity_and_kind`; `EnergyAutoPilotController::role_rotation_scale` (move it to a free `pub(crate) fn role_rotation_scale(role)`). Extract the palette mood weighting closure used near line 3948 into `pub(crate) fn palette_mood_weight(tier: EnergyTier, score: &PaletteMoodScore) -> f32` and call it from both places. No behavior change; all existing autopilot tests must still pass.

### 7.3 Scope

* `Full`: `[0, timeline.duration_sec)`.
* `LoopRegion`: `[loop_in_sec, loop_out_sec)`; error if the loop is not set or shorter than one bar.
* Zones are clipped to the scope; zones fully outside are ignored.

### 7.4 Tier exclusion remap

`effective = zone.effective_tier()`; if excluded, pick the nearest non excluded tier by distance in the order `Silence < Low < Medium < High`; ties pick the higher tier. All four excluded: `Err`.

### 7.5 Track layout and ids

Base ids (used in `ReplaceGenerated` mode):

| Track | id | type | target_group |
| :--- | :--- | :--- | :--- |
| Generic Color underlay | `auto_color` | `Color` | None |
| Role Color underlay | `auto_color_wash`, `auto_color_pixelbar`, `auto_color_blinder`, `auto_color_strobe` | `Color` | `role.implicit_group_id()` |
| Generic FX | `auto_fx` | `Effect` | None (scenes carry targets) |
| Role FX | `auto_fx_wash`, `auto_fx_pixelbar`, `auto_fx_blinder`, `auto_fx_strobe` | `Effect` | `role.implicit_group_id()` |
| Accents | `auto_accents` | `Effect` | `__role_blinder`, else `__role_strobe`, else `all` |

* **Important (`role_color_scene_ids`):** `resolve_show_autopilot_profile_with_show` partitions role-specific Color bank scenes out of `profile.color_scene_ids` into `profile.role_color_scene_ids: BTreeMap<FixtureRole, Vec<String>>` (see `audio/autopilot.rs:1443`).
  * When `settings.color_underlay` is true and `settings.role_split` is true: emit `auto_color` if `!profile.color_scene_ids.is_empty()`, AND emit `auto_color_{role}` for each `(role, pool)` in `profile.role_color_scene_ids` where `!pool.is_empty()`.
  * When `settings.color_underlay` is true and `settings.role_split` is false: merge `profile.color_scene_ids` and all `profile.role_color_scene_ids` values (deduped in order) into the single `auto_color` track.
* Role FX tracks exist only when `settings.role_split` is true and `profile.role_pools` has a non empty pool for that role in at least one used tier. When `role_split` is false, role pools are ignored and only the generic pool is used.
* Generic FX track exists when `profile.rule_for(tier).scene_ids` is non empty for at least one used tier.
* `NewTracks` mode: suffix every id with `_t{N}` and every name with ` (Take {N})`, where `N` is the smallest integer at or above 2 for which no id collides.
* Placement: insert generated tracks directly after the last `Music` track, in this order: generic Color, role Color (Wash, PixelBar, Blinder, Strobe), generic FX, role FX (Wash, PixelBar, Blinder, Strobe), Accents. If the timeline ends with an empty `Untyped` track (trailing empty track from the UI), keep it last.
* `ReplaceGenerated` mode: reuse existing base id tracks (matching any of the base ids above); remove their clips fully inside `[scope_start, scope_end)`. For clips straddling a scope edge:
  * **Left straddle** (`start < scope_start && end > scope_start && end <= scope_end`): keep `[start, scope_start]`, trim `duration_sec = scope_start - start`, drop automation keyframes with `time_sec > duration_sec`.
  * **Right straddle** (`start >= scope_start && start < scope_end && end > scope_end`): keep `[scope_end, end]`, let `shift = scope_end - start`, set `start_sec = scope_end`, `duration_sec = end - scope_end`, shift all automation keyframes by `-shift` and drop those with `time_sec < 0.0`.
  * **Full enclosure** (`start < scope_start && end > scope_end`): split into TWO clips (the left outside part `[start, scope_start]` and the right outside part `[scope_end, end]`, applying both trim rules above).
  Tracks without base ids are never modified in any mode.

### 7.6 Clip segmentation

For each zone in scope with remapped tier `T`:
1. `rule = profile.rule_for(T)`.
2. **FX segments per track:** `rotate_beats = rule.effect_rotate_beats` (if `<= 0`, the whole zone is one segment), multiplied by `role_rotation_scale(role)` for role tracks. Round the segment length to whole bars, minimum 1 bar. Segment starts are bar aligned from the zone start; the last segment ends at the zone end.
3. **Scene pick:** one `ShuffleBag` per `(track, tier)`. RNG streams: `rng = settings.seed ^ fnv1a(track_id)` (write a small FNV 1a 64 helper; must not be zero, fall back to the default constant used by `next_u64`). In `Silence` and `Low` zones remove `profile.strobe_or_step_scene_ids` from the pool. Empty pool: leave a gap.
4. **Color segments:** only when `settings.color_underlay`. For `auto_color` use `profile.color_scene_ids` (or merged pool when `role_split == false`); for `auto_color_{role}` use `profile.role_color_scene_ids[role]`. Length from `rule.color_rotate_beats` (same rounding). No color clips in `Silence` zones.
5. **Palette override for FX clips:**
   * `rule.keep_baked_scene_colors` true: no override.
   * For a role FX track, first check the matching `auto_color_{role}` track (if present), then `auto_color`; for generic FX, check `auto_color`. If a Color segment covers the FX clip start and its scene appears in `profile.color_scene_palettes`: use that palette (mirrors live behavior where 2D color shaders follow the active Color scene).
   * otherwise pick from `rule.palette_ids` (fallback: all show palettes) with `ShuffleBag::next_weighted_item` and `palette_mood_weight(T, score)`; rotate the palette every `max(1, round(color_rotate_beats / effect_rotate_beats))` FX clips on that track.
6. **Clip fields:** `ref_scene = Some(scene_id)`, `start_sec`, `duration_sec`, `palette_override`, `fade_in_sec` and `fade_out_sec` as in 7.7.

### 7.7 Fades

* Zone boundary: incoming clip `fade_in_sec = rule(T_in).transition_fade_sec.unwrap_or(0.8)`; outgoing clip `fade_out_sec = rule(T_in).transition_fade_sec` as well (use the incoming tier so drops cut hard).
* Inside a zone between rotation segments: half the zone boundary fade, capped at 0.5 s.
* Clamp every fade to at most 25 percent of the clip duration.

### 7.8 Automation curves (only when `settings.automation_curves`)

Define each curve once over the whole zone as a function `f(t)` and write it into each clip by sampling keyframes at clip local `0`, `duration / 2`, and `duration` with `KeyframeInterpolation::Linear` (absolute zone time maps to clip local time). Skip a curve when all keyframe values are within 0.01 of 1.0.

| Section | Speed curve | Dimmer curve |
| :--- | :--- | :--- |
| Build | ease in from 1.0 to 2.0 across the zone | ease in from 0.6 to 1.0 across the zone |
| Drop | constant `rule.speed_multiplier.unwrap_or(1.0)` | none |
| Breakdown | ease out from 1.0 to 0.5 over the first phrase, then hold 0.5 | none |
| Outro | none | ease out from 1.0 to 0.0 over the last `min(8 bars, zone length)` |
| Intro | none | none |

Then apply:
* `rule.speed_multiplier` (when `Some`) multiplies every Speed value (except the Drop row, which already uses it).
* `rule.dimmer_ceiling` (when `Some(c)`) caps every Dimmer value at `c`; if the clip has no Dimmer curve, add a constant Dimmer curve at `c`.
* Clamp through `clamp_target_value`.
* Ease functions: reuse `eval_unit_cubic_bezier` with `preset_bezier_handles(EaseIn | EaseOut)` from `fx/automation.rs`.

Curves go on FX and role FX clips only, never on Color or Accent clips.

### 7.9 Transient accents and drop hits

Only when `settings.accents_enabled` (accents) or `settings.drop_hits` (drop hits).

Accents:
1. Candidate kicks from `analysis.transients` with `band == Kick`, converted to timeline seconds, inside scope, inside zones with remapped tier `Medium` or `High`.
2. Strength threshold: keep kicks with strength at or above the `(1 - accent_density)` quantile of the candidates.
3. Snap to the nearest beat (Phase 4 helpers) when within 60 ms.
4. Minimum spacing: one beat when `accent_density <= 0.5`, otherwise half a beat, and never below 0.1 s (software strobe safety cap at 44 Hz).
5. Clip: `duration_sec = min(0.25, quarter beat)`, `fade_in_sec = 0`, `fade_out_sec = 0.7 * duration`, `inline_fx = [StaticTrait { trait: "dimmer", op: "htp", value_start: 1.0, value_end: 1.0, .. }]`.
6. `snare_accents`: same procedure for `Snare` transients in `High` zones only, placed on the Strobe role track if it exists, otherwise skipped (add a report warning).

Drop hits: for every `Build` to `Drop` boundary inside scope, add a clip at the Drop start of one beat length with `fade_out_sec` equal to one beat. Source: first scene of the Strobe role High pool if the Strobe track exists, otherwise an inline dimmer flash on the Accents track. Remove overlapping accent clips at that spot.

Tracks must stay non overlapping: when two generated clips overlap on one track, keep the earlier one and shorten it to end at the next start.

### 7.10 Tier 3 starter materialization

Trigger: any picked scene id (FX, role, color, drop hit) is not present in `show.scenes`.
1. Build the procedural assets with `build_procedural_autopilot_assets_for_roles(compiled_fixtures, cell_count, existing_palette_ids)`.
2. For every picked missing scene id: copy the scene, its blocks, and any `__auto_pal_*` palettes those blocks reference.
3. Rename ids by replacing the `__auto_` prefix with `at_` (scene `__auto_wash_high_pulse` becomes `at_wash_high_pulse`, its block `at_wash_high_pulse_blk`, palette `__auto_pal_warm` becomes `at_pal_warm`). Rewrite `block_refs` and every `palette_ref` across all four `FxElementDef` variants that carry `palette_ref` (`StaticTrait`, `Curve1D`, `Shader2D`, `PixelChase`). Set scene `bank = Some("Auto Timeline")`. Keep `target_group` (implicit `__role_*` groups resolve in the compiler).
4. If an `at_*` id already exists in the show (previous generation), reuse it and emit no upsert for it.
5. Rewrite the generated clips to the new ids. Record ids in `report.materialized_scene_ids`.
6. Report warning (shown once in the UI): materialized scenes now count as authored scenes, so Live Auto-Pilot will classify them as Tier 2 scenes.

### 7.11 Markers

When `settings.generate_markers`: remove markers whose id starts with `auto_mk_` and whose time is inside scope; add one `TimelineMarkerDef` per zone start inside scope with `id = "auto_mk_" + zone.id`, `label` = section name (`Intro`, `Build`, `Drop`, `Breakdown`, `Outro`), color from the AGE tokens: Intro `#2255AA`, Build `#8833AA`, Drop `#FF5500`, Breakdown `#1E6B35`, Outro `#4A5A6A`. Manual markers are never touched.

### 7.12 Tests (`auto_timeline.rs`)

Use a fixture show with patched fixtures (with and without roles), a few authored scenes tagged through `bank_energy_tiers` and `autopilot_color_banks`, two palettes, and a synthetic `TrackEnergyAnalysis` built directly in the test (no audio decoding needed).

* `same_seed_produces_identical_output` and `different_seed_changes_scene_order`
* `generates_color_underlay_and_fx_tracks_with_ref_scene_clips`
* `role_split_creates_per_role_tracks_targeting_implicit_role_groups`
* `excluded_silence_maps_quiet_zone_to_low`
* `loop_region_scope_only_touches_clips_inside_loop` (clips outside the loop on `auto_*` tracks are unchanged, straddling clips are trimmed)
* `replace_generated_never_touches_manual_tracks`
* `new_tracks_mode_appends_take_suffix_and_keeps_previous_generation`
* `build_zone_gets_rising_speed_and_dimmer_curves`, `outro_gets_dimmer_fade_out`, `dimmer_ceiling_caps_curves`
* `accent_clips_respect_density_and_min_spacing` (no two accents closer than 0.1 s)
* `drop_hit_is_placed_on_build_to_drop_boundary`
* `tier3_materializes_only_used_procedural_scenes_with_at_prefix_and_rewritten_refs`
* `generated_tracks_never_overlap`
* `generated_show_compiles` (run `compile_render_plan` on the result; must be `Ok`)
* `generation_is_single_undo_step` (apply via `UndoHistory::execute(Batch)`, then one `undo` restores the original `ShowState` exactly)

---

## Phase 8: Tauri Wiring

`src-tauri/src/lib.rs`:

```rust
#[derive(Serialize)]
pub struct AutoTimelineResultDto {
    pub snapshot: ShowSnapshotDto,
    pub report: AutoTimelineReport,
}

#[tauri::command]
fn generate_auto_timeline_command(
    state: State<'_, AppState>,
    timeline_id: String,
    cache_key: String,
    audio_clip_start_sec: f64,
) -> Result<AutoTimelineResultDto, String>
```

Steps:
1. Read the show, the cached `TrackEnergyAnalysis` from `state.audio_cache.lock().get_track_energy(&cache_key)` (missing: error "Analyze the track first"), and the current `RenderPlan` (for `fixtures` and `cell_count`).
2. Resolve the profile via `resolve_energy_profile_for_id` (Phase 6) using `timeline.auto_settings.as_ref().and_then(|s| s.profile_id.as_deref())`.
3. Drop the show read lock, then call `generate_auto_timeline`.
4. `execute_show_command(ShowCommand::Batch { label: "Auto Timeline".into(), commands }, Some(toast), false)` with a toast like `Auto Timeline: 42 clips on 4 tracks`.

Also add `detect_auto_zones_command` (Phase 6) and `analyze_track_energy_command` (Phase 5). Update `src/store/__tests__/tauriIpcContract.test.ts` with all three command names and argument shapes.

Tauri tests:
* `generate_auto_timeline_command_is_one_undo_step_and_recompiles_plan`
* `generate_without_analysis_returns_error_and_does_not_touch_history`

---

## Phase 9: Frontend Store (`src/store/useTaktStore.ts`)

New state:

```ts
trackEnergyByTimeline: Record<string, TrackEnergyAnalysis>; // keyed by timeline id
autoTimelineBusy: boolean;
autoTimelineReport: AutoTimelineReport | null;
```

Add `TrackEnergyAnalysis` and `AutoTimelineReport` TS types to `src/lib/mixerLogic.ts` (field names identical to Rust serde output).

New actions (each with a browser fallback when `isTauriEnvironment()` is false):

| Action | Tauri path | Browser fallback |
| :--- | :--- | :--- |
| `analyzeTrackEnergy(timelineId, audioKey)` | get `getDecodedAudioAsset(audioKey)`, `invoke("analyze_track_energy_command", new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), { headers: { "x-sample-rate": String(sr), "x-transient-sensitivity": String(sens) } })` | build a simulated `TrackEnergyAnalysis` from the existing `audioAnalysisByTimeline[timelineId]` (peak envelope binned to 0.1 s, min max normalized; transients copied); no new DSP in TS |
| `detectAutoZones(timelineId)` | `detect_auto_zones_command`, then `upsertTimeline({ ...tl, auto_zones })` | port of the Phase 6 tier classification and labeling rules over the simulated energy (keep it in `src/lib/autoTimelineLogic.ts`) |
| `updateAutoZones(timelineId, zones, coalesceKey?)` | `upsertTimeline` | same |
| `updateAutoTimelineSettings(timelineId, patch)` | `upsertTimeline` with merged `auto_settings` | same |
| `applyBeatGridCorrection(timelineId, { bpm, gridOffsetSec })` | `upsertTimeline` writing `grid_offset_sec: Math.max(0, gridOffsetSec)` and `tempo_map` (empty or single-point map: replace with `[{ at_sec: 0, bpm }]`; multi-point map: scale every point's `bpm` by `bpm / tempo_map[0].bpm`, clamped to `20..300`) | same |
| `generateAutoTimeline(timelineId)` | `generate_auto_timeline_command`, `applyShowSnapshot(dto.snapshot)`, store `report` | simplified generator in `autoTimelineLogic.ts`: one `ref_scene` clip per zone from `resolveTierSceneIds`, no accents, no materialization, one `_simUndo` entry |

`audioKey` and `audio_clip_start_sec`: use the selected music clip if one is selected, otherwise the first clip with `audio_file` on a `Music` track. Multiple music clips: only the chosen clip is analyzed (document this limitation in the panel tooltip).

Tests (`src/store/__tests__/useTaktStore.test.ts` or a new `autoTimeline.test.ts`):
* fallback analysis produces a frame count equal to `ceil(duration / 0.1)`
* `detectAutoZones` writes zones and is undoable
* `generateAutoTimeline` fallback adds clips and one undo entry
* `applyBeatGridCorrection` scales multi point tempo maps

---

## Phase 10: Frontend UI

### 10.1 Auto Timeline panel (`src/components/AutoTimelinePanel.tsx`)

Opened from a new toolbar button in `TimelineEditor.tsx` (label `Auto`, tooltip "Auto Timeline"). Right side drawer, same container style as `ClipAutomationDrawer.tsx`. Four collapsible sections, short labels, `HelpTooltip` for explanations, `font-mono` for numbers.

1. **Analyze:** button `Analyze Track`, spinner while busy, result line `128.0 BPM · 4:12 · confidence 82%`. Disabled with a tooltip when no music clip exists.
2. **Beat Grid:** detected BPM and current timeline BPM; buttons `×0.5`, `×2`; downbeat `−1 beat`, `+1 beat`, nudge `−10 ms`, `+10 ms`; `Apply to Grid` calls `applyBeatGridCorrection`. Warn (amber text) when `downbeat_confidence < 0.3`.
3. **Zones:** `Detect Zones` (confirm dialog when any zone has `user_edited`); list rows with color chip, time range (`m:ss.s`), section select, tier select (`Auto (<detected>)`, `Silence`, `Low`, `Medium`, `High`), buttons `Split at playhead`, `Merge next`, `Delete`. Every edit sets `user_edited = true` and calls `updateAutoZones`.
4. **Generate:** profile select, seed numeric input plus a dice button (random `u32`), tier exclusion toggles, scope radio (`Full Track`, `Loop Region`, disabled without a loop), track mode radio (`Replace generated`, `New tracks`), toggles for color underlay, role split, markers, curves, accents (with density `NumericSlider` 0 to 100 percent), snare accents, drop hits. `Generate` button; after success show the report (clip count, tracks, warnings).

Settings edits persist immediately through `updateAutoTimelineSettings` (use a coalesce key per field so slider drags produce one undo step).

### 10.2 Waveform energy overlay (`TimelineEditor.tsx`)

* `ClipWaveformCanvas` (line 119) is `memo`-wrapped: add props `energyAnalysis?: TrackEnergyAnalysis`, `activeProfile?: EnergyProfileDef`, `showEnergyOverlay?: boolean`, `clipStartSec?: number` and include all four in its `useEffect` dependency array so the canvas redraws on analysis completion or toggle change.
* Draw the energy curve as a polyline over the music clip waveform using Canvas 2D hex colors (Tailwind class names do not work in Canvas 2D): `rgba(232, 238, 246, 0.7)` (`mist` `#E8EEF6` at 70 percent opacity), mapping `trackEnergyByTimeline[timelineId]` with `audio_clip_start_sec`.
* Draw a 4 px tier ribbon under the waveform: Silence `#4A5A6A` (`steel`), Low `#2255AA` (`cobalt`), Medium `#8833AA` (`plum`), High `#FF5500` (`ember`). Classify frames client side with the active profile thresholds (pure display mapping, no DSP).
* Visible before and after generation; toggle in the timeline view options popover (`Energy overlay`).

### 10.3 Zone band on the ruler

* Render translucent bands in a dedicated strip along the bottom edge of the ruler (or below the marker lane, `pointer-events-auto` only on the band/handles) so zone bands do not intercept playhead scrubbing or marker dragging. Color each band by section (marker colors from 7.11), label at the left edge.
* Drag a 6 px boundary handle to move it (bar snapped through a TS port of `move_boundary` + `buildBarGrid` / `snapToNearestBar` in `src/lib/autoTimelineLogic.ts`; coalesce key `auto-zone-drag-${zoneId}`).
* Right click a band: `Split here`, `Merge with next`, `Delete`, section and tier submenus (using TS ports of `split_zone`, `merge_with_next`, `delete_zone` in `autoTimelineLogic.ts`).

### 10.4 Component tests

`src/components/__tests__/autoTimelinePanel.test.tsx`:
* panel renders disabled state without music clip
* analyze then detect fills the zone list
* editing a zone tier sets `user_edited`
* generate adds `auto_color` and `auto_fx` tracks in browser fallback mode
* loop scope radio is disabled without a loop region

Run `e2e/ui-layout-audit.spec.ts` locally if Playwright is available to make sure the drawer does not break the layout audit.

---

## Phase 11: Documentation

* `docs/ROADMAP.md`: set Drop 3 status to `Implemented`.
* `docs/FEATURES.md`: new Auto Timeline section (workflow: analyze, verify grid, detect and edit zones, generate, re-roll).
* `docs/ARCHITECTURE.md`: new modules (`audio/track_energy.rs`, `audio/auto_zones.rs`, `show/auto_timeline.rs`, `show/beat_grid.rs`), `ShowCommand::Batch`, Color track evaluation order, `ref_scene` and `palette_override` precedence, `.takt.xml` v1.3 elements (`<AutoTimeline>`, `<Zone>`, `ref_scene`, `palette_override`, `track_type="color"`).
* `README.md`: one feature bullet.
* Delete this plan file or move it to `docs/archive/` once the drop ships.

---

## Phase 12: Final Acceptance Checklist

* [ ] All four verification commands pass.
* [ ] A v1.2 show opens unchanged; saving writes `version="1.3"` and reopens identically.
* [ ] Analyze, detect, generate on a real 3 to 5 minute track produces Intro, Build, Drop sections that line up with the audible structure within one bar.
* [ ] One `Ctrl+Z` removes the entire generation, including materialized scenes and markers.
* [ ] Re-generate with the same seed produces identical clips; a new seed changes scene order but not zone timing.
* [ ] Manual tracks and manual markers are untouched in both track modes.
* [ ] Loop region scope leaves everything outside the loop unchanged.
* [ ] FX dimmer chases are not clamped by the Color underlay (visual check in the DMX monitor plus the evaluator test).
* [ ] No accent clip pair is closer than 0.1 s.
* [ ] Browser dev mode (`npm run dev`) runs the whole panel with fallbacks and no console errors.

---

## Out of Scope For This Drop

* Analyzing more than one music clip per timeline in a single run.
* Time signatures other than a constant `beats_per_bar` per timeline.
* Persisting `TrackEnergyAnalysis` to disk (it is recomputed on demand; zones and settings are persisted).
* Moving the existing TS `analyzePcmBuffer` transient analysis to Rust (separate cleanup task).
* Any change to Live Auto-Pilot runtime behavior beyond the visibility refactors in 7.2.
