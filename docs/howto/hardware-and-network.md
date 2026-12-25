# Hardware & Network Recipes

This guide provides step-by-step recipes for connecting TaktLight to Ethernet DMX nodes (Art-Net v4 and sACN), configuring static IPv4 interfaces on Windows and Linux, mapping USB-MIDI controllers, routing system audio loopback, and locking to external clocks.

---

## Art-Net Setup

TaktLight speaks **Art-Net v4** over **UDP port `6454`** (`ArtDmx`, `ArtSync`, and `ArtPoll`/`ArtPollReply`).

### Broadcast vs. Unicast
* **Broadcast (`mode="broadcast"`):** Easiest for a dedicated benchtop switch with 1–2 universes. Sends `ArtDmx` to the interface's subnet broadcast address (e.g., `2.255.255.255` or `192.168.1.255`). Avoid broadcast on shared Wi-Fi or large multi-universe networks.
* **Unicast (`mode="unicast"`):** Recommended for venues and multi-universe rigs. Sends packets directly to each node's IPv4 address (e.g., `2.0.0.10` or `192.168.1.50`), drastically reducing network noise.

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
2. Set the 1-based **sACN Universe** (`1–63999`, matching your node's sACN universe configuration) and **Priority** (`100` standard; raise above another console's priority to take precedence).
3. Select your dedicated Ethernet interface in the **Top Status Bar** so multicast joins bind to the lighting NIC instead of Wi-Fi.

---

## Static IP Configuration

Most Art-Net nodes ship on `2.x.x.x / 255.0.0.0`, `10.x.x.x / 255.0.0.0`, or `192.168.1.x / 255.255.255.0`. Always configure your laptop's lighting Ethernet NIC with a matching static IP and **leave the Default Gateway blank** so internet traffic continues routing over Wi-Fi if needed.

### Windows 10 / 11
1. Open **Settings → Network & internet → Ethernet** (or run `ncpa.cpl` → right-click Ethernet adapter → **Properties → Internet Protocol Version 4 (TCP/IPv4)**).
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
1. Plug in your USB-MIDI controller (e.g., **Akai APC Mini**, **Novation Launchpad**, **Korg nanoKONTROL2**, **Behringer X-Touch Mini**) before or while TaktLight is running.
2. Open **Live → MIDI**.
3. Click **Refresh** if the controller was plugged in after launch, then select its **Input Port** (and **Output Port** for LED feedback).
4. Click **Learn** next to any bindable target:
   * Global controls: `Grand Master`, `Blackout`, `Tap / Sync`, `Flash / Strobe`, `Speed Master`, `Speed Freeze`
   * Busking & scenes: `Group Dimmer`, `Scene Trigger`
   * Energy Auto-Pilot: `Auto-Pilot Toggle`, `Lock Tier`, `Next Scene`, `Next Color`
5. Move a fader, turn a knob, or press a pad on your hardware controller. TaktLight records the MIDI channel, message type (`CC` or `Note`), and control number inside `.takt.xml` (`<MidiMappings>`).
6. With an **Output Port** connected, TaktLight sends Note/CC feedback back to your controller so active scenes, Blackout, and Auto-Pilot pads stay illuminated in sync with the engine.

### MIDI Presets, Banking, and Soft-Takeover
1. **One-Click Controller Presets:** In **Live → MIDI**, pick a built-in hardware template (**Akai APC Mini mk2**, **Novation Launchpad**, or **Behringer X-Touch Mini**) and click **Apply Preset**. TaktLight maps your show's current scenes, fixture groups, transport buttons, Auto-Pilot controls, and first Hazer lane across **Banks 1–2** in one undoable transaction (`Ctrl+Z`).
2. **Multi-Bank Pages (`Bank 1–8`):** Switch pages with the `Bank 1–8` buttons, keys `1`–`8` (when the MIDI tab is open), or bound hardware `MIDI Bank Prev` / `MIDI Bank Next` pads. Global bindings (`bank` unset) remain active on every bank, while banked pads and faders switch cleanly with synced LED feedback.
3. **Fader Pickup / Soft-Takeover:** Leave **Pickup: ON** enabled when using non-motorized faders. After switching MIDI banks or adjusting a slider in the UI, moving a physical fader will **not** jump DMX levels until the physical knob/fader crosses or reaches the current software value (indicated by the `Pickup ↑/↓` badge).

---

## Hazer and Fogger Safety Lanes

Atmospheric units (hazers, foggers, CO₂ jets) require stricter guardrails than LED lighting fixtures. Open **Live → Atmo** to configure dedicated `<HazerLanes>` in `.takt.xml`:

