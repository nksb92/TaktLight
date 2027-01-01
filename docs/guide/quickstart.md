# Quickstart Guide

This walkthrough takes you from a fresh TaktLight launch to live Art-Net or sACN DMX output in five minutes. You can follow along either with physical Ethernet DMX hardware or completely offline using TaktLight's live 2D Stage Grid and DMX Monitor.

---

## 1. Install & Launch

* **Windows:** Run the NSIS installer (`TaktLight_<version>_x64-setup.exe`) or launch the standalone portable binary (`taktlight-app.exe`).
* **Linux:** Install the Debian/Ubuntu package (`sudo apt install ./taktlight-app_<version>_amd64.deb`) or mark the AppImage executable (`chmod +x TaktLight_<version>_amd64.AppImage && ./TaktLight_<version>_amd64.AppImage`).

On startup, TaktLight initializes the **44.0 Hz Rust DMX engine** and opens in **Offline Fallback** or **Auto** network mode depending on your connected adapters.

> **Interactive Getting Started Walkthrough:** On a fresh launch with `0` fixtures patched, TaktLight opens a non-blocking 5-step **Getting Started** checklist drawer (`Browse / Add Fixture` → `Patch & Network Output` → `Arrange 2D Stage & Groups` → `Build a Scene / FX in Studio` → `Perform in Live & Monitor DMX`) with clickable **Go there** workspace jumps, glowing spotlight highlights, and a 1-click **Load Starter Show** shortcut. You can dismiss it (with optional *"Don't show again"*) or reopen it anytime via **Help → Getting Started**.

> **Tip — Explore Without Hardware:** Open any curated demo project from `examples/` via **File → Open Project...** (`Ctrl+O`) — start with `examples/starter_wash_rig.takt.xml` or `examples/pixel_bar_fx_showcase.takt.xml`. See [Starter Show Examples](starter-shows.md).

---

## 2. Configure Network Output

Before sending DMX to physical lighting fixtures, confirm your Ethernet adapter and universe protocol:

1. In the **Top Status Bar**, open the **Network Adapter** dropdown (`Auto`, `Offline`, or a specific IPv4 NIC) and select the Ethernet interface connected to your Art-Net or sACN node.
2. Switch to the **Patch** view in the centered bottom navigation dock.
3. Click the **Universe 1** header (or **Configure Universe**) to choose your protocol:
   * **Art-Net v4 (`UDP 6454`):** Choose **Broadcast** (quick benchtop setup) or **Unicast** with your node's IPv4 address (recommended for venues). TaktLight Universe `1` defaults to Art-Net `Net 0 / SubNet 0 / Uni 0`.
   * **sACN / ANSI E1.31 (`UDP 5568`):** Choose **Multicast** (`239.255.0.1` for Universe `1`) or **Unicast** and set priority (default `100`).
   * **USB-DMX (Optional):** Choose **ENTTEC DMX USB Pro** (hardware-timed `44 Hz`, Port 1 or Mk2 Port 2) or **Open DMX / FTDI** (`~40 Hz`) and bind by USB serial number, OS port, or `Auto`. USB-DMX runs concurrently with Art-Net/sACN and continues transmitting even if Ethernet is set to **Offline Loopback**.
4. Verify the **Top Status Bar**:
   * **Output** is **ON** (green/active) when you are ready to transmit packets.
   * **Grand Master** is raised above `0%` (default `100%`).
   * **BLACKOUT** is disengaged.

For static IP instructions, firewall rules, and common node recipes, see [Hardware & Network Recipes](../howto/hardware-and-network.md).

---

## 3. Patch Fixtures from the Open Fixture Library (OFL)

TaktLight ships with the built-in **RLCV3** standard profile (`standard/rlcv3.json`, supporting 1-segment 4-channel wash mode up to 24-segment 73-channel pixel-tube mode) plus **5 first-party Generic static OFL profiles** (`Generic Dimmer 1ch`, `Generic RGB 3ch`, `Generic RGBW 4ch`, `Generic Dimmer+RGB 4ch`, `Generic Strobe 2ch`), and supports any valid Open Fixture Library `.json` profile.

> **Fastest First-Time Setup:** On an empty show, use the **Empty-Patch Quickstart Strip** at the top of **Patch** to quick-patch 4× Generic RGB / RGBW / Dimmer / Strobe fixtures or load any of the 5 curated Starter Shows offline in one click.

1. Switch to **Patch** (`Alt+2`) and search across **2,200+ bundled offline OFL & QLC+ profiles**, built-in **RLCV3** / **5 Generic** profiles, and your custom profiles directly in the left **Fixture Picker** (`All` | `★ Fav` | `In Show`). *(Need to create a custom profile or import a `.json` / `.qxf` / `.gdtf` file first? Open **Fixtures** (`Alt+1`) to inspect, import, or author it, then click **Patch in Show** or **Save & Patch** to jump straight back with that profile preselected.)*
2. Click any fixture in the left picker (or drag it straight onto any channel cell in the **512-channel grid**).
3. In the bottom **Patch Controls** footer, pick a **Mode** (for example, `1 Segment (RGB + Dimmer)` for 4-channel washes or `24 Segments (RGB + Dimmer)` for pixel bars), set **Name Prefix**, optional **Group**, **Qty** (e.g., `4`), **Universe** (`1`), and **Address** (`1`), then click **Patch Fixtures**. You can switch a patched fixture's **DMX Mode**, rename it, or move its address anytime in the right **Fixture Inspector**, export a **CSV / Printable PDF Patch Sheet** (`Export ▾`), and run **Rig Check** to step through every fixture (`←`/`→`, `Space` cycling White/Red/Green/Blue).
4. Optional: Click **Auto-Detect Categories** (or assign `Wash`, `Pixel Bar`, `Blinder`, or `Strobe` in the right **Fixture Inspector**) so Energy Auto-Pilot and Auto Timeline automatically tailor effects to each fixture type.
5. Benchtop test: Select a patched fixture and hold **Locate / Identify** (momentary by default; `Shift+Click` to latch with a Top Bar `LOCATE` warning badge) to drive that fixture to full white and confirm DMX addressing on the physical rig.

