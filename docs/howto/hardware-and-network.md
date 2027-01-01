# Hardware & Network Recipes

This guide provides step-by-step recipes and pre-show checklists for connecting TaktLight to Ethernet DMX nodes (**Art-Net v4** and **sACN**), running optional **USB-DMX** dongles concurrently, configuring static IPv4 interfaces on Windows and Linux, calibrating physical fixtures, mapping **USB-MIDI** controllers, operating **Hazer / Fogger Safety Lanes**, routing system audio loopback, and locking to external clocks.

---

## Pre-Show Bench and Venue Check

Run this 5-minute physical rig checklist before doors open whenever setting up on a new stage or venue network:

1. **Select Your Dedicated Lighting NIC:** In the **Top Status Bar**, switch **Network Adapter** from `Auto` to your wired Ethernet lighting interface so Art-Net/sACN packets never route onto venue Wi-Fi.
2. **Verify Node Discovery & Output Power:** Toggle **Output** (`TX ON`) and open **Monitor**. Confirm your Art-Net nodes appear under **Discovered Art-Net Nodes** (`NODES: N` in the top pill) and verify zero `NET ERR` / `USB ERR` banners.
3. **Verify `44.0 Hz` Real-Time Stability:** Glance at the **Frame Timing Jitter Histogram** in **Monitor** (`p99 < 500 µs`, `0` dropped frames).
4. **Export Your DMX Patch Sheet & Run the 60-Second Rig Check:**
   * Click **CSV** or **Print / PDF** in **Patch** to hand your stage crew a formatted DMX address table (`Universe`, `Address`, `Channels`, `Name`, `Mode`, `Role`).
   * Click **Rig Check** in **Patch** to step sequentially through every patched fixture (`←` / `→`), pressing **`Space`** to cycle `White / Red / Green / Blue` and marking each fixture **Pass** or **Issue** (closing Rig Check automatically clears Locate & Quick-Color overrides).
   * For ad-hoc single-fixture checks, hold **Locate / Identify** (momentary by default; `Shift+Click` to latch with a Top Bar `LOCATE` badge).
5. **Calibrate Fixture Curves & RGBW Extraction (Patch):**
   * **Low-End Flicker?** Raise `min_dimmer_dmx` (e.g., `3`–`6`) so smooth fades skip cheap LED PWM steps while exact `0.0` still snaps cleanly to DMX `0`.
   * **Harsh Mid-Fade Jump?** Adjust perceptual **Gamma ($\gamma$)** (default `2.2`; try `2.4`–`2.8` on high-output LED pars).
   * **RGBW / RGBWW Fixtures:** Choose **RGBW White Extraction** mode (`Off`, `Replace`, or `Add`) and tune **`White Gain`** so neutral/pastel OKLAB colors look crisp instead of desaturated or overly cold.
6. **Park House or Work Lights (Optional):** If stage work lights or venue house dimmers share a DMX universe with your show rig, lock their channels in **Monitor → Channel Park** so **BLACKOUT** and **Grand Master** never plunge the room into darkness during load-in. Clear parked channels with **Clear All Parked** before showtime.

---

## Art-Net Setup

TaktLight speaks **Art-Net v4** over **UDP port `6454`** (`ArtDmx`, `ArtSync`, and `ArtPoll`/`ArtPollReply`).

### Broadcast vs. Unicast
* **Broadcast (`mode="broadcast"`):** Fastest for a dedicated benchtop switch with 1–2 universes. Sends `ArtDmx` to the interface's subnet broadcast address (e.g., `2.255.255.255` or `192.168.1.255`). Avoid broadcast on shared Wi-Fi or large multi-universe networks.
* **Unicast (`mode="unicast"`):** Recommended for venues and multi-universe rigs. Sends packets directly to each node's IPv4 address (e.g., `2.0.0.10` or `192.168.1.50`), minimizing switch load while still sending unicast-aware `ArtSync` packets so multi-universe pixel arrays latch together without tearing.