* **Explicit Arming Interlock (`SAFE` / `ARMED`):** Every lane boots **SAFE (disarmed)** and forces DMX `0` on both Output and Fan channels regardless of slider position or MIDI/API burst commands. Click **ARMED** explicitly before firing haze.
* **Bounded `Max Burst` Cutoff:** Every burst command (`BURST` button, MIDI `Hazer Burst`, or REST API) is clamped to the lane's configured `max_burst_sec` (`1–60 s`) and auto-terminates deterministically inside the 44 Hz Rust engine even if the UI is busy or disconnected.
* **Maximum Output Ceiling (`Max DMX`):** Caps the output channel below `255` (for example, `220`) to protect venues with sensitive optical smoke detectors.
* **Blackout, Grand Master & Auto-Pilot Immunity:** Armed hazer lanes are evaluated in Stage 4.5 after lighting mixing so toggling **BLACKOUT**, pulling **Grand Master** to `0%`, firing **Flash/Strobe**, or running **Energy Auto-Pilot** never accidentally kills or surges atmospheric machines. Only **E-STOP ALL**, disarming the lane, or manual **Channel Park** in DMX Monitor overrides the lane.

---

## Audio Loopback

Live audio-reactive mode and **Energy Auto-Pilot** can listen to a microphone/line-in interface or directly capture the music playing out of your computer (DJ software, browser, DAW, or media player) via loopback.

### Windows (WASAPI Loopback)
1. Open **Live → Audio**.
2. Toggle **System Loopback** on and choose your playback device (for example, `Speakers (Realtek Audio) [Loopback]` or your DJ audio interface output).
3. Leave **Auto-Gain (AGC)** enabled for consistent energy classification across loud and quiet tracks.
4. Play music and confirm the 4-band level meters (`Sub`, `Low-Mid`, `Mid`, `High`) and BPM confidence indicator respond smoothly.

### Linux (PipeWire / PulseAudio)
Because raw Linux ALSA does not expose output sinks as loopback inputs automatically, TaktLight scans PipeWire/PulseAudio monitor sources (`*.monitor`) via `pactl`:

1. Open **Live → Audio** and select **System Default Output [Loopback]** or a specific `*.monitor` device.
2. If you want to route a specific application (such as Mixxx, Rekordbox via Wine, or Spotify) instead of the whole desktop output, open **`pavucontrol`** (Recording tab) or **`qpwgraph`** and connect the desired sink's `monitor` output to TaktLight's capture stream.
3. On minimal ALSA-only setups without PipeWire/PulseAudio, load the kernel loopback module (`sudo modprobe snd-aloop`) and select the `Loopback` capture device.

---

## External Sync

Open **Live → Sync** to lock TaktLight's live tempo or timeline playhead to external show equipment:

| Source | What It Locks | Setup Notes |
| :--- | :--- | :--- |
| **Ableton Link** | BPM & Beat Phase | Pure-Rust UDP multicast (`224.76.78.75:20808`). Ensure TaktLight and your DAW/DJ app (Ableton Live, Traktor, Serato, Rekordbox, VirtualDJ) are on the same LAN/Wi-Fi subnet and OS firewall allows UDP `20808`. |
| **MIDI Clock (24 PPQN)** | BPM & Beat Clock | Select the MIDI Input Port receiving `0xF8` clock ticks from your drum machine, DAW, or DJ mixer under **Live → MIDI**, then enable **MIDI Clock** sync. |
| **Art-Net Timecode (`ArtTimeCode`)** | Timeline Playhead (SMPTE) | Receives `ArtTimeCode` (`0x9700`) packets on UDP `6454` over your selected NIC to slave the active Timeline playhead to external timecode generators (`24` / `25` / `29.97 DF` / `30 fps`). |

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
   * **Auto (Preferred / First Available):** Binds to your machine-local preferred adapter (configurable from the top-bar `USB` badge) or the first discovered USB-DMX dongle. Ideal for portable shows.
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
2. Open **Patch** in the bottom navigation dock and scroll to the **Art-Net RDM Discovery & Remote Management** panel.
3. Click **Discover RDM**. TaktLight broadcasts `ArtTodRequest` to online Art-Net nodes and automatically polls discovered responder UIDs (`MMMM:DDDDDDDD`) for `DEVICE_INFO`, `DMX_PERSONALITY_DESCRIPTION`, `DEVICE_MODEL_DESCRIPTION`, `MANUFACTURER_LABEL`, and `DEVICE_LABEL` (rate-limited to 4 RDM packets per 44 Hz tick so DMX output timing is never disturbed).

### Remote Addressing, Personality & Identify
* **DMX Start Address (`1–512`):** Edit the address box for any responder row and click **Set** to transmit an RDM `SET_COMMAND` (`PID 0x00F0`).
* **Operating Mode / Personality:** Select a personality from the **Operating Mode** dropdown to send `SET_COMMAND` (`PID 0x00E0`) and switch channel footprint remotely.
* **Identify Device:** Click **Identify** to toggle the fixture's physical beacon/locate mode (`PID 0x1000`) while verifying truss positions.
* **RDM Hardware Requirements:** Every splitter/optocoupler between your Art-Net node and fixtures must be **RDM-bidirectional**; standard unidirectional DMX splitters drop RDM responses.
