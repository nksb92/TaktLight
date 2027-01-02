# API, MCP & Automation Guides

TaktLight includes an opt-in, localhost-only **HTTP REST + WebSocket API** (with OpenAPI 3.1 spec and offline explorer) and a **Model Context Protocol (MCP)** server for AI-assisted show authoring. External scripts and AI assistants mutate `ShowState` (through the same validated, undoable `ShowCommand` pipeline as the UI) or `RuntimeControl` (lock-free live actions), while the 44 Hz Rust engine retains exclusive ownership of DMX frame generation and network output.

---

## Enabling Local API

For venue network safety, the Local API is **disabled by default** and binds strictly to **`127.0.0.1`** (never exposed to LAN/Wi-Fi).

1. Open **Settings (`⚙` / `Ctrl+,`) → Automation & API** in TaktLight's Top Status Bar.
2. Enable **Local HTTP / WebSocket Server** and choose a port (`1024–65535`, default **`8765`**).
3. *(Strongly recommended)* Click **Generate Token** to set a random **Bearer Token**, then click **Apply**.
4. Once running, the Top Status Bar shows **`API :8765`** and you can open the built-in offline API Explorer at `http://127.0.0.1:8765/docs`.

![Local HTTP/WebSocket API and MCP Settings Modal](../assets/screenshots/automation-api-modal.png)

### Localhost Security Best Practices
* **Always enable a Bearer Token** when other desktop apps or browsers run on the same show machine. Pass `Authorization: Bearer <token>` on all HTTP/MCP requests and `?token=<token>` (or the `Authorization` header) on WebSocket connections.
* **Keep tokens out of git repositories:** Store tokens in environment variables (`TAKTLIGHT_API_TOKEN`) rather than committing them in scripts or shared MCP configs.
* **Disable the API during unattended venue shows** if no external automation or Companion controller is actively required.
* **Loopback Enforcement:** Both the server (`127.0.0.1`) and the standalone `taktlight-mcp` stdio wrapper reject non-loopback target URLs.

---

## HTTP API Reference

Base URL: `http://127.0.0.1:8765` (replace `8765` with your configured port).

### System, OpenAPI & JSON Schemas
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Server health, version, active port, WS client count, `show_revision`, `output_enabled` (no auth required). |
| `GET` | `/openapi.json` (or `/api/v1/openapi.json`) | Full OpenAPI 3.1.0 specification. |
| `GET` | `/docs` (or `/api/v1/docs`) | Offline interactive local API explorer (zero CDN). |
| `GET` | `/api/v1/schemas/ws-events.json` | Draft 2020-12 JSON Schema for WebSocket events. |
| `GET` | `/api/v1/schemas/error.json` | Draft 2020-12 JSON Schema for API error payloads. |
| `GET` | `/api/v1/mcp/configs` | Copy-paste MCP client configuration snippets for Claude Desktop, Cursor, Antigravity, and generic hosts. |

