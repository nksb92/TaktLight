# Show Programming Workflows

This guide walks step-by-step through TaktLight's core show programming workflows — from building maintainable OKLAB palettes, partial-cell groups, and layered 1D/2D FX to live busking preparation, tuning Energy Auto-Pilot, programming multi-track keyframed timelines, generating Auto Timelines, authoring custom OFL fixtures, and packaging shows for venue transfer.

---

## Color and Dimmer Palettes

Instead of hardcoding RGB values inside every scene, anchor your entire show on named **Color Palettes** (`<ColorPalette>`) and **Dimmer Palettes** (`<DimmerPalette>`) in **Studio → Palettes & Controls**.

### Workflow: Building a Reusable Palette Library
1. Open **Studio → Palettes & Controls** and open the **Color Palette Builder** to create 4–6 mood-distinct palettes (for example, `Warm Amber`, `Deep Ocean`, `Cyberpunk Ember`, `Neon Synthwave`, `High Fire`, and `Cool White`).
2. Add two or more color stops and reorder them while watching the live **OKLAB Gradient Preview**:
   * **OKLAB Perceptual Gradients:** TaktLight interpolates multi-stop palettes in perceptual **OKLAB** rather than raw RGB, preventing muddy gray midpoints between complementary hues (for example, `#FF5500` Ember to `#2255AA` Cobalt stays saturated across every pixel).
3. Create 2–3 **Dimmer Palettes** (e.g., `Full 100%`, `Warm Bed 50%`, `Low Accent 25%`) alongside Studio's quick `0% / 50% / 100%` dimmer presets.
4. Reference these palettes inside your FX blocks and scenes rather than typing raw RGB colors.

### Venue Color Re-Skinning & Hardware Color Wheels
* **Live Show-Wide Propagation:** Need to match a corporate client's brand colors or a venue's stage backdrop 10 minutes before doors? Edit your base `<ColorPalette>` stops once — every FX block, scene, and timeline clip referencing that palette updates immediately.
* **Color Wheel Fixtures (`WheelSlot`):** When a fixture uses a physical DMX color wheel instead of RGB LEDs, TaktLight automatically matches each evaluated OKLAB color to the nearest physical wheel slot with built-in hysteresis so the wheel never chatters rapidly between adjacent slots during gradients.
* **Exact Zero Preservation:** A `0.0` dimmer input always quantizes to exact DMX `0`, even when a fixture has a non-zero `min_dimmer_dmx` deadzone configured in Patch.

---

## Fixture and Cell Grouping

Before authoring FX, organize your stage layout and selection groups cleanly in **Studio → 2D Stage Grid** and **Palettes & Controls**:

### Workflow: Laying Out the 2D Stage Grid & Multi-Cell Masks
1. **Match Physical Stage Geometry:** Open the **Arrange** toolbar in **2D View** (`Line H`, `Line V`, `Arc / Circle`, `Grid`, `Distribute Evenly` — single-step atomic Undo) or drag fixtures to match their real-world truss/floor positions (scroll to zoom `15%–1200%`, use the rotation handle to angle vertical or diagonal LED tubes, and click **Auto-Fit** to frame the rig). Both 1D ordering and 2D spatial shaders sample these exact `(X, Y)` coordinates. Selecting a saved Group dims non-members (`opacity: 0.25`) with a clear `GROUP` header badge.
2. **Create Whole-Rig and Per-Zone Groups (`Fixtures` Mode):**
   * Select all washes and save a group (`All Washes`), front truss vs. back truss (`Front Wash`, `Back Wash`), and all LED pixel bars (`All Tubes`).
3. **Create Partial-Cell Sub-Groups (`Cells` Mode):**
   * Switch the 2D Stage Grid from **`Fixtures`** mode to **`Cells`** mode to select individual pixels on multi-segment bars/matrices (zoom in to read per-cell indices directly on each square).
   * Use the quick selection pattern buttons — **`1/2`**, **`1/3`**, **`1/4`**, **`Invert`**, and **`Clear`** — to build alternating pixel masks or upper/lower bar halves (for example, `Upper Cells Only` vs. `Lower Cells Only`).
4. **Pick a 1D Spatial Order per Group:**
   * **`Linear` / `Reverse`:** Left-to-right or right-to-left sweeps.
   * **`Center Out`:** Symmetrical pulses expanding from stage center toward stage left and right.
   * **`Mirror`:** Mirrored waves across symmetrical truss halves.
   * **`Odd/Even`:** Alternating fixture or pixel pairs (ideal for classic rock/club two-tone bounces).
   * **`Blocks`:** Grouped multi-cell chunks moving together.

---

## Procedural FX

Every scene in TaktLight is composed of one or more **FX Blocks** (`<FxBlock>`) targeting a fixture or cell group. TaktLight evaluates and mixes all active effects in normalized `0.0..1.0` linear float trait space (`f32`) before quantizing to DMX bytes.

