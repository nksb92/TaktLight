<p align="center" class="brand-wordmark">
  <img src="assets/brand/taktlight-wordmark-dark.svg" alt="TaktLight" width="380" class="brand-wordmark-dark">
  <img src="assets/brand/taktlight-wordmark-light.svg" alt="TaktLight" width="380" class="brand-wordmark-light">
</p>

# TaktLight Documentation

**TaktLight** (*Takt* = musical beat and deterministic clock cycle) is an offline-first, Ethernet-native DMX512 lighting controller and show designer built with **Tauri v2 (Rust + React/TypeScript)**.

All real-time DMX frame evaluation (`44.0 Hz`), OKLAB/linear-sRGB trait mixing, audio DSP, and Art-Net v4 / sACN network I/O run deterministically inside the pure-Rust engine with zero cloud dependencies.

![TaktLight Studio Workspace](assets/screenshots/studio-workspace.png)

---

## Start Here

| Guide | What You Will Learn |
| :--- | :--- |
| **[Quickstart Guide](guide/quickstart.md)** | First-launch walkthrough: Art-Net/sACN setup, patching OFL fixtures, 2D stage layout, and triggering your first live look. |
| **[Workspace Reference](guide/workspaces.md)** | Complete reference for every view: Top Bar, Patch, Studio & 2D Stage Grid, Live Control, Timeline, Auto Timeline, Fixture Builder, DMX Monitor, and Automation Settings. |
| **[Starter Show Examples](guide/starter-shows.md)** | Ready-to-run `.takt.xml` projects in `examples/` for static washes, 24-segment pixel bars, Energy Auto-Pilot, and keyframed timelines. |

---

## Task-Oriented How-To Guides

| Guide | Topics Covered |
| :--- | :--- |
| **[Hardware & Network Recipes](howto/hardware-and-network.md)** | Pre-show rig check, Art-Net v4 unicast/broadcast & RDM, sACN multicast/unicast, Art-Net/sACN DMX Input & `HTP`/`LTP` merge, native UDP OSC In/Out, direct Elgato Stream Deck USB, optional USB-DMX (ENTTEC Pro / Mk2 & Open DMX), static IPs (Windows & Linux), USB-MIDI presets/banking/soft-takeover, Hazer safety lanes, WASAPI & PipeWire/PulseAudio loopback, and external sync. |
| **[Show Programming Workflows](howto/show-programming.md)** | Referenceable OKLAB/Position/Beam palettes, fixture & partial-cell grouping, 1D/2D procedural FX & shader gizmos, Moving Heads (16-bit Pan/Tilt, XY Pad, Beam/Optics, Stage Bounds, Motion2D), Unified `Priority (0–10)` Pass 2 Overrides, `Live Color Mix`, `Manual Cue List (GO)`, Custom Live Tabs, Pop-Out Windows, Energy Auto-Pilot tuning, multi-track keyframe timelines, Auto Timeline refinement, custom OFL `.json` authoring, and `.takt.zip` venue handoff. |
| **[API, MCP & Automation Guides](howto/api-and-mcp.md)** | Opt-in localhost HTTP REST & WebSocket API, Tablet/Phone Touch Web Remote (`/remote`) with opt-in LAN auth & offline QR code, OpenAPI 3.1 explorer, `curl` / Python / Bitfocus Companion examples, 55 MCP tools & 8 `taktlight://` resources, Claude/Cursor/Antigravity setup, AI show-authoring workflow, and venue network security. |
| **[Troubleshooting & FAQ](howto/troubleshooting.md)** | Diagnostic checklists for no DMX output, OS firewalls (UDP `6454`/`5568`), 0-based vs. 1-based universes, beat-grid alignment, audio loopback, missing-asset recovery, and FAQ. |

---

## Technical Specifications & Project Docs

* **[Feature Overview](FEATURES.md)** — Complete inventory of implemented engine, UI, Live Control, Timeline, and automation capabilities.
* **[Architecture](ARCHITECTURE.md)** — 4-stage `44 Hz` Rust pipeline, `.takt.xml` schema, OFL compilation, and thread boundaries.
* **[Energy Auto-Pilot Specification](ENERGY_AUTOPILOT_SPEC.md)** — DSP energy estimation, AGC, hysteresis, and 3-tier automated scene/palette selection.
* **[Feature Roadmap](ROADMAP.md)** — Completed drops (Drops 1–6, 8–12) and planned milestones (Drops 13–17).
