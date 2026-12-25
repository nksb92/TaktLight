# TaktLight Starter Show Examples

Open any `.takt.xml` project below via **File → Open Project...** (`Ctrl+O`) to explore TaktLight without physical DMX hardware or external audio files.

| File | Fixtures | Highlights |
| :--- | :--- | :--- |
| [starter_wash_rig.takt.xml](./starter_wash_rig.takt.xml) | 8× 1-segment RGB+Dimmer washes | First-launch Quickstart rig: OKLAB color palettes, static washes, dimmers, keyboard shortcuts, and a looping Scene Sequence. |
| [pixel_bar_fx_showcase.takt.xml](./pixel_bar_fx_showcase.takt.xml) | 6× 24-segment vertical LED bars (`144` pixels) | 1D Curve Oscillators, Step Chases, partial-cell masking (`Upper Cells Only`), and 2D Spatial Matrix Shaders (`Linear Sweep`, `Radial Pulse`, `Pinwheel`, `Plasma`). |
| [autopilot_club_rig.takt.xml](./autopilot_club_rig.takt.xml) | 4× pixel bars + 4× washes + 2× strobes | Pre-tagged `FixtureRole` and Studio Bank energy tiers (`Idle`, `Low`, `Medium`, `High`, `Color`) plus two `<EnergyProfile>` presets (`Club Electronic`, `Warm Lounge`). |
| [timeline_automation_demo.takt.xml](./timeline_automation_demo.takt.xml) | 4× pixel bars + 4× washes | Self-contained multi-track Timeline (zero external audio files) demonstrating Color underlay, per-clip **Speed** & **Dimmer** keyframe curves (`linear`, `ease_in`, `ease_out`, `ease_in_out`, `bezier`), **A/B Loop Region**, and **Section Markers**. |
| [moving_head_club_rig.takt.xml](./moving_head_club_rig.takt.xml) | 4× stage-bounded fixtures (v1.5 schema) | Demonstrates `.takt.xml` v1.5 `<PositionPalette>`, `<BeamPalette>`, symmetrical mirrored `<StageBounds>` (`pan_invert` + safe `[10%..90%]` / `[15%..85%]` limits), and procedural `<Motion2D>` (`Circle`, `Figure-8`, `Lissajous`) scenes ready to pair with any Moving Head OFL profile authored in **Fixtures**. |
| [live_control_demo.takt.xml](./live_control_demo.takt.xml) | 4× pixel bars + 4× washes | Extended live busking & Auto Timeline reference bank (includes sample song timelines referencing local MP3 tracks). |

All curated starter shows use only the built-in `standard/rlcv3.json` profile and are automatically parsed, compiled, and evaluated in `cargo test -p taktlight-engine`.