### Understanding Mix Modes (`HTP` / `LTP` / `Relative`)
* **HTP (`Highest Takes Precedence`):** Default for dimmers — layering a chase over a dim base wash never pulls bright fixtures down.
* **LTP (`Latest Takes Precedence`):** Default for colors and base traits — triggering a new color scene crossfades cleanly over the previous color.
* **Relative (`Add`):** Bipolar modulation layered on top of an existing dimmer or color state (for example, adding a subtle rhythmic swell without replacing the base look).

### Choosing the Right Generator
| Generator | Best Used For | Key Parameters |
| :--- | :--- | :--- |
| **Static Trait** | Base washes, color beds, static palette fanning across a rig | `palette_ref`, group 1D `order` (`linear`, `center_out`, `mirror`, `odd_even`) |
| **1D Curve Oscillator** | Breathing washes, rhythmic pulses, beat-synced waves | `waveform` (`sine`, `triangle`, `saw`, `square`, `pulse`), `rate_beats` or `rate_hz`, `phase_spread_deg` (`0°–360°`), `duty` |
| **Step Chase** | Pixel runners, rhythmic fixture hops, bounce chases | `step_beats`, `one_way` vs. bounce, `active_ratio`, `fade` tail |
| **2D Spatial Matrix Shader** | Flowing waves, pinwheels, and organic textures across multi-cell bars & stage grids | `shader` (`linear_sweep`, `radial_wave`, `pinwheel`, `plasma`), `spatial_freq`, `direction_deg`, `transform` (`mirror_x` / `mirror_y`), and on-canvas **Gizmo** |

### Workflow: Layering a 2D Spatial Shader with a Rhythmic Dimmer Chase
1. In **Studio**, create a scene in your `Colors` bank with a **2D Spatial Matrix Shader** (`Plasma Noise` or `Linear Sweep`) targeting `All Tubes` and referencing your favorite `<ColorPalette>`.
2. With the 2D shader selected, adjust the **on-canvas bounding-box Gizmo** directly on the 2D Stage Grid:
   * Click **Auto-Fit** to snap the shader box tightly around the target group, or drag, scale, and rotate the gizmo so linear sweeps travel diagonally across your truss.
   * Enable `mirror_x` or `mirror_y` for instant stage-center symmetry.
3. Create a second scene in a separate `Dimmer FX` bank using a **1D Curve Oscillator** (`Pulse` or `Sine`, `BPM / Beats` timing, `phase_spread_deg = 180°`) targeting `All Tubes`.
4. Trigger both scenes together: the `Colors` bank provides the continuous 2D color canvas while the `Dimmer FX` bank punches rhythmic motion on top — and you can swap color palettes live without interrupting the beat chase.

> **Software Strobe Safety Cap:** On LED fixtures without a hardware `ShutterStrobe` channel, TaktLight automatically falls back to a software dimmer strobe safely capped at **`11 Hz`** (minimum 4 frames per 50% duty cycle at `44.0 Hz`) so DMX frames never alias into uneven flashes.

![2D Spatial Shader Gizmo and Multi-Stop Color Palette Controls](../assets/screenshots/studio-workspace.png)

---

## Scenes and Sequences

### Organizing Studio Banks (Exclusive vs. Overlay)
Structure your **Scene & FX Manager** into clean, color-coded banks that mirror how you operate live:
* **Recommended Bank Layout:** `Colors` (color beds), `Low FX` (slow breathing/sweeps), `Med FX` (grooves/chases), `High FX` (fast strobes/blinders/energetic 2D shaders), `Idle` (house/ambient looks), and `Specials` (audience blinders, blackout bumps).
* **Exclusive Within a Bank:** Triggering a scene inside a bank crossfades smoothly out of the previously active scene in that same bank using each scene's `Fade In` / `Fade Out` times.
* **Overlay Across Banks:** Scenes in *different* banks stack concurrently using HTP/LTP mixing, letting you combine any `Colors` scene with any `Dimmer FX` or `Spot FX` scene on the fly.

### Workflow: Capturing a Live Mix (`Save Look as Scene Stack`)
When you dial in a great combination of stacked scenes, quick colors, live group dimmers, or position/beam overrides:
1. Click **`Save Look`** in the **Live Scene Pads** toolbar.
2. Select which active scenes (active stacks are auto-flattened) and live inline overrides to include, choose **Create New Stack** or **Update** an active stack, and leave **Save & Switch** enabled for a seamless handover.
3. TaktLight saves a reusable parallel **`Scene Stack`** (`<SceneStack>`) with bottom-overrides-top LTP and switches cleanly without releasing global safety controls (`Grand Master`, `Blackout`, `Hazer`, or `Channel Park`).

### Workflow: Binding Keyboard Shortcuts (`Keys` & `Learn Key`)
1. Click **`Keys`** in the **Live Scene Pads** toolbar (or click **`Learn Key`** inside **Studio → Scene Properties**).
2. Click any scene pad or tile, then press a keyboard key to bind it (stored in `.takt.xml` `<KeyBindings>`).
3. Click **Done** or press `Esc` when finished; press **`?`** anytime to view built-in Global, Live Control, and Timeline shortcuts.