### Live Runtime Control Surface (Lock-Free, No Undo)
| Method | Endpoint | JSON Body / Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/v1/runtime/snapshot` | Current `EngineSnapshotDto` (Grand Master, Blackout, BPM, active scenes, telemetry, Auto-Pilot). |
| `POST` | `/api/v1/runtime/blackout` | `{ "active": true }` — Toggle global blackout. |
| `POST` | `/api/v1/runtime/grand-master` | `{ "value": 0.85 }` — Set Grand Master (`0.0..1.0`). |
| `POST` | `/api/v1/runtime/output` | `{ "enabled": true }` — Enable or disable UDP DMX transmission. |
| `POST` | `/api/v1/runtime/scenes/:scene_id/trigger` | Trigger a scene live. |
| `POST` | `/api/v1/runtime/scenes/:scene_id/release` | Release an active scene with fade-out. |
| `POST` | `/api/v1/runtime/scenes/release-all` | Release all active live scenes. |
| `POST` | `/api/v1/runtime/tempo/bpm` | `{ "bpm": 128.0 }` — Set live BPM (`20..300`). |
| `POST` | `/api/v1/runtime/tempo/tap` | Trigger Tempo Tap beat detection. |
| `POST` | `/api/v1/runtime/tempo/sync-tap` | Re-align downbeat phase without changing locked BPM. |
| `POST` | `/api/v1/runtime/tempo/mode` | `{ "mode": "tempo_tap" \| "sync_tap" }` — Switch tap button mode. |
| `POST` | `/api/v1/runtime/speed` | `{ "multiplier": 1.0, "frozen": false }` — Global Speed Master. |
| `POST` | `/api/v1/runtime/flash-strobe` | `{ "active": true }` — Momentary Flash/Strobe override. |
| `POST` | `/api/v1/runtime/groups/:group_id/dimmer` | `{ "value": 0.75 }` (or `{ "value": null }` to clear) — Per-group live dimmer override. |
| `POST` / `DELETE` | `/api/v1/runtime/park` | Park a channel `{ "universe": 1, "channel": 1, "value": 255 }` (or `null` to unpark) or clear all parked channels (`DELETE`, optional `?universe=1`). |
| `POST` | `/api/v1/runtime/timeline/transport` | `{ "timeline_id": "tl_1", "playing": true, "playhead_sec": 0.0 }` — Control timeline transport. |
| `POST` | `/api/v1/runtime/autopilot` | Configure/toggle Energy Auto-Pilot (`enabled`, `profile_id`, `tier_locked`, `forced_tier`, `resume_if_paused`). |
| `POST` | `/api/v1/runtime/autopilot/next` | `{ "kind": "scene" \| "prev_scene" \| "color" \| "both" }` — Step Energy Auto-Pilot to previous/next scene, color palette, or both. |
| `POST` | `/api/v1/runtime/autopilot/promote` | `{ "scene_id": "sc_high_1" }` — Promote a queued scene to the front of Auto-Pilot's upcoming lookahead queue. |
| `POST` | `/api/v1/runtime/live-fade` | `{ "override_sec": 0.5 }` (or `null` for Scene default) — Override global live scene crossfade duration lock-free. |
| `POST` | `/api/v1/runtime/quick-color` | `{ "hex": "#FF5500" }` (or `null` to clear) — Apply or clear the Live Quick-Color tint override lock-free. |
| `POST` | `/api/v1/runtime/midi/bank` | `{ "bank": 0 }` — Switch active MIDI controller bank (`0..7`) and reset soft-takeover fader latches. |
| `POST` | `/api/v1/runtime/midi/soft-takeover` | `{ "enabled": true }` — Toggle MIDI fader pickup / soft-takeover protection. |
| `POST` | `/api/v1/runtime/hazers/:id/arm` | `{ "armed": true }` — Arm or disarm a Hazer/Fogger safety lane interlock. |
| `POST` | `/api/v1/runtime/hazers/:id/levels` | `{ "output_level": 0.4, "fan_level": 0.6 }` — Update armed hazer output and fan levels (Blackout/GM immune). |
| `POST` | `/api/v1/runtime/hazers/:id/burst` | `{ "duration_sec": 4.0, "level": 1.0 }` — Trigger a `max_burst_sec`-clamped burst on an armed lane. |
| `POST` | `/api/v1/runtime/hazers/:id/stop-burst` | Stop an active atmospheric burst immediately. |
| `POST` | `/api/v1/runtime/hazers/disarm-all` | Emergency E-Stop disarming all hazer/fogger safety lanes. |
| `GET` / `POST` | `/api/v1/runtime/usb-dmx` | List discovered USB-DMX adapters & bindings (`GET`), or trigger a scan / set preferred Auto device (`POST`: `{ "scan": true, "preferred_serial": "EN123456" }`). |
| `POST` / `DELETE` | `/api/v1/runtime/position` | Set (`{ "target": "all", "pan": 0.5, "tilt": 0.5, "pan_fan": 0.25, "tilt_fan": 0.0, "fixture_overrides": {} }`) or release (`{ "target": "all" }`) live 16-bit Pan/Tilt + Fan override. |
| `POST` / `DELETE` | `/api/v1/runtime/beam` | Set (`{ "target": "all", "zoom": 0.2, "gobo_slot": 1, "prism": 1.0 }`) or release live Beam & Optics override. |
| `PUT` / `DELETE` | `/api/v1/runtime/aim-highlight` | Non-destructively output open white on a focused Moving Head (`{ "focused_fixture_id": "mh_1", "group_fixture_ids": ["mh_1", "mh_2"], "dim_others": true }`) while respecting `StageBounds` during aiming (`DELETE` clears). |
| `PUT` / `DELETE` | `/api/v1/runtime/calibration-preview` | Drive temporary open white + raw physical Pan/Tilt jog (`{ "fixture_ids": ["fx_1"], "pan": 0.25, "tilt": 0.6, "mirrored_pan_fixture_ids": [] }`) bypassing `StageBounds` for live Moving Head limit calibration (`DELETE` exits and restores normal output). |
| `POST` / `GET` | `/api/v1/runtime/rdm/discover` & `/devices` | Trigger Art-Net `ArtTodRequest` RDM discovery or list discovered RDM responders (`RdmDeviceInfo[]`). |
| `POST` | `/api/v1/runtime/rdm/devices/:uid/{address,personality,identify}` | Remotely set RDM DMX start address (`1..512`), operating personality (`1..255`), or Identify mode (`true`/`false`). |

### Show Authoring Surface (Validated & Undoable)
| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/v1/show` | Complete `ShowSnapshotDto` (`show`, `revision`, `can_undo`, `can_redo`). |
| `POST` | `/api/v1/show/undo` / `/api/v1/show/redo` | Undo or redo the latest `ShowCommand`. |
| `GET` | `/api/v1/show/xml` | Export current show as `.takt.xml`. |
| `GET` / `PUT` | `/api/v1/show/universes` | List or configure Art-Net, sACN, or USB-DMX (`{ "id": 1, "protocol": { "protocol": "usb_dmx", "profile": "enttec_pro", "device_serial": "EN123456", "port_index": 1 } }`) universes. |
| `GET` / `POST` | `/api/v1/show/patch` | List patched fixtures or batch-patch (including native `ofl/*` & `qlcplus/*` catalog IDs) with 2D layout (`row`, `grid`, `arc`, `auto`). |
| `PATCH` / `DELETE` | `/api/v1/show/patch/:fixture_id` | Re-address, switch `mode` (with `mode_conflict_strategy`), rename (`name`), update calibration/role/grid position/stage bounds, or unpatch a fixture. |
| `POST` | `/api/v1/show/patch/:fixture_id/mode` | Switch a patched fixture's DMX mode in place (`{ "mode", "strategy": "strict" \| "shift_following" \| "move_to_next_free", "rollover_split" }`, atomically undoable). |
| `PUT` | `/api/v1/show/patch/:fixture_id/stage-bounds` | Update per-fixture `<StageBounds>` (`pan_invert`, `tilt_invert`, `pan_tilt_swap`, `pan_min`, `pan_max`, `tilt_min`, `tilt_max`). |
| `GET` / `PUT` / `DELETE` | `/api/v1/show/groups` & `/:id` | Manage fixture/cell groups and spatial ordering. |
| `GET` / `PUT` / `DELETE` | `/api/v1/show/palettes/color` & `/:id` | Manage OKLAB multi-stop `<ColorPalette>` presets. |
| `GET` / `PUT` / `DELETE` | `/api/v1/show/palettes/dimmer` & `/:id` | Manage `<DimmerPalette>` presets. |
| `GET` / `PUT` / `DELETE` | `/api/v1/show/palettes/position` & `/:id` | Manage 16-bit Pan/Tilt `<PositionPalette>` presets (including optional `pan_fan`, `tilt_fan`, and per-fixture `fixture_overrides`). |
| `GET` / `PUT` / `DELETE` | `/api/v1/show/palettes/beam` & `/:id` | Manage optical `<BeamPalette>` presets (`zoom`, `focus`, `iris`, `gobo_slot`, `gobo_rotation`, `prism`, `prism_rotation`, `frost`). |
| `GET` / `PUT` / `DELETE` | `/api/v1/show/fx` & `/:id` | Manage procedural `<FxBlock>` definitions. |
| `GET` / `PUT` / `DELETE` | `/api/v1/show/scenes` & `/:id` | Manage `<Scene>` definitions. |
| `GET` / `PUT` / `DELETE` | `/api/v1/show/timelines` & `/:id` | Manage `<Timeline>` definitions. |
| `POST` | `/api/v1/show/timelines/:id/clips` | Place clips with optional `beat`/`bar`/`kick`/`snare` snapping. |
| `POST` | `/api/v1/show/timelines/:id/analyze` | Run offline dual-band FFT transient & BPM analysis. |
| `GET` | `/api/v1/fixtures/search` | Search unified offline fixture database (`q`, `source`, `category`, `min_channels`, `max_channels`, `limit`, `offset`). |
| `POST` | `/api/v1/fixtures/clone` | Clone an offline OFL, QLC+, or standard fixture into `user/` (`{ "source_id", "slug", "new_name" }`). |
| `POST` | `/api/v1/fixtures/import` | Import and convert a `.json` (OFL), `.qxf` (QLC+), or `.gdtf` (GDTF) fixture from `path`, `content_text`, or `content_base64`. |
| `GET` / `POST` | `/api/v1/fixtures/creator/{templates,compile,parse}` | List quick-start templates, compile/validate a Rust `FixtureCreatorSpec`, or parse an existing profile into an editable spec. |
| `GET` / `POST` / `DELETE` | `/api/v1/fixtures`, `/validate`, `/*id` | List, validate, save, inspect (project or offline catalog ID), or delete OFL `.json` fixture profiles. |
| `GET` / `POST` | `/api/v1/show/midi/presets` | List built-in USB-MIDI controller presets or apply one (`akai_apc_mini_mk2`, `novation_launchpad`, `behringer_xtouch_mini`). |
| `GET` / `PUT` / `DELETE` | `/api/v1/show/hazers` & `/:id` | List, create/update, or delete `<HazerLane>` atmospheric safety lanes via undoable `ShowCommand`. |
| `POST` | `/api/v1/show/bundle/export` & `/import` | Export or import SHA-256 verified portable `.takt.zip` show bundles. |