### Universe Addressing (0-Based Art-Net vs. 1-Based TaktLight)
Art-Net ports use 0-based `Net (0..127)`, `SubNet (0..15)`, and `Universe (0..15)`. TaktLight numbers its internal universes starting at **Universe 1**:

| TaktLight Universe | Default Art-Net Address |
| :--- | :--- |
| Universe `1` | `Net 0`, `SubNet 0`, `Uni 0` |
| Universe `2` | `Net 0`, `SubNet 0`, `Uni 1` |
| Universe `16` | `Net 0`, `SubNet 0`, `Uni 15` |
| Universe `17` | `Net 0`, `SubNet 1`, `Uni 0` |

### Step-by-Step Setup
1. Connect your laptop's Ethernet port (or USB-C Ethernet adapter) to your Art-Net node or unmanaged lighting switch.
2. Assign a static IP in the same subnet as your node (see [Static IP Configuration](#static-ip-configuration)).
3. In TaktLight's **Top Status Bar**, select your Ethernet NIC in the **Network Adapter** dropdown (avoid `Auto` if Wi-Fi is also active on the same machine).
4. In **Patch**, configure Universe `1` to **Art-Net**, pick **Unicast** (with your node's IP) or **Broadcast**, and verify `Net / SubNet / Uni` match the node's DMX output port settings.
5. Enable **Output** in the Top Status Bar and confirm your node appears under **Monitor → Discovered Art-Net Nodes** (`NODES: 1` in the top pill).

---

## sACN Setup

TaktLight speaks **sACN / ANSI E1.31** over **UDP port `5568`** with configurable universe priority (`0–200`, default `100`) and non-blocking 3-packet `Stream_Terminated` cleanup when output stops.

### Multicast vs. Unicast
* **Multicast (`mode="multicast"`):** Standard sACN deployment. TaktLight streams Universe `N` to multicast IP `239.255.(N >> 8).(N & 0xFF)` (Universe `1` → `239.255.0.1`, Universe `2` → `239.255.0.2`). On managed switches with many universes, enable **IGMP Snooping** and an **IGMP Querier** so nodes receive only their subscribed universes.
* **Unicast (`mode="unicast"`):** Useful when crossing routers or troubleshooting switches without IGMP support; enter the node's IPv4 address directly.

### Step-by-Step Setup
1. In **Patch**, select the universe header and set protocol to **sACN**.
2. Set the 1-based **sACN Universe** (`1–63999`, matching your node's sACN universe configuration) and **Priority** (`100` standard; raise above another console's priority to take precedence, or set lower when acting as a backup).
3. Select your dedicated Ethernet interface in the **Top Status Bar** so multicast joins bind to the lighting NIC instead of Wi-Fi.

---

## Multi-Protocol Hybrid Rigs

TaktLight configures output protocols **per universe (`U1`–`U64`)**, allowing you to mix Ethernet and USB hardware seamlessly in one show:

* **Example Hybrid Rig:**
  * **`U1` + `U2` → Art-Net Unicast (`2.0.0.10`):** Main stage LED pixel bars over a 2-port Ethernet node.
  * **`U3` → sACN Multicast (`sACN U3`, Priority `120`):** Venue house truss washes tapped into the house sACN switch.
  * **`U4` → USB-DMX (`ENTTEC DMX USB Pro`, Serial `EN123456`):** Dedicated front-of-house floor washes or atmospheric hazer run directly from the booth.
* **Cross-Universe Rollover Caution:** When batch-patching multi-cell pixel bars near channel `512`, TaktLight warns you if a fixture would split across two universes using different protocols (for example, `U2` Art-Net into `U3` sACN or USB-DMX). Set rollover to **Move Whole Fixture** to keep each fixture cleanly on a single hardware interface.

---

## Static IP Configuration

Most Art-Net nodes ship on `2.x.x.x / 255.0.0.0`, `10.x.x.x / 255.0.0.0`, or `192.168.1.x / 255.255.255.0`. Always configure your laptop's lighting Ethernet NIC with a matching static IP and **leave the Default Gateway blank** so internet traffic continues routing over Wi-Fi if needed.

### Windows 10 / 11
1. Open **Settings → Network & internet → Ethernet** (or press `Win+R`, run `ncpa.cpl`, right-click your Ethernet adapter → **Properties → Internet Protocol Version 4 (TCP/IPv4)**).
2. Select **Use the following IP address**:
   * **IP address:** `2.0.0.1` (for a `2.x.x.x` Art-Net node, or `10.0.0.1` / `192.168.1.10`)
   * **Subnet mask:** `255.0.0.0` (for `2.x.x.x` / `10.x.x.x`) or `255.255.255.0` (for `192.168.1.x`)
   * **Default gateway:** *(leave empty)*
3. Click **OK** and verify in PowerShell with `ipconfig`.

### Linux (NetworkManager / `nmcli`)
Create a dedicated static lighting profile (replace `eth0` with your interface name from `ip -br link`):

```bash
nmcli connection add type ethernet ifname eth0 con-name lighting-dmx \
  ipv4.method manual ipv4.addresses 2.0.0.1/8 ipv4.never-default yes
nmcli connection up lighting-dmx
```

For a `192.168.1.x` sACN/Art-Net network, replace `2.0.0.1/8` with `192.168.1.10/24`. Setting `ipv4.never-default yes` ensures Linux never tries to send default internet traffic down the lighting NIC.

---

## Ethernet DMX Nodes

| Node Family | Typical Factory IP | Protocol & Universe Notes |
| :--- | :--- | :--- |
| **ENTTEC ODE Mk3 / Storm** | `192.168.0.10` or DHCP | Supports Art-Net v4 and sACN. Verify port 1 is set to `Art-Net Net 0 / Sub 0 / Uni 0` (TaktLight `U1`) or `sACN U1`. |
| **Chauvet Net-X II** | `2.x.x.x` or `192.168.x.x` | Supports Art-Net and sACN per XLR port. Prefer **Unicast Art-Net** or **Multicast sACN** when driving 4+ ports. |
| **Showtec NET-2 / NET-8** | `2.x.x.x / 255.0.0.0` | Set laptop NIC to `2.0.0.1 / 255.0.0.0`. Note that Port A = Art-Net Universe `0` (= TaktLight Universe `1`). |
| **PKnight / Generic Art-Net Nodes** | `2.x.x.x` or `192.168.1.x` | Confirm node mode is **Art-Net → DMX** (Output, not Input). If the node does not respond to `ArtPoll`, set TaktLight Universe `1` to **Unicast** pointing at the node's IP. |

---

## MIDI Controllers

TaktLight uses **`midir`** for zero-driver USB-MIDI input and outgoing LED feedback.

### Connecting & Mapping via MIDI Learn
1. Plug in your USB-MIDI controller (e.g., **Akai APC Mini (mk1)**, **Akai APC Mini mk2**, **Novation Launchpad**, **Korg nanoKONTROL2**, **Behringer X-Touch Mini**) before or while TaktLight is running.
2. Open **Live → MIDI**.
3. Click **Refresh** if the controller was plugged in after launch, then select its **Input Port** (and **Output Port** for LED feedback).
4. Click **Learn** next to any bindable target:
   * **Global Controls:** `Grand Master`, `Blackout`, `Tap / Sync`, `Flash / Strobe`, `Speed Master`, `Speed Freeze`, `MIDI Bank Prev`, `MIDI Bank Next`.
   * **Busking & Scenes:** `Group Dimmer`, `Scene Trigger`.
   * **Energy Auto-Pilot:** `Auto-Pilot Toggle`, `Lock Tier`, `Next Scene`, `Next Color`.
   * **Atmospheric Safety:** `Hazer Arm`, `Hazer Burst`, `Hazer Output`, `Hazer E-Stop`.
5. Move a fader, turn a knob, or press a pad on your hardware controller. TaktLight records the MIDI channel, message type (`CC` or `Note`), and control number inside `.takt.xml` (`<MidiMappings>`).
6. With an **Output Port** connected, TaktLight sends Note/CC feedback back to your controller so active scenes, Blackout, armed hazers, and Auto-Pilot pads stay illuminated in sync with the engine.

### MIDI Presets, Banking, and Soft-Takeover
1. **One-Click Controller Presets:** In **Live → MIDI**, pick a built-in hardware template (**Akai APC Mini (mk1)**, **Akai APC Mini mk2** with `0x96` full-brightness RGB LEDs, **Novation Launchpad** with automatic Programmer-Mode SysEx initialization on output connect, or **Behringer X-Touch Mini**) and click **Apply Preset**. TaktLight maps your show's current scenes, fixture groups, transport buttons, Auto-Pilot controls, and first Hazer lane across **Banks 1–2** in one undoable transaction (`Ctrl+Z`), illuminating mapped pads in their `Idle` standby color and clearing stale LEDs automatically on bank switch, disconnect, or shutdown.
2. **Multi-Bank Pages (`Bank 1–8`):** Switch pages with the `Bank 1–8` buttons, keys `1`–`8` (when the MIDI tab is open), or bound hardware `MIDI Bank Prev` / `MIDI Bank Next` pads.
   * **Global vs. Banked Bindings:** Leave safety controls (`Grand Master`, `Blackout`, `Tap / Sync`, `Hazer E-Stop`) unbanked (global) so they always work regardless of which page is selected, while putting different scene sets and group faders on `Bank 1`, `Bank 2`, etc.
3. **Fader Pickup / Soft-Takeover:** Leave **Pickup: ON** enabled when using non-motorized faders. After switching MIDI banks or adjusting a slider in the UI, moving a physical fader will **not** jump DMX levels until the physical knob/fader crosses or reaches the current software value (indicated by the `Pickup ↑/↓` badge). Toggle **Pickup: OFF** only if you use motorized faders.

---

## Hazer and Fogger Safety Lanes

Atmospheric units (hazers, foggers, CO₂ jets) require stricter guardrails than LED lighting fixtures. Open **Live → Atmo** to configure dedicated `<HazerLanes>` in `.takt.xml`:

### Step-by-Step Safe Hazer Setup
1. **Reserve Dedicated High DMX Channels:** Address your hazer/fogger at the top of a universe (for example, channel `500` for Output and `501` for Fan) well away from patched lighting fixtures so accidental fixture rollovers never touch it.
2. **Create a Hazer Lane (`Live → Atmo`):** Select a patched atmospheric unit from **Link Patched Fixture** to auto-fill Name, Universe, Output Channel, and Fan Channel (or enter them manually), then set **`Max DMX`** ceiling (for example, `220` instead of `255` in venues with optical smoke detectors) and **`Max Burst`** limit (`1–60 s`, e.g., `8 s`).
3. **Explicit Arming Interlock (`SAFE` / `ARMED`):** Every lane boots **`SAFE` (disarmed)** and forces DMX `0` on both Output and Fan channels regardless of slider position or MIDI/API burst commands. Click **`ARMED`** explicitly only when the stage is clear and ready for haze.
4. **Fire Bounded Bursts Safely:** Clicking **`BURST`** (or triggering via MIDI/REST) runs a deterministic countdown timer inside the `44.0 Hz` Rust loop clamped to `max_burst_sec` — even if the UI freezes or a MIDI controller disconnects mid-press, the engine cuts haze output automatically when the timer expires.
5. **Blackout, Grand Master & Auto-Pilot Immunity:** Armed hazer lanes are evaluated in Stage 4.5 after lighting mixing so toggling **BLACKOUT**, pulling **Grand Master** to `0%`, firing **Flash/Strobe**, or running **Energy Auto-Pilot** never kills or surges atmospheric machines. Only **`E-STOP ALL`**, disarming the lane, or manual **Channel Park** in DMX Monitor overrides the lane.

---

## Audio Loopback

Live audio-reactive mode and **Energy Auto-Pilot** can listen to a microphone/line-in interface or directly capture music playing out of your computer (DJ software, browser, DAW, or media player) via loopback.

### Windows (WASAPI Loopback)
1. Open **Settings (`Ctrl+,`) → Live Audio** (or use the quick Audio drawer on the **Live → Auto-Pilot** dock).
2. Toggle **System Loopback** on and choose your playback device (for example, `Speakers (Realtek Audio) [Loopback]` or your DJ audio interface output).
3. Leave **Auto-Gain (AGC)** enabled for consistent energy classification across loud and quiet tracks (rolling `12 s` normalization with digital-silence guard).
4. Play music and confirm the 4-band level meters (`Sub`, `Low-Mid`, `Mid`, `High`) and BPM confidence indicator respond smoothly.
5. Optional: Expand **Advanced Tuning** only if you want to adjust `Reaction` speed or `Phase Lead` to compensate for PA/DSP latency.

### Linux (PipeWire / PulseAudio)
Because raw Linux ALSA does not expose output sinks as loopback inputs automatically, TaktLight scans PipeWire/PulseAudio monitor sources (`*.monitor`) via `pactl`:

1. Open **Settings (`Ctrl+,`) → Live Audio** (or the **Live → Auto-Pilot** quick Audio drawer) and select **System Default Output [Loopback]** or a specific `*.monitor` device.
2. If you want to route a specific application (such as Mixxx, Rekordbox via Wine, or Spotify) instead of the whole desktop output, open **`pavucontrol`** (Recording tab) or **`qpwgraph`** and connect the desired sink's `monitor` output to TaktLight's capture stream.
3. On minimal ALSA-only setups without PipeWire/PulseAudio, load the kernel loopback module (`sudo modprobe snd-aloop`) and select the `Loopback` capture device.

---

## External Sync

Open **Live → Sync** to lock TaktLight's live tempo or timeline playhead to external show equipment:

| Source | What It Locks | Setup Recipe |
| :--- | :--- | :--- |
| **Ableton Link** | BPM & Beat Phase | Pure-Rust UDP multicast (`224.76.78.75:20808`). Connect TaktLight and your DAW/DJ app (Ableton Live, Traktor, Serato, Rekordbox, VirtualDJ) to the same LAN/Wi-Fi subnet, allow UDP `20808` in your OS firewall, and enable **Ableton Link** in **Live → Sync**. Beat phase stays phase-locked automatically across tempo nudges. |
| **MIDI Clock (`24 PPQN`)** | BPM & Beat Clock | Connect your drum machine, hardware synth, DAW, or DJ mixer via USB-MIDI (or virtual MIDI loopback), select its port under **Live → MIDI**, and enable **MIDI Clock** sync under **Live → Sync** to lock TaktLight to incoming `0xF8` ticks. |
| **Art-Net Timecode (`ArtTimeCode`)** | Timeline Playhead (SMPTE) | Route your external SMPTE/Art-Net timecode generator (`24` / `25` / `29.97 DF` / `30 fps`) to your selected lighting NIC on UDP `6454`, open your target timeline, and enable **Art-Net Timecode** under **Live → Sync** so the active timeline playhead slaves directly to incoming timecode. |

---

## USB-DMX Output (ENTTEC Pro and Open DMX)

TaktLight supports optional native USB-DMX output alongside concurrent Art-Net v4 and sACN universes. You can assign any universe (`U1`–`U64`) in **Patch** to **USB-DMX** while other universes continue streaming over Ethernet — or run purely on USB-DMX with Ethernet set to **Offline Loopback**.

### Supported Interfaces & Timing Modes

| Interface Profile | Hardware Examples | Frame Timing | Multi-Universe Notes |
| :--- | :--- | :--- | :--- |
| **ENTTEC DMX USB Pro** (`enttec_pro`) | ENTTEC DMX USB Pro, ENTTEC DMX USB Pro Mk2, DMXking ultraDMX | **Hardware-timed `44 Hz`** (buffered in widget MCU via `0x7E` / `0x06` framing) | Supports **Port 1** (`Label 0x06`) and **Port 2 (Mk2)** (`Label 0xCA`) over a single physical USB port. Recommended for rock-solid live shows. |
| **Open DMX / FTDI** (`open_dmx`) | ENTTEC Open DMX USB, generic FTDI FT232R / CH340 / CP210x RS-485 dongles | **Host-timed `~40 Hz`** (`250,000` baud `8N2`, `120 µs` BREAK + `20 µs` MAB on a dedicated worker thread) | Single universe per dongle. Because the widget has no internal microcontroller buffer, TaktLight isolates serial writes off the `44 Hz` engine thread using a drop-oldest latest-frame slot. |

### Per-Universe Routing & Portable Device Matching

1. Open **Patch**, click the universe protocol badge (`ARTNET` / `SACN` / `USB-DMX`), and select **USB-DMX**.
2. Choose **Interface** (`ENTTEC DMX USB Pro` or `Open DMX / FTDI`) and **Device**:
   * **Auto (Preferred / First Available):** Binds to your machine-local preferred adapter (configurable from the top-bar `USB` badge) or the first discovered USB-DMX dongle. Ideal for portable shows moved between laptops.
   * **Specific Adapter (by USB Serial Number):** FTDI/ENTTEC EEPROM serial numbers (e.g. `EN123456`) survive Windows `COMx` renumbering and cross-OS Windows ↔ Linux transfers.
   * **Specific OS Port Hint (`COM4`, `/dev/ttyUSB0`):** Fallback for unserialized CH340/CP210x clones.
3. For 2-port **ENTTEC DMX USB Pro Mk2** interfaces, assign Universe 1 to **Port 1** and Universe 2 to **Port 2 (Mk2)** on the same device.

### OS Driver & Permission Setup

* **Windows:** Install the official **FTDI VCP (Virtual COM Port)** driver if Windows does not automatically expose the dongle as a `COMx` port in Device Manager. Close other DMX apps (QLC+, ENTTEC PRO-Manager) before opening the port in TaktLight.
* **Linux:** No extra `libudev` system package is required. Ensure your user has read/write access to `/dev/ttyUSB*` or `/dev/ttyACM*`:
  ```bash
  # Debian / Ubuntu / Fedora:
  sudo usermod -aG dialout "$USER"
  # Arch / Manjaro:
  sudo usermod -aG uucp "$USER"
  ```
  Log out and back in for the new group membership to take effect.
* **Hot-Plug & Offline Independence:** TaktLight scans for USB-DMX adapters every `2 s` in the background. Unplugging a cable immediately drops the OS handle and switches the badge to `USB WAIT` (`Reconnecting`), then automatically resumes DMX transmission when plugged back in. Toggling the top-bar **Power** button (`TX OFF`) pauses both Ethernet and USB-DMX output cleanly.

---

## Art-Net RDM

TaktLight supports **Art-Net 4 RDM** (`ArtTodRequest` `0x8000`, `ArtTodData` `0x8100`, and `ArtRdm` `0x8300` carrying ANSI E1.20 RDM payloads) directly on `UDP 6454`, allowing you to discover and remotely configure RDM-capable moving heads and fixtures behind compatible Art-Net Ethernet nodes without climbing trusses.

### Discovering RDM Fixtures
1. Ensure your Ethernet adapter is selected in the Top Status Bar and your Art-Net node has **RDM enabled** on its DMX output ports.
2. Open **Patch** (`Alt+2`) in the bottom navigation dock and click **`RDM`** in the Patch header bar to open the **Art-Net RDM Discovery** modal.
3. Click **Discover RDM**. TaktLight broadcasts `ArtTodRequest` to online Art-Net nodes and automatically polls discovered responder UIDs (`MMMM:DDDDDDDD`) for `DEVICE_INFO`, `DMX_PERSONALITY_DESCRIPTION`, `DEVICE_MODEL_DESCRIPTION`, `MANUFACTURER_LABEL`, and `DEVICE_LABEL` (rate-limited to 4 RDM packets per 44 Hz tick so DMX output timing is never disturbed).

### Remote Addressing, Personality & Identify
* **DMX Start Address (`1–512`):** Edit the address box for any responder row and click **Set** to transmit an RDM `SET_COMMAND` (`PID 0x00F0`).
* **Operating Mode / Personality:** Select a personality from the **Operating Mode** dropdown to send `SET_COMMAND` (`PID 0x00E0`) and switch channel footprint remotely.
* **Identify Device:** Click **Identify** to toggle the fixture's physical beacon/locate mode (`PID 0x1000`) while verifying truss positions.
* **RDM Hardware Requirements:** Every splitter/optocoupler between your Art-Net node and fixtures must be **RDM-bidirectional**; standard unidirectional DMX splitters drop RDM responses.

---

## External Control: Stream Deck USB, UDP OSC & DMX Input Merge (Drop 12)

Configure all external control bridges in **Settings (`Ctrl+,`) → External Control** (persisted per machine in `live_io_config.json` without dirtying `.takt.xml`).

### 1. Direct Elgato Stream Deck USB
TaktLight includes a zero-C-dependency native USB HID driver (`protocol/streamdeck.rs`) supporting **Stream Deck Mini**, **Original**, **MK.2**, **XL**, and **Stream Deck+** (including rotary dial rotate/press for Grand Master, BPM, Live Faders, Blackout, Tap Tempo, and Cue GO/BACK) with no Bitfocus Companion middleman required.
* **Linux udev Permissions (`/dev/hidraw*`):** Grant non-root HID access to Elgato VID `0x0FD9`:
  ```bash
  echo 'SUBSYSTEM=="hidraw", ATTRS{idVendor}=="0fd9", MODE="0666", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/50-elgato-streamdeck.rules
  sudo udevadm control --reload-rules && sudo udevadm trigger
  ```

### 2. Native UDP OSC In / Out (`UDP 9000` / `9001`)
Enable **UDP OSC In / Out** for TouchOSC, Lemur, Bitfocus Companion, DAWs, and VJ software (Resolume / TouchDesigner). Both single OSC messages and `#bundle` packets are supported:
* `/taktlight/gm` (`float 0..1`) — Grand Master
* `/taktlight/blackout` (`0|1`) — Blackout
* `/taktlight/tap` (`1`) / `/taktlight/bpm` (`float 20..300`) — Tap Tempo / BPM
* `/taktlight/autopilot` (`0|1`) / `/taktlight/flash` (`0|1`) — Energy Auto-Pilot / Flash
* `/taktlight/scene/<scene_id>` (`1` trigger, `0` release) — Scene trigger/release
* `/taktlight/fader/<fader_id>` (`float 0..1`) — Live Fader level (`0.0` releases Raw DMX / Scene faders)
* `/taktlight/cue/go`, `/taktlight/cue/back`, `/taktlight/cue/stop` — Manual Cue List transport
* `/taktlight/colormix/main`, `/taktlight/colormix/accent`, `/taktlight/colormix/group/<group_id>` (`string "#RRGGBB"` or `""` to release) — Live Color Mix

### 3. Art-Net & sACN DMX Input + `HTP` / `LTP` Merge
Listen for incoming **Art-Net** (`UDP 6454`) or **sACN** (`UDP 5568`) universes from an external fader wing or house desk:
* **Self-Loop Prevention:** TaktLight automatically ignores its own sACN `CID` and local NIC IP addresses so concurrent DMX output and DMX input on the same machine never feedback-loop.
* **Per-Universe Merge (`HTP` / `LTP`):** Merged in Stage 4 below `Blackout`, `Hazer Safety`, and `Channel Park`.
* **DMX Channel Triggers:** Map individual incoming universe/channels to `Grand Master`, `Blackout`, `Cue GO`, `Cue BACK`, `Scene`, `Live Fader`, or `Group Dimmer`.