### Workflow: Building a Multi-Step Scene Sequence
Use a **Scene Sequence** when you want automated multi-look progression without attaching an audio file:
1. In **Studio → Scene & FX Manager**, create a new **Scene Sequence**.
2. Set sequence-level defaults (**Beats** locked to live BPM or **Seconds**, default step duration & fade) and add existing scenes as compact 1-line draggable steps.
3. Choose playback mode: **`Loop`** (continuous cycling), **`One-Shot`** (runs once and stops), **`Bounce`** (plays forward then backward), or seeded deterministic **`Random`** (with optional **Random Next-Scene Jump** at sequence completion).

---

## Live Busking Workflow

Switch to the **Live** workspace in the bottom dock (`Alt+4`) when running a show hands-on alongside a DJ, band, or live stream.

### Step-by-Step Live Busking Setup
1. **Maximize Pad Real Estate & Enable FOH Show Lock:** Collapse or drag the Right Sidebar and `LIVE 2D STAGE PREVIEW` splitters (retaining a slim `BPM / Tap / Speed` header strip when collapsed), pick pad sizing (**`S / M / L / XL`**), use **Bank Filter** pills (`All Banks` or a single bank), and engage **FOH Lock** in the Top Bar during live gigs so accidental clicks cannot switch away from `Live` or open destructive menus.
2. **Override Fades & Colors on the Fly:** Pick a global **Live Fade-Time Override** (`Scene | Snap 0s | 0.5s | 2s | 4s`) or tap any swatch on the 8-swatch **Live Quick-Color Bar** (both lock-free via `RuntimeControl`).
3. **Monitor & Steer Auto-Pilot from the Player Dock:** Use the persistent bottom **Auto-Pilot Player Dock** to Play/Pause, jump **Prev / Next Effect** or **Next Color**, track the beat-phrase progress bar, or click any scene in the **3–5 item upcoming queue** to promote it next — while watching the **24-Band Real-Time FFT Spectrum Display** in `Live → Audio`.
4. **Choose `Tempo Tap` vs. `Sync Tap` (`T` Hotkey):**
   * **Band / Unknown BPM → `Tempo Tap`:** Tap **`T`** (or the Tap button) on consecutive quarter notes to measure live BPM and lock phase continuously.
   * **DJ / Click Track with Known BPM → `Sync Tap`:** Type the exact numeric BPM (for example, `128.0`), switch the toggle to **`Sync Tap`**, and tap **`T`** on beat 1 to snap downbeat phase immediately *without* drifting the locked BPM.
5. **Ride Speed & Intensity Dynamically:**
   * Click global **Speed Master** presets (**`0.25x`**, **`0.5x`**, **`1x`**, **`2x`**, **`4x`**, **`Freeze`**) to cut a drop to half-time or double a chase during a build — changes take effect lock-free via `RuntimeControl` without dirtying `.takt.xml`.
   * Hold momentary **Flash / Strobe** for impact accents.
   * Use **Group Dimmers & Flash** in the Live right sidebar to ride per-group **Dimmer** levels (`0–100%`) and hold **`FLASH / STROBE`** for momentary full-white strobe accents.
6. **Keep Emergency Controls Accessible:** Top-bar **Grand Master**, **`Shift+B`** global **BLACKOUT**, and **Live → Atmo** (`E-STOP ALL` for hazers) are always one click or keystroke away.

---

## Energy Auto-Pilot

**Energy Auto-Pilot** listens to live audio, classifies musical energy into four tiers — **`Silence`**, **`Low`**, **`Medium`**, and **`High`** — and drives beat-quantized scene and color-palette rotations automatically.

### How the 3-Tier Scene Resolver Works
1. **Tier 1 (Explicit Bank Roles — Best Control):** Tag your Studio Banks with Auto-Pilot roles (`Idle`, `Low`, `Medium`, `High`, `Color`) or curate explicit scene/palette pools inside a named `<EnergyProfile>`.
2. **Tier 2 (Heuristic Classification):** If banks are untagged, TaktLight inspects your show's existing scenes (intensity, rate, and FX complexity) and distributes them across tiers automatically.
3. **Tier 3 (Zero-Config Procedural Fallback):** Even on a brand-new patched rig with zero authored scenes, clicking **`START`** in the **Live → Auto-Pilot** player dock synthesizes clean procedural looks and OKLAB palettes tailored to your patched fixture roles.