---

## WebSocket API

Connect to **`ws://127.0.0.1:8765/api/v1/ws`** (append `?token=<token>` or send `Authorization: Bearer <token>` when authentication is enabled).

### Server Events
* `hello` — Sent immediately upon connect with `schema_version`, `api_version`, `show_revision`, and full `runtime` snapshot.
* `show_updated` — Emitted whenever `ShowState` changes (UI, REST, or MCP).
* `runtime_updated` — Emitted on live runtime changes (blackout, Grand Master, scene triggers, tempo, Auto-Pilot).
* `fixtures_updated` — Emitted when custom OFL fixture profiles are added or removed.
* `subscribed` / `pong` / `error` — Control acknowledgments for `subscribe` and `ping`, or structured `error` frames.

### Low-Latency Client Commands
Send JSON frames over the WebSocket to trigger live actions without HTTP overhead:

```json
{ "type": "subscribe", "topics": ["runtime", "show", "fixtures"] }
{ "type": "trigger_scene", "scene_id": "sc_col_cyber" }
{ "type": "release_scene", "scene_id": "sc_col_cyber" }
{ "type": "release_all_scenes" }
{ "type": "set_grand_master", "value": 0.9 }
{ "type": "set_blackout", "active": false }
{ "type": "set_live_bpm", "bpm": 128.0 }
{ "type": "tap_tempo" }
{ "type": "sync_tap" }
{ "type": "set_speed_multiplier", "multiplier": 2.0 }
{ "type": "set_speed_frozen", "frozen": false }
{ "type": "set_flash_strobe", "active": true }
{ "type": "set_timeline_transport", "timeline_id": "tl_1", "playing": true, "playhead_sec": 0.0 }
{ "type": "ping" }
```

