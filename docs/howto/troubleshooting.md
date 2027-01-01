# Troubleshooting & FAQ

Use these diagnostic checklists to resolve common DMX network, firewall, timing, audio, and automation issues quickly.

---

## No DMX Output

Walk through this checklist top-to-bottom when physical fixtures stay dark:

1. **Check the DMX Monitor First:** Open the **Monitor** tab in TaktLight.
   * **All channels are `0` in Monitor:** The issue is inside the show/live state, not the network. Verify:
     * **BLACKOUT** in the Top Status Bar is OFF.
     * **Grand Master** is raised above `0%`.
     * At least one scene or dimmer look is active (or test a fixture using **Patch → Locate / Identify**).
     * A fixture that has both a `Dimmer` channel and `RGB` channels requires *both* non-zero Dimmer and non-zero Color to light up.
   * **Channels show non-zero values in Monitor, but physical lights stay dark:** The issue is network/addressing/cabling. Continue below.

![DMX Monitor — Verifying Live Channel Output and 44 Hz Frame Timing](../assets/screenshots/dmx-monitor.png)
2. **Verify Output Toggle & NIC Selection:**
   * Confirm the **Output** button in the Top Status Bar is **ON**.
   * Confirm the **Network Adapter** dropdown is set to your Ethernet lighting NIC (not `Offline` and not Wi-Fi when your DMX node is wired over Ethernet).
   * Check for a red **`NET ERR`** banner in Monitor.