### End-to-End Venue Auto-Pilot Workflow
1. **Step 1 — Tag Fixture Roles in Patch:** Open **Patch**, click **Auto-Detect Categories**, and verify each fixture is tagged as `Wash`, `Pixel Bar`, `Blinder`, or `Strobe`. Auto-Pilot automatically runs concurrent role-aware lanes so washes hold smooth color beds while pixel bars run chases and strobes fire only on high-energy peaks.
2. **Step 2 — Separate Color Banks from Motion Banks in Studio:** Put color-only looks into a **`Color`**-tagged bank and motion/dimmer looks into **`Idle`**, **`Low`**, **`Medium`**, and **`High`** banks. Auto-Pilot layers the `Color` bank underneath active FX (stripping static color dimmers so HTP chases stay crisp) and rotates palettes with smooth OKLAB crossfades without resetting chase phase.
3. **Check Audio Input (`Live → Auto-Pilot` Audio Drawer or `Settings → Live Audio`):** Select your DJ/venue audio interface or enable **System Loopback** (Windows WASAPI / Linux PipeWire `*.monitor`) with **Auto-Gain (AGC)** enabled. Leave **Advanced Tuning** (`Reaction` & `Phase Lead`) in **Settings → Live Audio** at defaults unless compensating for a sluggish or overly punchy PA feed.
4. **Step 4 — Tune Your Mood Profile (`Settings → Auto-Pilot`):**
   * Create named `<EnergyProfile>` presets (for example, `Club Electronic` with fast high-tier chases + kick flash vs. `Warm Lounge` with gentle sine breathes and warm palettes).
   * Under **Tier Rules**, set **FX Rotate** and **Color Rotate** to **`Auto`** (default for `Low`/`Medium`/`High` — automatically adapts `8–64` beat FX phrases and ~2× longer color phrases to BPM and musical texture), **`Hold`** (default for `Idle`), or **`Fixed`** for an exact beat count.
   * Optionally tune per-tier speed multiplier, fade time, dimmer ceiling, and kick flash intensity.
5. **Step 5 — Engage & Operate Live:**
   * Click **`START`** in the **Live → Auto-Pilot** player dock to engage Auto-Pilot (automatically enabling live audio and beat sync).
   * Need a specific look right now? Trigger a scene manually in the managed Auto-Pilot bank to pause FX Auto-Pilot (**`PAUSED`**), or trigger a scene in your `Colors` bank to hold that color manually (**`Color Manual`**) while FX Auto-Pilot keeps running. Click **`RESUME`** (or **`Next Color`**) in the Live Auto-Pilot player dock to resume smoothly on the next musical boundary.
   * Use **Lock Tier** to hold the room at `Low` during speeches/transitions, or click **Next Scene** / **Next Color** to cycle looks manually on demand.

For full DSP details (AGC, 4-band log-spectral-flux, tempogram PLL, beatless ambient handling, hysteresis dwell), see [ENERGY_AUTOPILOT_SPEC.md](../ENERGY_AUTOPILOT_SPEC.md).

![Energy Auto-Pilot Panel Inside Live Control](../assets/screenshots/live-control.png)

---

## Multi-Track Timeline and Keyframe Automation

Use the docked **Timeline** inside **Studio** (click the expand icon for full-width timeline editing) to program frame-accurate lightshows synced to audio files.

### Workflow: Building a Song Timeline Manually
1. **Load Audio & Read DJ Waveforms:**
   * Drag a `.wav`, `.mp3`, `.flac`, `.ogg`, `.m4a`, `.aac`, or `.opus` file onto a **Music** track (defaults to `84 px` / `1.5x` height for clear inspection).
   * Press **`W`** (or use the toolbar toggle) to cycle between **3-Band** layered waveforms (default: Blue Bass `<250 Hz`, Amber Mid `250 Hz–2.5 kHz`, Frost White Treble `>2.5 kHz`), **RGB** blended, and **Mono** — making kicks, vocal breakdowns, and hi-hat builds immediately visible.
2. **Verify BPM, Beat Grid & Machine Latency:**
   * Open the right **Timeline Inspector** to verify detected BPM, shift downbeats (`−1` / `+1 beat`), nudge `grid_offset_sec` (`−10` / `+10 ms`), or scale BPM (`×0.5` / `×2`).
   * Tune per-machine **Latency Offset** (`-500 ms` to `+500 ms`) if your speakers, DSP processor, or USB audio interface introduce audible delay relative to DMX lights.
3. **Mark Song Structure & Loop Rehearsal Regions:**
   * Press **`M`** at playback positions to drop color-coded **Section Markers** (`Intro`, `Verse`, `Pre-Chorus`, `Chorus`, `Build`, `Fill / Riser`, `Drop`, `Breakdown`, `Bridge`, `Solo`, `Outro`), and jump between them with **`[`** and **`]`**.
   * Set an **A/B Loop Region** using **`I`** (Loop In) and **`O`** (Loop Out) — or drag handles on the ruler — to continuously rehearse a 4-bar build/drop while refining clips.
4. **Arrange & Crossfade Clips:**
   * Drag scenes or FX blocks onto **Color** underlay tracks or **Effect** tracks. Use magnetic snapping to lock clip edges to beats, bars, markers, or detected kick/snare transients.
   * Hold **`Alt+Drag`** to duplicate clips quickly, drag clip edges to trim or time-stretch cycles, drag fade handles for fade-in/fade-out, or click the seam between two abutting clips to tune their centered crossfade (`transition_in_sec`).
   * Use one-click **`Kicks`** auto-fill to stamp rhythmic blinder or strobe accents onto detected kick transients with configurable cadence and hit-count caps.
   * Resize any track vertically (`56–196 px`) by dragging the bottom edge of its left header (double-click or right-click to reset).