---

## Automation Examples

### 1. `curl` (Linux / macOS / Git Bash)
```bash
export TAKT_URL="http://127.0.0.1:8765"
export TAKT_TOKEN="your-bearer-token"

# Check health
curl -s "$TAKT_URL/api/v1/health"

# Set BPM to 128 and trigger a scene
curl -s -X POST "$TAKT_URL/api/v1/runtime/tempo/bpm" \
  -H "Authorization: Bearer $TAKT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"bpm": 128.0}'

curl -s -X POST "$TAKT_URL/api/v1/runtime/scenes/sc_col_cyber/trigger" \
  -H "Authorization: Bearer $TAKT_TOKEN"

# Toggle Blackout ON
curl -s -X POST "$TAKT_URL/api/v1/runtime/blackout" \
  -H "Authorization: Bearer $TAKT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"active": true}'
```

### 2. PowerShell (Windows)
```powershell
$headers = @{ Authorization = "Bearer $env:TAKTLIGHT_API_TOKEN" }
Invoke-RestMethod -Uri "http://127.0.0.1:8765/api/v1/runtime/grand-master" `
  -Method Post -Headers $headers -ContentType "application/json" `
  -Body '{"value": 0.75}'
```

### 3. Python (Standard Library Live Trigger + `websockets` Monitor)
```python
import json
import os
import urllib.request

BASE_URL = os.environ.get("TAKTLIGHT_API_URL", "http://127.0.0.1:8765")
TOKEN = os.environ.get("TAKTLIGHT_API_TOKEN", "")

def takt_post(path: str, payload: dict | None = None) -> dict:
    data = json.dumps(payload).encode("utf-8") if payload is not None else b""
    headers = {"Content-Type": "application/json"}
    if TOKEN:
        headers["Authorization"] = f"Bearer {TOKEN}"
    req = urllib.request.Request(f"{BASE_URL}{path}", data=data, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=5) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else {}

# Drop-in show cue sequence
takt_post("/api/v1/runtime/blackout", {"active": False})
takt_post("/api/v1/runtime/grand-master", {"value": 1.0})
takt_post("/api/v1/runtime/tempo/bpm", {"bpm": 128.0})
takt_post("/api/v1/runtime/autopilot", {"enabled": True})
```

