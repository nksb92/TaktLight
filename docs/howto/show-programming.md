# Show Programming Workflows

This guide covers practical workflows for building maintainable, expressive shows in TaktLight — from reusable OKLAB palettes and 2D spatial shaders to tuning Energy Auto-Pilot, generating Auto Timelines, and authoring custom OFL fixture profiles.

---

## Color and Dimmer Palettes

Instead of hardcoding RGB values inside every scene, build named **Color Palettes** (`<ColorPalette>`) and **Dimmer Palettes** (`<DimmerPalette>`) in **Studio → Palettes & Controls**.

* **OKLAB Perceptual Gradients:** TaktLight interpolates multi-stop color palettes in **OKLAB**, preventing muddy gray midpoints between complementary colors (for example, `#FF5500` Ember to `#2255AA` Cobalt stays vibrant across every pixel).
* **Live Propagation:** Updating a palette's color stops automatically updates every FX block, scene, and timeline clip referencing that palette — ideal when adapting a show to a client's brand colors before doors open.
* **Color Wheel Fixtures:** For fixtures with a physical DMX color wheel (`WheelSlot`), TaktLight matches the evaluated OKLAB color to the nearest physical wheel slot with hysteresis to prevent wheel chatter.

---

## Procedural FX

Every scene in TaktLight is composed of one or more **FX Blocks** (`<FxBlock>`) targeting a fixture or cell **Group**. Because TaktLight mixes in normalized linear float trait space (`f32`), you can cleanly layer color, dimmer, and strobe effects:

* **HTP (`Highest Takes Precedence`):** Default for dimmers — multiple active scenes never drag a bright fixture down.
* **LTP (`Latest Takes Precedence`):** Default for colors and base states — the most recently triggered scene crossfades smoothly over earlier colors.
* **Relative (`Add`):** Bipolar modulation layered on top of a base look.

### Choosing the Right Generator
| Generator | Best Used For | Key Parameters |
| :--- | :--- | :--- |
| **Static Trait** | Base washes, color beds, static fanning gradients | `palette_ref`, 1D `order` (`linear`, `center_out`, `mirror`, `odd_even`) |
| **1D Curve Oscillator** | Breathing washes, rhythmic pulses, beat-synced waves | `waveform` (`sine`, `triangle`, `saw`, `square`, `pulse`), `rate_beats` or `rate_hz`, `phase_spread_deg` (`0°–360°`), `duty` |
| **Step Chase** | Pixel runners, rhythmic fixture hops, bounce chases | `step_beats`, `one_way` vs. bounce, `active_ratio`, `fade` tail |
| **2D Spatial Matrix Shader** | Flowing patterns across multi-cell pixel bars & stage grids | `shader` (`linear_sweep`, `radial_wave`, `pinwheel`, `plasma`), `spatial_freq`, `direction_deg`, `transform` (`mirror_x`/`mirror_y`), and interactive canvas **Gizmo** |

> **Tip — 2D Shader Gizmos:** When a 2D Spatial Shader is selected in Studio, use the on-canvas bounding box gizmo to drag, rotate, scale, or click **Auto-Fit** so sweeps and radial waves align exactly with your stage truss geometry.

![2D Spatial Shader Gizmo and Multi-Stop Color Palette Controls](../assets/screenshots/studio-workspace.png)

---

## Scenes and Sequences

### Organizing Studio Banks
Group scenes into focused banks (for example: `Dimmer`, `Colors`, `Color FX`, `Dimmer FX`, `High FX`, `Spot Colors`, `Spot FX`):
* **Exclusive Banks:** Triggering a new scene in the same bank smoothly crossfades out the previous scene in that bank (ideal for switching colors or primary FX patterns).
* **Overlay Stacking:** Triggering scenes across *different* banks layers them together using HTP/LTP mixing (for example, keeping a `Colors` bank scene active underneath a `Dimmer FX` chase).

### Multi-Step Scene Sequences
Create a **Scene Sequence** to step automatically through existing scenes without building a full audio timeline:
* Choose **Loop**, **One-Shot**, or **Bounce** playback.
* Set per-step durations in **Beats** (locked to live BPM / Tap Tempo) or **Seconds** with smooth crossfades between steps.

---

## Energy Auto-Pilot

**Energy Auto-Pilot** classifies incoming live audio into four musical energy tiers — **`Silence`**, **`Low`**, **`Medium`**, and **`High`** — and drives beat-quantized scene and color-palette rotations automatically.

### How the 3-Tier Scene Resolver Works
1. **Tier 1 (Explicit Bank Roles — Recommended):** Tag your Studio Banks with Auto-Pilot roles (`Idle`, `Low`, `Medium`, `High`, `Color`) or curate explicit pools inside a named `<EnergyProfile>`.
2. **Tier 2 (Heuristic Classification):** If banks are untagged, TaktLight classifies existing scenes automatically from their intensity, rate, and FX complexity.
3. **Tier 3 (Zero-Config Procedural Fallback):** Even on a freshly patched rig with zero scenes, clicking **AUTO** in the Top Status Bar synthesizes clean procedural looks tailored to your patched fixture roles.