5. **Draw Speed & Dimmer Keyframe Curves:**
   * Select any clip and open the **Clip Automation Drawer** to animate **Speed** (`0.0x` phase freeze up to `4.0x` on the lane / `8.0x` numeric) and **Dimmer / Opacity** (`0%–100%`, composed multiplicatively with clip fades).
   * Start fast with one-click curve presets:
     * **Speed presets:** `Build Up` (`1.0x → 3.5x` ease-in), `Ease Down` (`3.0x → 0.5x` ease-out), `Freeze Dip` (`1.0x → 0.0x → 2.0x`).
     * **Dimmer presets:** `Swell` (`0% → 100% → 0%`), `Ramp In` (`10% → 100%`), `Duck Mid` (`100% → 20% → 100%`).
   * Click to add keyframes, pick interpolation (`Linear`, `Ease In`, `Ease Out`, `Ease In-Out`, or `Bezier` with draggable tangent handles), and scrub freely: TaktLight integrates speed curves into a precomputed cumulative phase LUT ($\phi(t) = \int_0^t s(\tau)\,d\tau$) during `RenderPlan` compilation so slowing down or scrubbing never reverses phase or jumps.

---

## Auto Timeline Workflow

**Auto Timeline** combines offline whole-track energy analysis with your Energy Auto-Pilot profiles and Studio banks to generate an editable multi-track lightshow automatically in four steps:

1. **Step 1 — Drop Audio & Analyze (or 1-Click `Analyze & Generate`):**
   * Drag a song onto a Music track in Timeline and open the **Auto** tab in the right **Timeline Inspector** (or click **Auto Timeline** in the toolbar). You can click **Analyze & Generate** to run offline energy analysis, beat-grid sync, zone detection, and track generation in a single click — or click **Analyze** first to inspect and customize zones step-by-step.
   * TaktLight runs whole-track global p5/p95 energy normalization with zero-phase smoothing (eliminating live rolling-AGC lag) and draws the energy polyline and 4-tier color ribbon directly over your DJ waveform.
2. **Step 2 — Verify Beat Grid (Timeline Inspector):**
   * Play a bar or two and check the downbeat lines in the right **Timeline Inspector**:
     * Use **`×0.5`** / **`×2`** if tempo detected at half-time or double-time (e.g., `174` vs. `87 BPM` for drum-and-bass or dubstep).
     * Use **`−1` / `+1 beat`** to align bar `1` to the musical downbeat, and **`−10` / `+10 ms`** for tight transient lock.
3. **Step 3 — Detect & Edit Structural Zones:**
   * Pick a **Vocabulary** matching the track — **Electronic** (`Intro`, `Build`, `Drop`, `Breakdown`, `Outro`) or **Song / Band** (`Intro`, `Verse`, `Pre-Chorus`, `Chorus`, `Bridge`, `Outro`) — and click **Detect Zones**.
   * Refine or author zones manually on the always-visible **`ENERGY`** strip directly below the ruler across all 11 unified musical categories (`Intro`, `Verse`, `Pre-Chorus`, `Chorus`, `Build`, `Fill / Riser`, `Drop`, `Breakdown`, `Bridge`, `Solo`, `Outro`):
     * **Create / Punch In:** Hover any 4-beat bar on the `ENERGY` strip and click **`+`** to create a new segment or punch a 4-beat `Fill / Riser` directly into an existing multi-bar zone, then choose its section and energy tier in the anchored Quick-Picker popover.
     * **Resize Free Edges or Shared Seams:** Drag the left/right edges of any zone on the beat grid to expand into empty space or shift the seam between two adjacent zones.
     * **Context Menu Actions:** Right-click any zone to **Split**, **Merge**, **Delete** (preserving gaps down to 0 zones), change **Section**, or override its **Energy Tier** (for example, forcing a quiet vocal intro from `Silence` to `Low`).
   * Zone edits automatically synchronize `auto_mk_*` ruler markers and persist in `.takt.xml` (`<AutoTimeline>`).