Optional async WebSocket monitor (`pip install websockets`):

```python
import asyncio
import json
import os
import websockets

WS_URL = os.environ.get("TAKTLIGHT_WS_URL", "ws://127.0.0.1:8765/api/v1/ws")
TOKEN = os.environ.get("TAKTLIGHT_API_TOKEN", "")

async def monitor() -> None:
    uri = f"{WS_URL}?token={TOKEN}" if TOKEN else WS_URL
    async with websockets.connect(uri) as ws:
        await ws.send(json.dumps({"type": "subscribe", "topics": ["runtime", "show"]}))
        async for raw in ws:
            msg = json.loads(raw)
            print(msg.get("event"), msg.get("reason", ""))

asyncio.run(monitor())
```

### 4. Bitfocus Companion (`generic-http`)
1. Add a **Generic HTTP (`generic-http`)** connection in Companion with Base URL `http://127.0.0.1:8765`.
2. Add custom header `Authorization: Bearer <YOUR_TOKEN>` (if token auth is enabled).
3. Assign Stream Deck buttons to `POST` actions:
   * **Blackout ON:** URI `/api/v1/runtime/blackout`, Body `{"active": true}`
   * **Blackout OFF:** URI `/api/v1/runtime/blackout`, Body `{"active": false}`
   * **Sync Tap (Phase Lock):** URI `/api/v1/runtime/tempo/sync-tap`
   * **Double Speed (`2x`):** URI `/api/v1/runtime/speed`, Body `{"multiplier": 2.0, "frozen": false}`
   * **Next Auto-Pilot Color:** URI `/api/v1/runtime/autopilot/next`, Body `{"kind": "color"}`
   * **Trigger Scene:** URI `/api/v1/runtime/scenes/<scene_id>/trigger`

---

## MCP Server Setup

TaktLight speaks MCP protocol **`2025-03-26`** over two transports:
* **Built-in Streamable HTTP (`POST http://127.0.0.1:8765/mcp`):** Zero extra binary required — ideal for Cursor, Antigravity, and modern HTTP MCP hosts.
* **Standalone stdio wrapper (`taktlight-mcp`):** Lightweight Rust binary shipped alongside every release — ideal for Claude Desktop and stdio-only MCP hosts.

You can copy direct **REST / MCP / OpenAPI / WebSocket** endpoint URLs (plus a collapsed generic MCP JSON / `taktlight-mcp` stdio hint) anytime from **Settings (`Ctrl+,`) → Automation & API**.

### Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "taktlight": {
      "command": "taktlight-mcp",
      "args": [],
      "env": {
        "TAKTLIGHT_API_URL": "http://127.0.0.1:8765",
        "TAKTLIGHT_API_TOKEN": "<YOUR_TAKTLIGHT_BEARER_TOKEN>"
      }
    }
  }
}
```
*(If `taktlight-mcp` is not on your `PATH`, specify the full path such as `C:\\Program Files\\TaktLight\\taktlight-mcp.exe` or `/usr/local/bin/taktlight-mcp`.)*

### Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "taktlight": {
      "url": "http://127.0.0.1:8765/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TAKTLIGHT_BEARER_TOKEN>"
      }
    }
  }
}
```