### Tuning Tips for Live Venues
* **Assign Fixture Roles in Patch:** Mark washes as `Wash`, LED bars/tubes as `Pixel Bar`, blinders as `Blinder`, and strobes as `Strobe` (or click **Auto-Detect Roles**). Auto-Pilot runs coordinated per-role lanes automatically.
* **Separate Color Banks from Motion Banks:** Place color-only scenes in a `Color`-tagged bank so Auto-Pilot can re-skin active FX with smooth OKLAB palette crossfades every 4–8 bars without resetting chase motion.
* **Auto vs. Fixed Rotation Pacing:** In **Tier Rules**, **FX Rotate** and **Color Rotate** each support **Auto** (default for `Low`/`Med`/`High`), **Hold** (default for `Idle`), or **Fixed** beat counts. In **Auto** mode, both Live Auto-Pilot and Auto Timeline automatically choose musical phrase lengths (`8–64` beats for FX, ~2× longer for Colors) adapted to energy tier, BPM, and musical texture — switch any field to **Fixed** whenever you want an exact beat interval.
* **Use Soft Manual Override:** Trigger any scene manually during an Auto-Pilot set to pause Auto-Pilot cleanly (`AUTO · PAUSED`); click the **AUTO** pill again to resume seamlessly on the next beat phrase.
* **Profile Presets:** Create distinct profiles (e.g., `Club Electronic` with fast high-tier chases + kick flash vs. `Warm Lounge` with gentle sine breathes and warm palettes) and switch between them live.

For full DSP details (AGC, spectral flux bands, hysteresis dwell), see [ENERGY_AUTOPILOT_SPEC.md](../ENERGY_AUTOPILOT_SPEC.md).

![Energy Auto-Pilot Panel Inside Live Control](../assets/screenshots/live-control.png)

---

## Auto Timeline Workflow

**Auto Timeline** turns an analyzed audio track into an editable multi-track lightshow in four steps:

1. **Drop Audio & Analyze:** Drag an audio file onto a Music track in Timeline, open the **Auto Timeline** panel, and click **Analyze**. TaktLight computes global p5/p95 energy normalization and overlays the energy polyline and 4-tier color ribbon on the waveform.
2. **Verify Beat Grid:** Play a bar or two and inspect the downbeat ticks:
   * Use **`×0.5`** / **`×2`** if tempo was detected at half-time or double-time (e.g., `174 BPM` vs `87 BPM`).
   * Use **`−1` / `+1 beat`** to align bar `1` to the musical downbeat, and **`−10` / `+10 ms`** for fine transient lock.
3. **Refine Structural Zones:** Pick **Electronic** or **Song / Band** vocabulary and click **Detect Zones**, or author zones manually on the always-visible `ENERGY` strip below the ruler across all 11 section categories (`Intro`, `Verse`, `Pre-Chorus`, `Chorus`, `Build`, `Fill / Riser`, `Drop`, `Breakdown`, `Bridge`, `Solo`, `Outro`):
   * Hover any 4-beat bar on the `ENERGY` strip and click **`+`** to create a new segment or punch a 4-beat fill/riser into an existing multi-bar zone, then choose its section and tier in the anchored Quick-Picker popover.
   * Drag left or right zone borders to resize free edges into empty space or move shared seams on the beat grid; deleting a zone preserves the gap (and works down to 0 zones).
   * Right-click a zone to **Split**, **Merge**, **Delete**, change **Section**, or override its **Energy Tier** (for example, forcing a quiet vocal intro to `Low` instead of `Silence`).
   * Drag the bottom edge of any track header on the left to adjust individual track heights (`56–196 px`; Music tracks default to `84 px` / `1.5x`), or double-click / right-click to reset.
4. **Generate & Iterate:**
   * Exclude `Silence` if you never want full blackout during quiet intros.
   * Set **Scope** to **A/B Loop Region** to iterate quickly on a single drop without touching the rest of the song.
   * Try different **Seed** numbers or **New Tracks (Take N)** mode to compare variations — every generation is a single atomic **Undo** (`Ctrl+Z`).
   * Fine-tune individual clips afterward using the **Speed** and **Dimmer** Keyframe Automation Drawer!

![Timeline Keyframe Automation Curves, Section Markers and A/B Loop Region](../assets/screenshots/timeline-automation.png)

---

## Custom OFL Fixtures

TaktLight natively loads **Open Fixture Library (OFL) `.json`** profiles and validates them offline against compile-time embedded OFL schemas.