3. **Check Universe Protocol & Mode:**
   * Verify the fixture's **Universe** in Patch matches your node's configured protocol (**Art-Net** vs **sACN**) and universe number (see [Universe Numbering](#universe-numbering)).
   * If using **Art-Net Unicast**, confirm the target IP matches your node's exact IPv4 address and that `ping <node-ip>` succeeds.
4. **Check Physical DMX Addressing & Cabling:**
   * Confirm the fixture's DMX dip switches / OLED display match both the **Start Address** and **Channel Mode** selected in Patch.
   * Check 3-pin/5-pin XLR polarity, DMX termination (`120 Ω` terminator on the last fixture), and ensure your node port is configured as **DMX Output** (not DMX Input).

---

## Firewall and Ports

Operating system firewalls frequently block incoming `ArtPollReply` discovery packets or outgoing broadcast/multicast UDP streams on public networks.

| Protocol | Transport & Port | Notes |
| :--- | :--- | :--- |
| **Art-Net v4** | `UDP 6454` | `ArtDmx`, `ArtSync`, `ArtPoll` / `ArtPollReply`, `ArtTimeCode` |
| **sACN (ANSI E1.31)** | `UDP 5568` | Multicast (`239.255.x.x`) and Unicast |
| **Ableton Link** | `UDP 20808` | Multicast (`224.76.78.75`) peer discovery & beat sync |
| **Local HTTP / WS / MCP** | `TCP 8765` *(default)* | Bound strictly to `127.0.0.1` loopback (no firewall rule needed) |

### Windows Defender Firewall
1. Ensure your lighting Ethernet connection is set to **Private** (or allow TaktLight on both Private and Public profiles).
2. Allow `taktlight-app.exe` (or open UDP ports `6454` and `5568`) via **Windows Security → Firewall & network protection → Allow an app through firewall**, or in an elevated PowerShell prompt:
   ```powershell
   New-NetFirewallRule -DisplayName "TaktLight Art-Net (UDP 6454)" -Direction Inbound -Protocol UDP -LocalPort 6454 -Action Allow
   New-NetFirewallRule -DisplayName "TaktLight sACN (UDP 5568)" -Direction Inbound -Protocol UDP -LocalPort 5568 -Action Allow
   ```

### Linux (`ufw` / `firewalld`)
```bash
# UFW (Ubuntu / Debian)
sudo ufw allow 6454/udp comment "TaktLight Art-Net"
sudo ufw allow 5568/udp comment "TaktLight sACN"

# firewalld (Fedora / RHEL)
sudo firewall-cmd --add-port=6454/udp --add-port=5568/udp --permanent
sudo firewall-cmd --reload
```

---

## Universe Numbering

A classic source of "first universe dark, second universe shifted by one" bugs is mixing **0-based Art-Net** with **1-based sACN/TaktLight** numbering:

* **TaktLight** always labels universes starting at **`1`** (`U1`, `U2`, `U3`, …).
* **Art-Net** addresses universes starting at **`0`** (`Net 0, SubNet 0, Uni 0` = TaktLight `U1`).
* **sACN** addresses universes starting at **`1`** (`sACN Universe 1` = TaktLight `U1`).

If your Art-Net node's web interface asks for a 0-based universe and you entered `1`, it is actually listening to TaktLight **`U2`** (`Net 0 / Sub 0 / Uni 1`). Set the node to `0` or update TaktLight Universe `1`'s Art-Net `Uni` field to `1`.

---

## Beat-Grid Alignment

If timeline clips or Auto Timeline zones drift off the beat:

1. **Where to Adjust the Beat Grid:** Beat-grid corrections live in the right-hand **Timeline Inspector** (not inside the Auto Timeline drawer).
2. **Half-Time / Double-Time BPM:** Electronic and drum-and-bass tracks often analyze at `×2` or `×0.5` of your desired phrasing (e.g., `174` vs `87 BPM`). Use the **`×0.5`** / **`×2`** buttons in the Timeline Inspector.
3. **Downbeat Phase Shift:** If beats line up but bar `1` starts on beat `2` or `3`, click **`−1 beat`** or **`+1 beat`** to align phrases cleanly before generating clips.
4. **Fine Offset & Per-Machine Audio Latency:**
   * Adjust **`grid_offset_sec`** (`−10 ms` / `+10 ms` nudge) to align the track's first transient to the grid.
   * If audio speakers or Bluetooth/USB interfaces introduce delay relative to light output, tune the signed **Latency Offset** (`-500 ms` to `+500 ms`) in the Timeline Inspector.

---

## Programming, Timeline and Calibration Issues

* **Auto Timeline Turns Quiet Intros Completely Dark:**
  * Quiet sections are classified into the `Silence` energy tier by default. Under **Auto Timeline → Generate → Exclude Tiers**, click **`Silence`** to exclude it (mapping quiet zones to `Low`), or right-click an individual zone on the `ENERGY` strip and override its tier to `Low`.
* **Strobe Speed Caps Out at 11 Hz:**
  * Fixtures without a hardware `ShutterStrobe` channel in their OFL profile use TaktLight's software dimmer strobe, which is intentionally safety-capped at **`11 Hz`** (minimum 4 frames per 50% duty cycle at `44.0 Hz`) to prevent uneven DMX frame aliasing. Add the fixture's hardware `ShutterStrobe` channel in **Fixtures** to unlock faster hardware strobe rates.
* **RGBW Fixtures Look Washed Out or Too Cool on Pastel Colors:**
  * Open **Patch**, select the fixture, and adjust **RGBW White Extraction** (`Off`, `Replace`, or `Add`) and **`White Gain`** to match your fixture's white emitter brightness and color temperature.
* **Color Wheel Fixture Switches Slots Frequently During Gradients:**
  * Use fewer, higher-contrast color stops or static palettes for physical color-wheel fixtures. TaktLight applies OKLAB nearest-slot matching with hysteresis to minimize wheel chatter, but rapid multi-hue rainbow fades will still cross physical slot boundaries.
* **Studio Scene Plays Dark in 2D Preview:**
  * TaktLight's 2D Stage Grid is strictly WYSIWYG and never invents preview light when Color or Dimmer is unset. Look for the inline **Dark-Output Hint** banner (`[+ Set White]` or `[+ Set Dimmer 100%]`) inside Studio, or toggle **`BLIND`** if `TX ON` is active and you want to audition a scene locally before going live.
* **Top-Bar Menus or Workspace Tabs Are Disabled (`FOH LOCK`):**
  * **FOH Show Lock** is active in the Top Status Bar to prevent accidental show edits during a gig. Click the **`FOH LOCK`** toggle button in the Top Status Bar to unlock Patch, Studio, Settings, and file actions.
* **Fixture Stays Locked at Full White After Testing (`LOCATE` Badge):**
  * `Locate` was latched with `Shift+Click` (normal click/hold is momentary). Click the amber **`LOCATE`** warning badge in the Top Status Bar (or close **Rig Check**) to release Locate immediately.
* **Energy Auto-Pilot Pauses When Clicking a Scene Pad (`AUTO · PAUSED`):**
  * This is **Soft Manual Override** working as designed so manual busking never fights Auto-Pilot. Click the **`AUTO`** pill in the Top Status Bar to resume automated playback smoothly on the next musical boundary.

---

## Audio Input and Loopback

* **Meters Stay Flat (Digital Silence):**
  * **Windows:** Confirm **System Loopback** is toggled ON when capturing music played on the same PC, and verify the selected playback device matches Windows' active audio output device.
  * **Linux:** Choose **System Default Output [Loopback]** or a `*.monitor` source under **Live → Audio**, and confirm the stream is routed to the active sink in `pavucontrol` or `qpwgraph`.
* **Energy Auto-Pilot Stays Stuck in `Low` or `High`:**
  * Leave **Auto-Gain (AGC)** enabled so TaktLight normalizes volume across tracks automatically over its rolling window.
  * Check your audio interface input gain — heavy clipping reduces dynamic contrast between breakdowns and drops.
* **No Beat Lock on Ambient/Orchestral Music:**
  * This is expected and handled automatically: Energy Auto-Pilot shifts weight toward mid-band energy, widens scene fades, and suppresses harsh strobes when `tempo_confidence` is low.

---

## Missing Assets and Recovery

* **Missing Fixture Profile Dialog:** If you open a `.takt.xml` referencing a custom OFL profile not present on the current machine, click **Import Missing Fixture JSON...** in the recovery modal (or prefer exporting **`.takt.zip` Show Bundles**, which embed custom OFL fixtures automatically).
* **Missing Audio File Dialog:** Use **Scan Folder** in the Missing Audio modal to relink moved audio files automatically with SHA-256 verification.
* **Crash Recovery (`.autosave`):** If TaktLight closes unexpectedly, a recovery banner appears on the next startup to restore your latest automatic snapshot (`untitled.takt.xml.autosave` or `<show>.takt.xml.autosave`).
* **Diagnostic Logs:** Share or inspect the rolling log file (`2 MiB` rotation) when reporting bugs:
  * **Windows:** `%APPDATA%\TaktLight\logs\taktlight.log`
  * **Linux:** `~/.config/TaktLight/logs/taktlight.log`

---

## MIDI Faders and Hazer Safety

* **MIDI Fader Does Not Move DMX Level Immediately After Bank Switch:**
  * This is **Fader Pickup / Soft-Takeover** protecting your live show from abrupt dimmer jumps. Move the physical fader in the direction shown by the `Pickup ↑/↓` indicator in **Live → MIDI** until it passes the current software value to latch smoothly (or toggle **Pickup: OFF** if using motorized faders).
* **Hazer / Fogger `BURST` Button Is Disabled or Returns Error:**
  * Every `<HazerLane>` starts **SAFE (disarmed)** for venue safety, and disarming resets output to `0%` and locks sliders so re-arming cannot trigger an unexpected haze blast. Open **Live → Atmo** and explicitly arm the lane (**SAFE → ARMED**) before setting output levels or triggering a bounded burst.
  * If a burst is already active or the lane's **`Cooldown (s)`** window has not elapsed since the previous burst ended, re-triggering is intentionally rejected by the Rust safety runtime.
  * When disarming or pressing **E-STOP ALL**, TaktLight emits 3 clearing `[0; 512]` `ArtDmx` frames so Art-Net Hold-Last-Look nodes immediately zero physical hazer channels.
* **Ableton Link or Linux Art-Net Broadcast Discovery Not Seeing Peers:**
  * On Linux/Unix, TaktLight binds Art-Net RX to `0.0.0.0:6454` (keeping directed NIC TX) and enables `SO_REUSEPORT` on Ableton Link (`UDP 20808`) so broadcast `ArtPollReply`/`ArtTimeCode` packets arrive and Link co-exists cleanly with DAWs on the same machine. Verify `ufw`/`firewalld` allows `6454/udp` and `20808/udp`.

---

## USB-DMX Output Issues

* **USB-DMX Adapter Not Listed in Patch / Top Bar:**
  * Click the inline **Rescan** button in the Patch universe popover or the top-bar `USB` popover.
  * On Windows, confirm the FTDI VCP driver is installed and the dongle appears under **Ports (COM & LPT)** in Device Manager.
  * On Linux, verify the kernel created `/dev/ttyUSB0` or `/dev/ttyACM0` (`ls -l /dev/ttyUSB* /dev/ttyACM*`).
* **Linux `Permission denied` on `/dev/ttyUSB0` (`USB ERR`):**
  * Add your user to the `dialout` group (Debian/Ubuntu/Fedora: `sudo usermod -aG dialout "$USER"`) or `uucp` group (Arch: `sudo usermod -aG uucp "$USER"`), then log out and log back in.
* **Windows `Access denied` on `COMx` (`USB ERR`):**
  * Another application (QLC+, ENTTEC PRO-Manager, Freestyler, or a serial terminal) holds an exclusive lock on the COM port. Close the other application and click **Rescan** (or wait 2 seconds for automatic reconnect).
* **Subtle Flicker on Open DMX / Unbuffered FTDI Dongles:**
  * Open DMX adapters rely on host-timed serial `BREAK` signals (~`40 Hz`) and lack an onboard DMX buffer. Avoid USB power-saving hubs, close heavy background USB audio/webcam traffic on the same USB controller, or upgrade to a hardware-timed **ENTTEC DMX USB Pro** or Ethernet **Art-Net / sACN** node for mission-critical shows.

---

## API and MCP Issues

* **`401 Unauthorized`:** Bearer token authentication is enabled in **Settings (`Ctrl+,`) → Automation & API**. Include `-H "Authorization: Bearer <TOKEN>"` on HTTP/MCP calls or `?token=<TOKEN>` on WebSocket URLs.
* **Connection Refused (`127.0.0.1:8765`):** The Local API is disabled by default. Enable it in **Settings (`Ctrl+,`) → Automation & API** and verify no other application is occupying port `8765` (or change the port).
* **`taktlight-mcp` Refuses Remote URL:** By design, `taktlight-mcp` enforces loopback-only (`127.0.0.1` / `localhost` / `::1`) connections for venue safety. Run the MCP host on the same machine as TaktLight.

---

## FAQ

### Why does TaktLight run at 44 Hz?
DMX512-A physically transmits a full 512-channel frame in ~22.7 ms (`~44.0 frames/second`). Running the Rust evaluation loop at an exact `44.0 Hz` (`22,727 µs`) cadence minimizes frame aliasing and guarantees deterministic strobe and fade timing without saturating Ethernet DMX nodes.

### Moving Head Pan/Tilt moves backwards, hits the wall, or shows zero RDM responders
* **Reversed or Asymmetric Motion:** Open **Patch**, select the fixture, and toggle **Pan Invert** (commonly enabled on right-side stage fixtures for symmetrical fan sweeps), **Tilt Invert**, or **Pan/Tilt Swap** under **Stage Bounds**.
* **Motor Travel Exceeding Stage Area:** Clamp **Pan Min / Max** and **Tilt Min / Max** in **Patch → Stage Bounds**. Bounds are applied in `f64` before 16-bit quantization so neither live XY Pad drags nor `<Motion2D>` oscillators can drive motors past your safe limits.
* **No Art-Net RDM Responders Found:** Verify that (1) your Art-Net node firmware supports Art-Net 4 RDM and has RDM enabled on the DMX port, (2) every inline DMX splitter/booster is **bidirectional RDM-compliant** (standard opto-splitters block RDM return packets), and (3) your OS firewall permits bidirectional `UDP 6454`.

---

### Can I use TaktLight without physical DMX hardware?
Yes. TaktLight automatically falls back to an internal `OfflineSink` when no Ethernet interface is active. You can design full shows, preview every pixel live on the **2D Stage Grid**, inspect all 512 channels in **Monitor**, and test all curated shows in `examples/`.

### Does TaktLight require an internet connection?
No. TaktLight is strictly offline-first: OFL JSON schemas, fonts (`DM Sans` / `Fira Code`), the local API explorer (`/docs`), and all real-time DSP run completely locally with zero cloud services or telemetry.

### Can I move shows between Windows and Linux?
Yes. `.takt.xml` and `.takt.zip` bundles are 100% cross-platform. Use **File → Export Bundle (.takt.zip)...** to package your `.takt.xml`, custom OFL `.json` fixture profiles, and timeline audio files into one SHA-256 verified archive.

### Linux WebKitGTK Audio Drag-and-Drop or MIDI Controller LED Issues
* **Dragging MP3/WAV from Linux File Manager (Nemo/Nautilus/Dolphin):** TaktLight listens directly to native GTK `drag-data-received` URIs (`taktlight://native-file-drop`) so OS file drops work even when WebKitGTK 4.1 redacts DOM `dataTransfer` payloads. If a sandboxed portal or compositor blocks drag payloads, use **`+ Add Music`** to select the file via the native dialog.
* **Launchpad or APC Mini LEDs Stay Dark:** Ensure the matching **MIDI Output** port is selected in **Live → MIDI**. For **Novation Launchpad** controllers, connecting the MIDI output port automatically sends Programmer-Mode SysEx; for **Akai APC Mini**, pick **`Akai APC Mini (mk1)`** (Ch 0 tri-color) or **`Akai APC Mini mk2`** (`0x96` full-brightness RGB) to match your hardware revision.

### Touch Web Remote, Pop-Out Windows, Stream Deck & DMX-In Troubleshooting
* **LAN Touch Web Remote Won't Enable:** TaktLight strictly refuses `0.0.0.0` LAN binding without authentication. Enter or generate a Bearer token / PIN (at least 4 characters) in **Settings → Automation & API** first, then enable **Touch Web Remote & Opt-In LAN Access**. If a tablet on the same Wi-Fi cannot reach `http://<lan-ip>:8765/remote`, allow TCP port `8765` (or your configured API port) through the Windows/Linux firewall.
* **Pop-Out Window (`↗`) Missing After Unplugging a Monitor:** Pop-Out windows always start docked on app launch. Close the secondary window (or restart TaktLight) to return the panel to the main Live or Monitor workspace.
* **Stream Deck Not Detected on Linux:** Install the `50-elgato-streamdeck.rules` udev rule for VID `0x0FD9` (see [Hardware & Network Recipes](./hardware-and-network.md)) and replug the USB cable so `/dev/hidraw*` is readable without `sudo`.
* **External DMX Input Shows `RX: 0`:** Verify the external console/wing is sending on a different IP address than the host machine (and a different sACN `CID` — TaktLight ignores its own local NIC IPs and CID to prevent feedback loops) and that the matching universe & protocol (`Art-Net` vs. `sACN`) is listed under **Universe Merge Routes**.