![Patch View — 512-Channel Universe Grid and Fixture Roles](../assets/screenshots/patch-view.png)

---

## 4. Arrange the 2D Stage Grid & Groups

TaktLight evaluates 1D ordering rules and 2D spatial shaders directly from each fixture's `(X, Y)` stage position.

1. Switch to **Studio** in the bottom navigation dock (or press `Alt+3`).
2. In the **2D View**, use the **Arrange** toolbar (`Line H`, `Line V`, `Arc / Circle`, `Grid`, `Distribute Evenly` — single-step Undo) or drag fixtures to match their physical layout on stage (scroll-wheel zoom, middle-drag / `Alt`-drag / `Space`-drag pan, and the orange outer rotation handle or footer `X`/`Y`/`R` inputs).
3. Click **Fit All** to frame your rig cleanly.
4. Click **Select** to open the fixture list and pixel pattern rail, select fixtures (or switch to **Cells** mode to pick individual pixels on a multi-cell bar), and click **`+`** on the **`GROUPS`** bar to save a named **Group** (such as `All Washes` or `All Tubes`) with your preferred 1D spatial order (`Linear`, `Center Out`, `Mirror`, or `Odd/Even`). Selecting a group dims non-members and shows a `GROUP` badge on the canvas (`Shift+Click` any group pill to select its fixtures).

---

## 5. Build a Palette, FX Block & Scene

1. In **Studio**, select a scene in **Bank 1** (or click **`+`** on a bank column to add a new scene) and choose its **Target** group or fixture at the top of the right-hand **FX Rack**.
2. Set base dimmer or static colors in **Scene Controls** (`DIMMER` → `MASTER` / `SEGMENT`, `COLOR` picker & favorites), or open **`+ Palette Builder`** to create reusable multi-stop **Color Palettes** interpolated in OKLAB.
3. Click one of the 4 unified effect tiles in the **FX Rack** to add an FX layer (use **`+`** at the bottom of the rack to stack multiple layers in one scene):
   * **`COLOR FX`** (`[2D Stage | 1D Order]` — `Linear Sweep`, `Radial Wave`, `Pinwheel`, `Plasma` with on-canvas gizmos, or 1D `Sinus`/`Triangle`/`Saw`/`Square`/`Pulse` waves),
   * **`DIMMER WAVE`** (`[2D Stage | 1D Order]` — 2D value maps or 1D dimmer curves),
   * **`STEP CHASER`** (pixel/fixture runners with Trait-Space **Chase Color** + optional **Background Color**), or
   * **`DIMMER STEP`** (stepped dimmer chasers).
4. Note: Dedicated color-only scenes leave dimmer channels untouched so they layer cleanly over separate dimmer banks. While a scene is playing (or when Studio **`BLIND`** preview is active), every major FX inspector (**Step Chaser**, **Step Phaser**, **AudioMeter**, **Strobe**, **Curve 1D**, and **Motion 2D**) displays a **live animated preview** synced directly to the Rust engine clock. If a playing Studio scene evaluates dark because Color or Dimmer is unset, Studio shows a quick-fix inline banner (`[+ Set White]` or `[+ Set Dimmer 100%]`) instead of faking preview output. Toggle **`BLIND`** in Studio to preview scenes locally without touching live DMX when `TX ON`.

![Studio Workspace — 2D Spatial Shader Gizmo and Scene Banks](../assets/screenshots/studio-workspace.png)

---

## 6. Trigger Your First Live Look

1. Switch to the **Live** tab in the bottom navigation dock (or trigger scenes directly from Studio).
2. Click your scene pad to fade it live — watch the **2D Stage Preview** animate in real time and open **Monitor** to inspect the exact 512-channel DMX bytes leaving the 44 Hz engine.
3. Align tempo to music:
   * Use **Tempo Tap** to detect BPM from taps, or switch to **Sync Tap** to lock downbeat phase without changing a fixed numeric BPM.
   * Try the global **Speed Master** (`0.25x`–`4x`, `Freeze`) or momentary **Flash / Strobe** buttons.
4. Try one-click **Energy Auto-Pilot**: click **`START`** in the **Live → Auto-Pilot** player dock to let live audio drive 4-tier automated scenes and palette rotations immediately.
5. Save your project with **File → Save** (`Ctrl+S`) as a `.takt.xml` file (or export a portable `.takt.zip` bundle via **File → Export Bundle (.takt.zip)...**).

![Live Control Console — Scene Pads, 2D Stage Preview, Tempo Tap and Energy Auto-Pilot](../assets/screenshots/live-control.png)

---

## Next Steps

* Learn every panel and shortcut in the **[Workspace Reference](workspaces.md)**.
* Connect Ethernet DMX nodes, USB-MIDI controllers, or system audio loopback with **[Hardware & Network Recipes](../howto/hardware-and-network.md)**.
* Generate an audio-synced timeline automatically with **[Show Programming Workflows](../howto/show-programming.md#auto-timeline-workflow)**.
* Automate TaktLight from Python, Companion, or an AI assistant via **[API, MCP & Automation Guides](../howto/api-and-mcp.md)**.