### Creating or Importing a Profile
1. Open the **Fixtures** tab in the bottom navigation dock.
2. Click **New Fixture** (Visual Builder) or **Import OFL JSON...** to load a fixture downloaded from [open-fixture-library.org](https://open-fixture-library.org/).
3. Define:
   * **Available Channels:** Map each DMX channel to its OFL capability (`Intensity`, `ColorIntensity` for `Red`/`Green`/`Blue`/`White`/`Warm White`/`Cold White`, `ShutterStrobe`, `WheelSlot`, or `NoFunction`).
   * **16-Bit Fine Dimmer:** Add a `fineChannelAliases` entry (e.g., `Dimmer fine`) to enable smooth 16-bit dimming automatically.
   * **Multi-Cell Pixel Bars / Matrices:** Configure `matrix.pixelCount` (e.g., `[8, 1, 1]`), `pixelGroups`, and `templateChannels` (`Red $pixelKey`, `Green $pixelKey`, `Blue $pixelKey`) so TaktLight expands each pixel cell on the 2D Stage Grid.
   * **Modes:** List each DMX channel mode supported by your hardware (for example, `4-Channel RGBD` and `25-Channel 8-Segment`).
4. Click **Validate** to verify zero schema errors, then **Save** to store it under `fixtures/user/<slug>.json`.

![OFL Fixture Builder — Multi-Cell Pixel Layout and Schema Validation](../assets/screenshots/fixture-builder.png)

### Minimal Valid 4-Channel RGB + Dimmer Example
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

> **Portability Tip:** Whenever you save a `.takt.xml` project or export a **`.takt.zip` Show Bundle**, TaktLight automatically embeds custom user OFL fixture profiles used by your show so you can open the show on a venue laptop without manually copying fixture files.

---

## Moving Heads

TaktLight supports automated moving heads with **16-bit Pan/Tilt**, **Beam & Optical traits** (`Zoom`, `Focus`, `Iris`, `Frost`, `Gobo Wheel` + `Gobo Rotation`, `Prism` + `Prism Rotation`), **Extended Color Mixing** (`Amber`, `Lime`, `UV`, and subtractive `CMY`), **Virtual Dimmer**, per-fixture **Stage Bounds**, and procedural **2D Motion FX**.

### 1. Authoring or Importing a Moving Head OFL Profile
1. Open **Fixtures → New** and switch to **2. Channels**.
2. Choose **RGB Mixing** (with optional `+ Amber (A)`, `+ Lime (L)`, `+ UV` channels) or **CMY Subtractive** (for discharge moving heads).
3. Under **Moving Head Pan/Tilt & Beam Optics**, enable **Pan & Tilt**, **16-Bit Fine Pan/Tilt**, and any optical channels (`Zoom`, `Focus`, `Iris`, `Gobo Wheel + Rot`, `Prism + Rot`, `Frost`).
4. Save to your local user library and patch the fixtures in **Patch**. Fixtures without a hardware master dimmer channel automatically use TaktLight's **Virtual Dimmer** in Stage 4.

### 2. Calibrating Per-Fixture Stage Bounds (`<StageBounds>`)
1. Select any patched moving head in **Patch** to expand the **Stage Bounds (Pan / Tilt Limits)** inspector.
2. Enable **Pan Invert** on one side of a symmetrical rig for mirrored sweeps, **Tilt Invert** for inverted truss hangs, or **Pan/Tilt Swap** if mounted sideways.
3. Clamp **Pan Min / Max (`0–100%`)** and **Tilt Min / Max (`0–100%`)** so physical motor travel stays safely on stage and away from walls, ceilings, or audience blind spots. TaktLight applies `Swap → Invert → Min/Max Clamp` in `f64` precision before 16-bit coarse/fine quantization.

### 3. Live 2D XY Pad, Position/Beam Palettes & Motion FX
1. Open **Live → Moving Heads** and select a target (`All Fixtures`, a Group, or a single moving head).
2. Drag the **2D Pan / Tilt XY Pad** (or focus it and nudge with Arrow keys; hold `Shift` for 5% steps) and click **Save** under Position Palettes to store reusable `<PositionPalette>` presets. Click **Release** to hand control back to scenes.
3. Dial **Zoom**, **Focus**, **Iris**, **Frost**, **Prism**, **Prism Rot**, **Gobo Rot**, and **Gobo Wheel Slot** (`Open`, `G1..G6`) and save reusable `<BeamPalette>` presets.
4. Use **Motion FX Oscillator** to pick **Circle**, **Figure-8**, or **Lissajous** (`Ratio X` / `Ratio Y`), set beat rate, pan/tilt amplitude, and `0°–360°` phase spread across the group, and click **Create & Trigger Motion Scene** to save an undoable `<Motion2D>` scene directly into the `Motion` bank.
