# Starter Show Examples

TaktLight ships with curated `.takt.xml` starter projects under the repository's [`examples/`](https://github.com/nksb92/TaktLight/tree/main/examples) directory so you can explore every workspace immediately without physical DMX hardware or external audio files.

All curated starter shows use only the built-in **`standard/rlcv3.json`** OFL profile (in 1-segment 4-channel wash mode and 24-segment 73-channel pixel-bar mode) and load cleanly with zero missing-fixture or missing-audio prompts.

---

## Available Starter Shows

| File | Rig Layout | What It Showcases |
| :--- | :--- | :--- |
| **`starter_wash_rig.takt.xml`** | 8× 1-segment RGB+Dimmer washes (4 front truss + 4 back truss) | Clean first-time Quickstart show: OKLAB color palettes, static washes, gentle breathing dimmers, odd/even alternates, and a multi-step Scene Sequence. |
| **`pixel_bar_fx_showcase.takt.xml`** | 6× 24-segment vertical LED pixel bars (`144` pixels total) | 1D spatial ordering (`Linear`, `Center Out`, `Mirror`, `Odd/Even`), 1D Curve Oscillators, Step Chases, and 2D Spatial Matrix Shaders (`Linear Sweep`, `Radial Pulse`, `Angular Pinwheel`, `Plasma Noise`). |
| **`autopilot_club_rig.takt.xml`** | 4× 24-segment pixel bars + 4× wash spots + 2× strobe units (with explicit `FixtureRole` tags) | Zero-touch **Energy Auto-Pilot** ready rig with role-tagged Studio Banks (`Idle`, `Low`, `Medium`, `High`, `Color`) and two named `<EnergyProfile>` presets (`Club Electronic` and `Warm Lounge`). |
| **`timeline_automation_demo.takt.xml`** | 4× 24-segment pixel bars + 4× wash spots | Multi-track **Timeline** running without external audio files: `Color` underlay track, role-split `Effect` tracks, **Speed** & **Dimmer** keyframe automation curves (`linear`, `ease_in`, `ease_out`, `ease_in_out`, `bezier`), **A/B Loop Region**, and color-coded **Section Markers**. |
| **`moving_head_club_rig.takt.xml`** | 4× stage-bounded fixtures (`.takt.xml` v1.5) | Showcases `<PositionPalette>`, `<BeamPalette>`, mirrored `<StageBounds>` (`pan_invert` + safe pan/tilt limits), and procedural `<Motion2D>` (`Circle`, `Figure-8`, `Lissajous`) motion scenes. Swap in any custom Moving Head OFL profile built in **Fixtures** to drive real 16-bit Pan/Tilt and Beam optics immediately. |
| **`live_control_demo.takt.xml`** | 4× 24-segment pixel bars + 4× wash spots | Extended full-rig live busking & Auto Timeline demo bank (note: includes example song timelines referencing local MP3 tracks). |

---

## How to Open a Starter Show

1. Launch TaktLight.
2. Choose **File → Open Project...** (`Ctrl+O`).
3. Navigate to the `examples/` folder and select any `.takt.xml` file above.
4. Switch to **Studio** or **Live** in the bottom navigation dock and click scene pads — watch the **2D Stage Grid** and **DMX Monitor** animate immediately at `44.0 Hz`.
5. For `timeline_automation_demo.takt.xml`, expand the **Timeline** panel in Studio and press **Space** (Play) to watch the A/B loop region, section markers, and keyframed Speed/Dimmer ramps evaluate in real time.