4. **Step 4 — Configure Generation Options, Generate & Iterate:**
   * **Energy Profile & Seed:** Select which `<EnergyProfile>` drives scene/palette selection, and change or randomize **Seed** (dice icon) for reproducible alternate takes.
   * **Exclude Tiers:** Click **`Silence`** (or any other tier) to exclude it so quiet passages map smoothly to `Low` instead of blacking out.
   * **Scope (`Full Track` vs. `Loop Region`):** Set an A/B loop around a single build + drop (`I` / `O`) and pick **`Loop Region`** to iterate rapidly on just that section without overwriting the rest of the song.
   * **Track Mode (`Replace generated` vs. `New tracks`):** Overwrite previous Auto Timeline tracks in place or spawn fresh parallel tracks (`Take N`) to compare variations side by side.
   * **Layer Toggles:** Enable/disable **`Color underlay`** (dedicated dimmer-stripped color track), **`Role split`** (separate `Wash`, `PixelBar`, `Blinder`, `Strobe` tracks), **`Markers`**, **`Curves`** (section-aware Speed & Dimmer ramps), **`Accents`** + **`Accent Density`** (kick hits), **`Snare accents`**, and **`Drop hits`** (impact clips at abutting `Build`/`Pre-Chorus`/`Fill` → `Drop`/`Chorus`/`Solo` seams).
   * Click **Generate**. Every generated clip, curve, and marker is standard editable timeline data committed as a **single atomic Undo (`Ctrl+Z`)** — polish individual clips afterward in the Keyframe Automation Drawer!

![Timeline Keyframe Automation Curves, Section Markers and A/B Loop Region](../assets/screenshots/timeline-automation.png)

---

## Custom OFL Fixtures

TaktLight ships with **2,221 bundled offline fixture profiles** (`567` Open Fixture Library + `1,654` deduplicated QLC+ `.qxf` profiles) alongside built-in `RLCV3` and 5 Generic profiles, supports instant drag-and-drop **`.json` (OFL)**, **`.qxf` (QLC+)**, and **`.gdtf` (DIN SPEC 15800)** conversion in Rust, and provides a lossless **Rust-backed OFL-Style Fixture Creator** validated offline against compile-time embedded OFL schemas.

### Browsing, Importing, or Creating a Profile
1. Open the **Fixtures** tab (`Alt+1`) in the bottom navigation dock.
2. Search the **Unified Fixture Database** (`All`, `Custom`, `Standard`, `OFL`, `QLC+`, **`★ Favorites`**) — or drag and drop a local `.json`, `.qxf`, or `.gdtf` file anywhere onto the workspace.
3. Click any result to inspect its DMX mode tabs and `Ch 1..N` channel map in the right **Profile Inspector**, export its JSON, or click **Edit as Template** (or **Edit Fixture** on custom profiles) to open the Rust-backed Creator. *(To patch any database or custom fixture onto DMX universes, switch to **Patch** (`Alt+2`) and pick or drag it from the left Fixture Picker.)*
4. To author from scratch, click **`+ Create Custom Fixture`**, pick a **Quick-Start Template** (such as `RGBW Wash / Par`, `8-Cell RGBW Pixel Bar`, or `Moving Head Spot (16-bit)`), and configure:
   * **Channels:** Drag-and-drop reorderable channels with trait roles (`Intensity`, `ColorIntensity`, `ShutterStrobe`, `Color Wheel`, `Gobo Wheel`, `Pan`/`Tilt`, `Zoom`/`Focus`/`Iris`/`Frost`/`Prism`), default DMX bytes, **16-bit (`16b`)** coarse/fine pairing, and expandable DMX `[0..255]` **Capability Ranges**.
   * **Color / Gobo Wheels:** Add or edit wheel slots with hex color pickers for OKLAB color-wheel matching.
   * **Multi-Cell Matrix:** Enable **Multi-Cell Matrix**, set `Pixels X × Y` (`Z` under *Advanced*), choose `Per Pixel` vs. `Per Channel` grouping, and mark per-cell channels with `Px` (`$pixelKey`).
   * **DMX Modes & Raw JSON:** Assemble multiple operating modes combining direct channels and matrix blocks, or toggle **Raw OFL JSON** for direct JSON authoring.
5. Verify the live **`OFL VALID`** badge and Rust **Live DMX Channel Map** show zero schema issues, then click **Save to Project** to store it under `fixtures/user/<slug>.json`.

![Fixtures Workspace — Unified Offline Database and DMX Mode Inspector](../assets/screenshots/fixture-builder.png)

### Example 1: Minimal 4-Channel RGB + Dimmer Wash
```json
{
  "$schema": "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
  "name": "Studio RGB Wash 4ch",
  "categories": ["Color Changer"],
  "meta": {
    "authors": ["Your Name"],
    "createDate": "2026-12-13",
    "lastModifyDate": "2026-12-13"
  },
  "availableChannels": {
    "Dimmer": {
      "capability": { "type": "Intensity" }
    },
    "Red": {
      "capability": { "type": "ColorIntensity", "color": "Red" }
    },
    "Green": {
      "capability": { "type": "ColorIntensity", "color": "Green" }
    },
    "Blue": {
      "capability": { "type": "ColorIntensity", "color": "Blue" }
    }
  },
  "modes": [
    {
      "name": "4ch RGBD",
      "channels": ["Dimmer", "Red", "Green", "Blue"]
    }
  ]
}
```

