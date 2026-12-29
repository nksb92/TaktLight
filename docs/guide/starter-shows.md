# Starter Show Examples

TaktLight ships with curated `.takt.xml` starter projects under the repository's [`examples/`](https://github.com/nksb92/TaktLight/tree/main/examples) directory so you can explore every workspace immediately without physical DMX hardware or external audio files.

All curated starter shows use only the built-in **`standard/rlcv3.json`** OFL profile (in 1-segment 4-channel wash mode and 24-segment 73-channel pixel-bar mode) and load cleanly with zero missing-fixture or missing-audio prompts.

---

## Available Starter Shows

| File | Rig Layout | What It Showcases |
| :--- | :--- | :--- |
| **`starter_wash_rig.takt.xml`** | 8× 1-segment RGB+Dimmer washes (4 front truss + 4 back truss) | Clean first-time Quickstart show: OKLAB color palettes, static washes, gentle breathing dimmers, odd/even alternates, keyboard bindings, and a multi-step Scene Sequence. |
| **`pixel_bar_fx_showcase.takt.xml`** | 6× 24-segment vertical LED pixel bars (`144` pixels total) | 1D spatial ordering (`Linear`, `Center Out`, `Mirror`, `Odd/Even`), partial-cell masking (`Upper Cells Only`), 1D Curve Oscillators, Step Chases, and 2D Spatial Matrix Shaders (`Linear Sweep`, `Radial Pulse`, `Angular Pinwheel`, `Plasma Noise`). |
| **`autopilot_club_rig.takt.xml`** | 4× 24-segment pixel bars + 4× wash spots + 2× strobe units (with explicit `FixtureRole` tags) | Zero-touch **Energy Auto-Pilot** ready rig with role-tagged Studio Banks (`Idle`, `Low`, `Medium`, `High`, `Color`) and two named `<EnergyProfile>` presets (`Club Electronic` and `Warm Lounge`). |
| **`timeline_automation_demo.takt.xml`** | 4× 24-segment pixel bars + 4× wash spots | Multi-track **Timeline** running without external audio files: `Color` underlay track, role-split `Effect` tracks, **Speed** & **Dimmer** keyframe automation curves (`linear`, `ease_in`, `ease_out`, `ease_in_out`, `bezier`), **A/B Loop Region**, and color-coded **Section Markers**. |
| **`moving_head_club_rig.takt.xml`** | 4× stage-bounded fixtures (`.takt.xml` v1.5) | Showcases `<PositionPalette>`, `<BeamPalette>`, mirrored `<StageBounds>` (`pan_invert` + safe pan/tilt limits), and procedural `<Motion2D>` (`Circle`, `Figure-8`, `Lissajous`) motion scenes. Swap in any custom Moving Head OFL profile built in **Fixtures** to drive real 16-bit Pan/Tilt and Beam optics immediately. |
| **`live_control_demo.takt.xml`** | 4× 24-segment pixel bars + 4× wash spots | Extended full-rig live busking & Auto Timeline demo bank (includes example song timelines referencing local MP3 tracks). |

---

## How to Open a Starter Show

* **One-Click Offline Quickstart (Recommended):** On an empty show in **Patch**, click any of the 5 starter show buttons directly in the **Empty-Patch Quickstart Strip** — no file dialog or internet required.
* **Via File Menu:** Choose **File → Open Project...** (`Ctrl+O`), navigate to the `examples/` folder, and select any `.takt.xml` file above.
* Switch to **Studio** (`Alt+2`) or **Live** (`Alt+3`) in the bottom navigation dock and click scene pads — watch the **2D Stage Grid** and **DMX Monitor** animate immediately at `44.0 Hz`.

---

## Guided Hands-On Walkthroughs

### 1. Learn Palettes, Banks & Sequences (`starter_wash_rig.takt.xml`)
1. Open `starter_wash_rig.takt.xml` and switch to **Studio**.
2. Trigger a scene in the `Colors` bank and a scene in a dimmer bank simultaneously to see **LTP** color + **HTP** dimmer layering live on the 2D Stage Grid.
3. Open **Palettes & Controls**, edit a stop in a Color Palette, and watch all referencing wash scenes update live in OKLAB.
4. Switch to **Live**, press **`T`** to tap tempo, and test the **Speed Master** (`0.5x`, `2x`, `Freeze`) on the looping Scene Sequence.

### 2. Explore 1D Ordering, Partial-Cell Masks & 2D Shaders (`pixel_bar_fx_showcase.takt.xml`)
1. Open `pixel_bar_fx_showcase.takt.xml` and zoom in on the **2D Stage Grid** (`Studio`) to inspect individual pixels across all 6 vertical 24-segment tubes.
2. Trigger the **2D Spatial Matrix Shader** scenes (`Linear Sweep`, `Radial Pulse`, `Angular Pinwheel`, `Plasma Noise`) and drag/rotate the on-canvas **Shader Gizmo** to watch the spatial pattern reshape in real time.
3. Compare the `Center Out`, `Mirror`, `Odd/Even`, and `Upper Cells Only` groups to see how group ordering and partial-cell masks transform identical oscillators.

### 3. Test Role-Aware Energy Auto-Pilot (`autopilot_club_rig.takt.xml`)
1. Open `autopilot_club_rig.takt.xml` and inspect **Patch** to see how `Wash`, `Pixel Bar`, and `Strobe` roles are assigned per fixture.
2. Switch to **Live → Audio**, enable **System Loopback** (Windows WASAPI or Linux PipeWire `*.monitor`), and play any song on your computer.
3. Click **`START`** in the **Live → Auto-Pilot** player dock and watch Auto-Pilot drive concurrent Wash, Pixel Bar, and Strobe lanes across `Low`, `Medium`, and `High` tiers.
4. Switch between the **`Club Electronic`** and **`Warm Lounge`** profiles in **Live → Auto-Pilot**, click **Next Color** to watch smooth OKLAB palette crossfades without resetting chase motion, and trigger any manual scene pad to experience **Soft Manual Override** (`AUTO · PAUSED`).

### 4. Inspect Keyframe Automation Curves & Loops (`timeline_automation_demo.takt.xml`)
1. Open `timeline_automation_demo.takt.xml` and expand the docked **Timeline** panel in Studio.
2. Press **`Space`** to play through the pre-configured **A/B Loop Region** (`I`/`O`) and jump between **Section Markers** using **`[`** and **`]`**.
3. Click any Effect clip and open the **Clip Automation Drawer** to inspect its **Speed** and **Dimmer** Bezier curves — scrub the playhead back and forth to see deterministic cumulative phase integration in action without phase reversal.
4. Try dragging a track's bottom border on the left header (`56–196 px`) and opening **Monitor** to see live DMX channel values and `44.0 Hz` frame timing.