### Antigravity (`~/.gemini/antigravity/mcp_config.json`)
```json
{
  "mcpServers": {
    "taktlight": {
      "serverUrl": "http://127.0.0.1:8765/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TAKTLIGHT_BEARER_TOKEN>"
      }
    }
  }
}
```

---

## MCP Tools and Resources

### 8 Read-Only Inspection Resources
Always let your AI agent inspect live state before authoring:
* `taktlight://show/summary` — Show metadata, revision, BPM, counts, and entity IDs.
* `taktlight://show/patch` — All patched fixtures, universes, 2D coordinates, calibration, and roles.
* `taktlight://show/palettes` — Named Color, Dimmer, Position & Beam palettes.
* `taktlight://show/groups` — Named fixture/cell groups and spatial order rules.
* `taktlight://show/scenes` — Scenes, bank colors, and reusable FX library blocks.
* `taktlight://show/timelines` — Timelines, tempo maps, tracks, clips, markers, and loops.
* `taktlight://runtime/state` — Live `EngineSnapshotDto` (BPM, active scenes, Grand Master, Blackout).
* `taktlight://fixtures/library` — Available OFL fixture summaries, profile IDs, mode names, and pixel counts.

### 55 Validated MCP Tools
| Category | Tool Name | Purpose |
| :--- | :--- | :--- |
| **Live Console & External Control (Drop 12)** | `upsert_live_fader` / `delete_live_fader` / `set_live_fader` | Author and drive Live Faders (`raw_dmx`, `scene_intensity`, `group_dimmer`) with unified `Priority 0..=10`. |
| | `set_color_mix_var` / `set_color_mix_override` / `release_color_mix_override` / `upsert_color_list` / `delete_color_list` | Control `MAIN`/`ACCENT` FX color vars, LTP `Group × Color Matrix` overrides, and named Color Lists. |
| | `cue_list_load` / `cue_list_go` / `cue_list_back` / `cue_list_jump` / `cue_list_stop` | Operate stateful `Manual Cue List (GO)` playback. |
| | `upsert_live_tab` / `delete_live_tab` | Create, update, and delete persisted Custom Live Tabs (`live_tabs`). |
| | `get_external_control_status` / `configure_osc` / `configure_dmx_input` / `configure_streamdeck` | Inspect and configure native UDP OSC In/Out, Art-Net/sACN DMX Input merge/triggers, and direct Stream Deck USB. |
| **Network & Patch** | `configure_universe` | Create/update an Art-Net v4, sACN, or USB-DMX (`enttec_pro` / `open_dmx`) universe (`1..64`). |
| | `list_usb_dmx_devices` | Scan and list discovered USB-DMX adapters, active universe bindings, and machine-local preferred device. |
| | `set_preferred_usb_dmx_device` | Set or clear the machine-local preferred USB-DMX adapter used by `Auto` USB-DMX universes. |
| | `patch_fixture_grid` | Batch-patch 1–64 fixtures (including native `ofl/*` & `qlcplus/*` catalog IDs) with collision checks and `row`/`grid`/`arc`/`auto` 2D stage placement. |
| | `move_fixture_patch` | Re-address an existing fixture to a new universe/channel. |
| | `change_fixture_mode` | Switch a patched fixture's DMX mode in place (`strict`, `shift_following`, or `move_to_next_free`) in one undoable step. |
| | `rename_fixture` | Rename a patched fixture to a friendly stage nickname (reversible `ShowCommand::RenameFixture`). |
| | `update_fixture_stage_bounds` | Configure per-fixture `<StageBounds>` (`pan_invert`, `tilt_invert`, `pan_tilt_swap`, `pan_min`/`max`, `tilt_min`/`max`). |
| | `unpatch_fixture` | Remove a fixture by ID. |
| | `upsert_fixture_group` | Create/update a fixture or cell-range group (`fx_001:0..7`) with 1D spatial ordering. |
| **Palettes & FX** | `create_color_palette` | Create explicit multi-stop palettes or auto-generate `analogous`, `complementary`, `triadic`, or `monochrome` harmonies from `base_hex`. |
| | `create_dimmer_palette` | Create/update a normalized `0.0..1.0` dimmer palette. |
| | `upsert_position_palette` | Create/update a 16-bit Pan/Tilt `<PositionPalette>` preset (with optional `-1.0..1.0` `pan_fan`/`tilt_fan` and per-fixture `fixture_overrides`). |
| | `upsert_beam_palette` | Create/update a `<BeamPalette>` preset (`zoom`, `focus`, `iris`, `gobo_slot`, `gobo_rotation`, `prism`, `prism_rotation`, `frost`). |
| | `set_aim_highlight` | Enable or clear non-destructive Moving Head open-white aiming highlight (`focused_fixture_id`, `group_fixture_ids`, `dim_others`). |
| | `upsert_fx_block` | Create/update a `static_trait`, `curve_1d`, `step_chase`, `spatial_shader_2d`, `motion_2d`, or `scene_sequence` block. |
| | `upsert_scene` | Create/update a bank-organized scene referencing FX blocks or a timeline. |
| **Timeline** | `analyze_timeline_audio` | Run offline dual-band FFT analysis on a WAV file (or synthetic beat track) to get BPM & kick/snare transients. |
| | `upsert_timeline` | Create/update a timeline with tempo map, markers, loop brackets, `auto_zones` (11 `SectionKind` values: `intro`, `verse`, `pre_chorus`, `chorus`, `build`, `fill`, `drop`, `breakdown`, `bridge`, `solo`, `outro`), `auto_settings.vocabulary` (`electronic` \| `song`), and tracks (optional `height_px` `56..196`). |
| | `place_timeline_clips` | Populate clips snapped to `beat`, `bar`, `kick`, `snare`, or `any_transient`. |
| **OFL & Database Fixtures** | `search_fixture_database` | Search the unified offline fixture database (Project + 567 OFL + 1,654 QLC+) by query, source, category, or DMX channel count. |
| | `get_fixture_profile` | Fetch complete OFL JSON and Rust-expanded DMX mode/channel maps for any project or offline catalog fixture ID. |
| | `validate_fixture_profile` | Validate raw OFL JSON (`raw_json`) or a structured Rust `creator_spec` offline against embedded OFL schemas. |
| | `create_or_update_fixture` | Create or update a custom profile under `user/<slug>.json` from `raw_json` or `creator_spec` (bumps `fixture_library_revision`). |
| | `clone_fixture_from_database` | Copy-on-edit clone any offline OFL, QLC+, or standard fixture into `user/` with optional slug and display name. |
| | `import_fixture_file` | Convert and import a `.json` (OFL), `.qxf` (QLC+), or `.gdtf` (GDTF) fixture from a file `path` or inline text/base64 payload. |
| | `delete_fixture` | Delete a custom `user/*.json` fixture profile (blocks deletion if patched in active show unless `force: true`). |
| | `validate_ofl_fixture` | Legacy alias: validate custom OFL `.json` offline against embedded schemas. |
| | `save_ofl_fixture` | Legacy alias: validate and persist a custom OFL profile under `user/<slug>.json`. |
| **Live, MIDI & Safety** | `control_runtime` | Live Grand Master, Blackout, scene trigger/release, BPM, Tap/Sync Tap, speed multiplier/freeze, Auto-Pilot promote/step (`prev_scene`), `live_fade_override_sec`, `quick_color_override_hex`, and timeline transport. |
| | `set_live_position_and_beam` | Apply or clear live 16-bit Pan/Tilt and Beam/Optics overrides lock-free via `RuntimeControl`. |
| | `rdm_manage` | Trigger Art-Net RDM discovery (`discover`), list responders (`list`), or set DMX address, personality, or Identify mode. |
| | `apply_midi_preset` | Apply a built-in USB-MIDI controller template (`akai_apc_mini_mk2`, `novation_launchpad`, `behringer_xtouch_mini`) mapped to the current show's scenes, groups, transport, Auto-Pilot, and Hazer lanes. |
| | `upsert_hazer_lane` | Create or update an atmospheric `<HazerLane>` safety lane (`max_output_dmx`, `max_burst_sec`, output/fan channels) via undoable `ShowCommand`. |
| | `undo_show` / `redo_show` | Undo or redo the latest show mutation. |
| | `export_show_bundle` | Export a SHA-256 verified portable `.takt.zip` show bundle. |