### Example 2: 8-Segment Pixel Bar with Master Dimmer (`matrix` + `templateChannels`)
```json
{
  "$schema": "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
  "name": "Venue 8-Cell LED Bar",
  "categories": ["Pixel Bar"],
  "meta": {
    "authors": ["Your Name"],
    "createDate": "2026-12-25",
    "lastModifyDate": "2026-12-25"
  },
  "matrix": {
    "pixelCount": [8, 1, 1]
  },
  "availableChannels": {
    "Master Dimmer": {
      "capability": { "type": "Intensity" }
    }
  },
  "templateChannels": {
    "Red $pixelKey": {
      "capability": { "type": "ColorIntensity", "color": "Red" }
    },
    "Green $pixelKey": {
      "capability": { "type": "ColorIntensity", "color": "Green" }
    },
    "Blue $pixelKey": {
      "capability": { "type": "ColorIntensity", "color": "Blue" }
    }
  },
  "modes": [
    {
      "name": "25ch 8-Segment",
      "channels": [
        "Master Dimmer",
        {
          "insert": "matrixChannels",
          "repeatFor": "eachPixelABC",
          "channelOrder": "perPixel",
          "templateChannels": ["Red $pixelKey", "Green $pixelKey", "Blue $pixelKey"]
        }
      ]
    }
  ]
}
```

---

## Moving Heads

TaktLight supports automated moving heads with **16-bit Pan/Tilt**, **Beam & Optical traits** (`Zoom`, `Focus`, `Iris`, `Frost`, `Gobo Wheel` + `Gobo Rotation`, `Prism` + `Prism Rotation`), **Extended Color Mixing** (`Amber`, `Lime`, `UV`, and subtractive `CMY`), **Virtual Dimmer**, per-fixture **Stage Bounds**, and procedural **2D Motion FX**.

### 1. Finding, Importing, or Authoring a Moving Head Profile
1. Open **Fixtures** (`Alt+1`) and search the offline database (e.g., `Stairville`, `Chauvet`, `Robe`, `Moving Head`) or drag-and-drop a `.gdtf` / `.qxf` / `.json` file directly onto the workspace.
2. To build a custom moving head, click **`+ Create Custom Fixture`** and pick the **`Moving Head Spot (16-bit)`** template to pre-wire 16-bit `Pan`/`Tilt`, `Dimmer`, `Shutter`, `Color Wheel`, `Gobo Wheel`, `Zoom`, `Focus`, and `Prism` (plus optional extended `Amber`/`Lime`/`UV` or `CMY` channels).
3. Save to your local user library and patch the fixtures in **Patch** (`Alt+2`). Fixtures without a hardware master dimmer channel automatically use TaktLight's **Virtual Dimmer** in Stage 4.

### 2. Calibrating Per-Fixture Stage Bounds (`<StageBounds>`)
1. Select one or more patched moving heads in **Patch** (`Alt+2`) — or target them in **Studio → Scene Controls → `POSITION`** — to view the **2D Safe-Zone Box** overlaid directly on the XY Pad.
2. **Drag Safe-Zone Handles:** Drag any of the 8 edge/corner handles (`Pan Min/Max`, `Tilt Min/Max`) on the XY Pad (or use the numeric sliders) to restrict physical motor travel away from walls, ceilings, or audience blind spots. Enable **Pan Invert**, **Tilt Invert**, or **Pan/Tilt Swap** as needed — active flags appear right on the pad.
3. **Live `Jog & Capture Min/Max` Calibration Mode:**
   * Click **`Calibrate Limits`** to enter Calibration Mode (indicated by the orange **`CALIBRATING`** banner). TaktLight temporarily drives an open white beam and raw physical Pan/Tilt jog coordinates directly to the selected head(s) — bypassing existing `StageBounds` clamping — so you can aim physical beams across the full yoke range.
   * Drag the XY Pad crosshair to aim the beam at each physical stage edge and click **`Set Pan Min`**, **`Set Pan Max`**, **`Set Tilt Min`**, or **`Set Tilt Max`** to capture exact limits.
   * **Multi-Fixture Symmetric Calibration:** When calibrating 2+ moving heads (such as opposing left/right truss fixtures), enable **Symmetric Pan** and toggle the **Mirror Pan** chips for opposing fixtures. Jogging moves opposing heads symmetrically (`1 - pan`), and capturing `Set Pan Min` / `Set Pan Max` automatically writes mirrored physical limits with `Pan Invert` enabled on the opposing units.
   * Click **`Exit`** (or press `Esc`) to exit Calibration Mode — normal show output and `StageBounds` clamping (`Swap → Invert → Min/Max Clamp` in `f64` precision before 16-bit quantization) restore immediately.

### 3. Authoring Smart Position Palettes, Fanning, Highlight Aiming & Live Overrides
1. Open **Studio → Scene Controls → `POSITION`** to author static Pan/Tilt positions, bipolar **`Pan Fan` / `Tilt Fan`** (`-100%..+100%`, symmetric V-fan `<>` or inward cross `><` around `u - 0.5`), and Beam/Optical traits (`Zoom`, `Focus`, `Iris`, `Frost`, `Prism`, `Prism Rot`, `Gobo Rot`, and real OFL **Gobo Wheel** slot names/tooltips — automatically hidden on wash fixtures without a gobo wheel) directly into the selected Studio scene's FX block.
2. **Non-Destructive `Highlight` & Per-Fixture Convergence Aiming:** When targeting a Moving Head group, toggle **`Highlight`** ON and step through heads with **`←` / `→`**. TaktLight temporarily outputs an open white beam on the focused head (dimming unselected group heads while preserving `StageBounds` and without writing Dimmer/Color/Shutter into the scene or palette) so you can aim each head onto one physical spot (DJ booth, center stage, mirror ball) and save or **1-click `Update`** a single reusable `<PositionPalette>` (with `<FixtureOverride>` trims).
3. During a live show, open **`Live → Moving`** (shown automatically whenever moving-head fixtures or Position/Beam palettes are present) to ride temporary live 2D Pan/Tilt XY, Fan, and Beam busking overrides without dirtying `.takt.xml`, and click **Release** to hand control back to active scenes.
4. Click **+ Add Motion 2D FX** (or **Edit Motion 2D FX** when the selected scene already has one) to author `<Motion2D>` parameters (**Circle**, **Figure-8**, or **Lissajous**, beat rate, phase spread, pan/tilt amplitude, and `OrderRule` honoring custom Group fixture ordering) in the right **Scene Inspector**. While a `MOTION 2D` scene is selected, the XY Pad automatically overlays its live motion curve and syncs dragging, **Center**, and Position Palette chips directly to the scene's `Center Pan` / `Center Tilt`.

---

## Show Transfer, Backup and Venue Handoff

Choose the right persistence format depending on whether you are iterating locally or moving a show to a dedicated venue laptop:

* **Local Working File (`.takt.xml` via `Ctrl+S`):** Human-readable, git-friendly XML storing your entire show (including embedded custom OFL fixture profiles, universes, palettes, scenes, timelines, curves, zones, MIDI mappings, Hazer lanes, and Energy Profiles).
* **Self-Contained Venue Package (`.takt.zip` via `File → Export Bundle (.takt.zip)...`):** Packages `show.takt.xml`, referenced custom OFL `.json` profiles, deduplicated timeline audio tracks, and a SHA-256 `manifest.json` into a single verified archive. Import on Windows or Linux via **`File → Import Bundle (.takt.zip)...`** — zero manual audio or fixture path fixing required.
* **Automatic Crash Recovery:** Leave **`Settings → Project & Safety → Autosave`** enabled (`ON` by default). TaktLight writes `.autosave` snapshots every 20 edits or 60 seconds and prompts for one-click recovery if the machine loses power unexpectedly.
* **Relinking Moved Assets:** If you open a bare `.takt.xml` on another machine, TaktLight's **Missing Fixture** (with live 2,221-profile catalog search, JSON import, or clean instance removal) and **Missing Audio** (native folder scan by SHA-256 hash) dialogs recover missing assets cleanly.

---

## Live Console Authoring: Unified Priority, Color Mix, Cue Lists & Custom Tabs (Drop 12)

* **Unified `Priority (0–10)` & Pass 2 Override Tier (`8–10`):**
  * Every Scene and Live Fader shares a single **`Priority` (`0–10`, default `5`)** scale. Same-bank scenes of equal priority auto-release; higher-priority scenes overlay without releasing lower-priority scenes underneath.
  * Priorities **`8–10`** evaluate in **Pass 2** above `Color Mix`, Group Dimmers, and Audio-Mod (ideal for Front Key Wash `P8`, Blinder/Strobe `P9`, and Emergency House Full `P10`). Only `Grand Master`, `Blackout`, `Hazer Safety`, and `Channel Park` sit higher.
* **Live Color Mix (`var:main` & `var:accent`):**
  * Reference `"var:main"` or `"var:accent"` in scenes/FX to re-color effects dynamically from the **`Live → Color Mix`** tab, or tap the **`Group × Color Matrix`** for smooth LTP per-group color overrides (warm-white and dimmer-only fixtures are automatically protected).
* **Manual Cue List (`GO` Mode):**
  * In Studio, create a **`SEQUENCE`** scene and set Playback Mode to **`Manual Cue List (GO)`**, add optional per-step cue notes and **`Clear Color Mix overrides on GO`**, then drive smooth phase-preserving crossfades from **`Live → Cue List`** via **`Space`** (`GO`), **`BACK`**, MIDI, or OSC.
* **Custom Live Tabs & 1-Click `KEY` / `MIDI` Quick-Mapping:**
  * Click **`+`** in the Live header to build custom performance decks with flat grids or colored sections (`Edit Mode` is gated under FOH Lock), or right-click any pad on `Scenes` and choose **`Send to Tab`**.
  * Toggle **`KEY`** or **`MIDI`** directly in the Live or Studio header to map Scene Pads, Live Faders, `GO`/`BACK`, and Color Mix cells in one click (`Delete`/`Backspace` clears the selected key binding).