---

## AI Show Authoring

### Recommended Agent Workflow (Inspect → Author → Verify → Package)
Because every MCP authoring call executes through TaktLight's reversible `ShowCommand` pipeline and immediately synchronizes the live UI, follow this reliable four-step loop with your AI assistant:

1. **Inspect First:** Have the assistant read `taktlight://show/summary`, `taktlight://fixtures/library`, and `taktlight://show/patch` so it reuses existing IDs, avoids DMX channel collisions, and respects your current stage coordinate bounds.
2. **Author in Logical Layers:** Configure universes (`configure_universe` / `list_usb_dmx_devices`) → patch fixtures (`patch_fixture_grid`) → create groups & palettes (`upsert_fixture_group`, `create_color_palette`) → compose FX & scenes (`upsert_fx_block`, `upsert_scene`) → optionally wire MIDI & Hazer safety lanes (`apply_midi_preset`, `upsert_hazer_lane`).
3. **Verify Live:** Trigger a scene or timeline via `control_runtime` (or click pads in TaktLight's UI) and inspect the 2D Stage Grid and DMX Monitor. If a step looks wrong, press **`Ctrl+Z`** in TaktLight or ask the agent to call `undo_show`.
4. **Package for Showtime:** Call `export_show_bundle` (or **File → Export Bundle (.takt.zip)...**) to freeze a SHA-256 verified show archive before moving to the venue machine.

### Example Prompts
* **Patch a Rig in Seconds:**
  > *"Read `taktlight://fixtures/library`, configure Universe 1 as Art-Net unicast to `2.0.0.10`, and patch 8 vertical 24-segment RLCV3 tubes in an arc across the back of the stage with `pixel_bar` roles."*
* **Configure Hybrid USB-DMX + Hazer Safety + MIDI Preset:**
  > *"Run `list_usb_dmx_devices`, bind Universe 2 to my ENTTEC Pro dongle via `configure_universe`, add a `Stage Hazer` safety lane on U2 ch 500 (fan 501, max DMX 210, max burst 8 s) with `upsert_hazer_lane`, and wire my Akai APC Mini mk2 using `apply_midi_preset`."*
* **Build Coordinated Palettes & Banks:**
  > *"Create four triadic and analogous OKLAB color palettes for a cyberpunk theme, create a `Center Out` group of all tubes, and author a `Low`, `Medium`, and `High` scene set with 2D plasma and radial waves."*
* **Author a Custom OFL Fixture from a DMX Chart:**
  > *"Convert this 7-channel RGBW par manual into an OFL JSON profile, run `validate_ofl_fixture`, fix any schema warnings, and save it via `save_ofl_fixture` as `venue_rgbw_par`."*
* **Populate Transient-Snapped Timeline Accents:**
  > *"Run `analyze_timeline_audio` on `D:/Shows/opener.wav`, then place 0.25-second blinder flash clips snapped to every `kick` transient during the drop (`45s` to `75s`)."*

---

## Tablet & Phone Touch Web Remote (`/remote`) & Opt-In LAN Security

TaktLight serves a zero-CDN, offline-first responsive Touch Web Remote directly from its embedded Axum HTTP/WebSocket server at **`GET /remote`**:
1. Open **Settings (`Ctrl+,`) → Automation & API**.
2. Set a **Bearer Token / PIN** (at least 4 characters — generate one with the refresh button or enter a venue PIN).
3. Enable **Localhost API & MCP Server**, then toggle **Touch Web Remote & Opt-In LAN Access** (`0.0.0.0`).
   * *Security Invariant:* TaktLight keeps `127.0.0.1` loopback-only by default and **rejects** `0.0.0.0` LAN binding if no Bearer token / PIN is set.
4. Click **QR Code** and scan the offline pure-SVG QR code from any iPad, Android tablet, or phone on the same venue Wi-Fi to control **Scenes**, **Custom Live Tabs**, **Live Faders**, **Color Mix**, **Cue List (`GO`/`BACK`)**, **Grand Master**, **Blackout**, **Tap Tempo**, and **Auto-Pilot** in real time over WebSockets (`/api/v1/ws`).
