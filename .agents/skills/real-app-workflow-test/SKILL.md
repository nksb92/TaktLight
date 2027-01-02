---
name: real-app-workflow-test
description: >-
  Interactively operate and test the real TaktLight native Tauri desktop application
  (Rust + WebView2 via CDP) strictly through real UI controls—never via MCP, REST/WS
  APIs, or direct store/IPC calls—following documented user workflows step-by-step,
  and fixing either broken app workflows or stale documentation/screenshots. Use
  whenever asked to test the real app, verify user workflows end-to-end, dogfood
  features like a human operator, or audit documentation against actual app behavior.
---

# TaktLight Real-App Interactive Usage & Documented Workflow Verification

Test TaktLight **as a real lighting operator sitting in front of the desktop window**: drive the native `taktlight-app` Rust + WebView2 binary strictly through visible UI controls, execute workflows exactly as documented in `docs/guide/` and `docs/howto/`, and resolve every mismatch by fixing the app workflow (plus adding a CDP regression test) or updating stale documentation and screenshots.

---

## Hard Anti-Cheat Rules (Real UI Only)

1. **Real Native Tauri Binary Required:** Always run against the compiled Rust + WebView2 `taktlight-app` desktop process (`isTauri === true`, `connectedMode === "tauri"`), never Vite-only browser simulation (`!isTauriEnvironment()`).
2. **Zero API / MCP / Store Shortcuts for Actions:**
   - **NEVER** use `taktlight-mcp` tools (`patch_fixtures`, `trigger_scene`, `upsert_scene`, etc.) to set up state or perform workflow steps.
   - **NEVER** send HTTP REST or WebSocket requests to `127.0.0.1:37780` to drive the app *(the sole exception is testing the external client side of `docs/howto/api-and-mcp.md`, and even then, enabling Local API and configuring bearer auth MUST be done by clicking through `AutomationSettingsModal` in the real UI first)*.
   - **NEVER** call `invoke(...)`, `useTaktStore.getState().*` setters, or synthetic store patches inside WebView2 JS evaluation.
   - Every mutation must enter through real WebView2 user input: mouse clicks, hovers, pointer drags on canvases/splitters/sliders, keyboard presses, `<select>` selections, `<input type="file">` uploads, or real native menu clicks backed by `queue-dialog`.
3. **Allowed Passive Read-Only Observers:**
   - Live viewport screenshots captured via `ui-driver.mjs screenshot` and visually inspected with `read_file` (mandatory at key milestones of every workflow).
   - Visible DOM/accessibility snapshots (`ui-driver.mjs snapshot`).
   - WebView2 `console.error` and uncaught `pageerror` checks (zero errors tolerated).
   - Passive UDP wire sniffing on Art-Net `6454` / sACN `5568` (`node scripts/dmx-sniffer-cli.mjs` or `e2e/helpers/dmxSniffer.ts`).
   - Strictly read-only `window.__TAKTLIGHT_TEST__` queries via `ui-driver.mjs read-bridge` (`status`, `dmx`, `nonzero-dmx`, `patch`, `scenes`, `fx`, `timelines`, `cells`, `canvas-geometry`) to verify exact Rust 44 Hz DMX bytes, jitter SLAs, and canvas geometry after real UI interactions.

---

## Phase 1: Launch & Attach to the Real Tauri App

1. **Start TaktLight with WebView2 CDP (`127.0.0.1:9222`) and the Debug Dialog Queue:**
   - Run as a background command from `TaktLight/` (`npm run dev:debug` compiles Rust + starts Vite; `npm run dev:debug:prebuilt` uses `target/debug/taktlight-app.exe` if already up to date):
     ```powershell
     npm run dev:debug
     ```
   - Wait until stdout prints `TAKTLIGHT_CDP_READY http://127.0.0.1:9222`.
2. **Verify Native Tauri Attachment:**
   ```powershell
   node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs status
   ```
   Confirm `"isTauri": true`, `"connectedMode": "tauri"`, and 44 Hz `telemetry.tSec` advancing with `droppedFrames: 0`.

---

## Phase 2: Interactive CDP UI Driver (`scripts/ui-driver.mjs`)

Use [ui-driver.mjs](./scripts/ui-driver.mjs) to inspect and operate the live desktop window step-by-step while reading the target documentation page.

### Target Locator Syntax
`<target>` in any command accepts:
- `role:<role>:<name>` — accessible role + case-insensitive name (e.g., `role:button:Patch`, `role:menuitem:Open Project...`)
- `testid:<data-testid>` — exact `data-testid` (e.g., `testid:menu-file-btn`, `testid:fixture-grid-canvas`)
- `label:<aria-label>` — accessible input/control label (e.g., `label:Network Output Adapter`)
- `text:<visible text>` — visible text match (e.g., `text:Auto-Detect Roles`)
- `css:<selector>` — standard CSS selector
- `xy:<x>,<y>` — viewport client pixel coordinates (for 2D Stage Grid fixtures, 2D shader gizmos, Timeline clips, and `ENERGY` zone borders)

### Core Driver Commands (run from `TaktLight/`)

```powershell
# 1. Inspect open WebView2 windows (main + secondary ?popout= windows) and visible controls
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs windows
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs snapshot
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs snapshot --scope "[data-testid='park-inspector']"
# Target a secondary pop-out window on any command via --window <main|popout|popout:<panel>|<panel>|<index>>
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs status --window popout:monitor
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs click "testid:popout-blackout-btn" --window popout:monitor
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs click "testid:popout-redock-btn" --window popout:monitor

# 2. Capture live window screenshot and ALWAYS inspect visually via read_file
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs screenshot <scratch_dir>/step1.png

# 3. Real mouse clicks, right-clicks, double-clicks, hovers, and drags
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs click "role:button:Patch"
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs click "xy:420,310" --right
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs hover "testid:menu-file-recent-trigger"
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs drag "xy:400,260" "xy:520,310" --steps 10
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs wheel "testid:fixture-grid-canvas" 0 -240

# 4. Real typing, NumericSlider edits, dropdown selects, and keyboard shortcuts
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs fill "label:RED Channel Fader value" "255" --enter
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs select "label:Network Output Adapter" "offline"
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs press "Control+z"

# 5. Native OS File Dialog Workflows (Open Project, Save, Save As, Export/Import .takt.zip, Pick Audio)
# Queue the path first, then click the REAL File menu item in the UI!
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs queue-dialog "examples/starter_wash_rig.takt.xml"
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs click "testid:menu-file-btn"
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs click "testid:menu-file-open"

# 6. Synthesize a real 16-bit PCM multi-band WAV file for Timeline & Auto-Timeline testing
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs synth-wav <scratch_dir>/demo_128bpm.wav --duration 30 --bpm 128

# 7. Passive read-only verification of Rust 44 Hz DMX output & canvas coordinates
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs read-bridge nonzero-dmx 1
node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs read-bridge canvas-geometry
```

---

## Phase 3: Documented Workflow Execution Matrix

Read the exact Markdown instructions in the target documentation before touching the UI, then follow the documented steps **literally**—clicking only the menu names, button labels, tabs, and gestures named in the docs:

| Workflow Suite | Source Documentation | Key Real-UI Checks |
| :--- | :--- | :--- |
| **1. Quickstart End-to-End** | [docs/guide/quickstart.md](../../../docs/guide/quickstart.md) | NIC/Universe config → Patch `RLCV3` + `Auto-Detect Roles` + `Locate / Identify` → 2D Stage Grid drag/`Auto-Fit`/Group → OKLAB Palette + FX Block + Scene → `Live` pad trigger + Tempo/Sync Tap + Speed Master + `AUTO` pill → `File → Save` (`.takt.xml`) & `Export Bundle (.takt.zip)`. |
| **2. Starter Shows & Recovery** | [docs/guide/starter-shows.md](../../../docs/guide/starter-shows.md)<br>[docs/howto/troubleshooting.md](../../../docs/howto/troubleshooting.md) | Open curated `.takt.xml` shows from `examples/` via `File → Open Project...`, verify zero missing-asset errors, trigger scenes, verify `Open Recent` and unsaved-changes guard modal. |
| **3. Workspace Reference** | [docs/guide/workspaces.md](../../../docs/guide/workspaces.md) | Verify every documented tab (`Patch`, `Studio`, `Live`, `Fixtures`, `Monitor`), `TopStatusBar` (`File` / `View` / `Help` menus, `BLACKOUT`, `Grand Master`), split handles, and keyboard shortcuts modal (`?` / Help menu). |
| **4. Show Programming & Auto Timeline** | [docs/howto/show-programming.md](../../../docs/howto/show-programming.md) | Multi-stop OKLAB palette propagation; 1D Curve / Step Chase / 2D Spatial Shader gizmo drag-rotate-scale; Exclusive vs. Overlay Studio Banks & Scene Sequences; Energy Auto-Pilot bank roles & manual soft-override (`AUTO · PAUSED`); Auto Timeline (`synth-wav` → Music track → `Analyze` → Beat grid `×0.5`/`×2` → `ENERGY` strip `+` / resize / right-click split-merge-tier → `Generate` → Clip Automation Drawer → atomic `Ctrl+Z`); Custom OFL Fixture Builder (`New Fixture` → channels/matrix/modes → `Validate` → `Save`). |
| **5. Network, DMX Wire & Hardware** | [docs/howto/hardware-and-network.md](../../../docs/howto/hardware-and-network.md) | Universe Art-Net (`UDP 6454`) & sACN (`UDP 5568`) setup verified with `scripts/dmx-sniffer-cli.mjs`; `Monitor` Channel Park & `Clear Parked`; Hazer Safety panel arming/purge/cooldown UI; mark physical-only USB-DMX / hardware MIDI controller steps `SKIPPED_NO_HARDWARE` if no device is attached (while testing UI presets/soft-takeover toggles/port refresh). |
| **6. Local API Setup UI** | [docs/howto/api-and-mcp.md](../../../docs/howto/api-and-mcp.md) | Open `AutomationSettingsModal` from the real UI, verify default-disabled loopback (`127.0.0.1`) safety, toggle enable + bearer token in the UI, verify `/api/v1/health` responds with auth, then disable cleanly via UI. |

If the user specifies a single feature or guide section, execute that targeted workflow deeply; if asked for a full app workflow audit, execute Suites 1–6 systematically.

---

## Phase 4: Mismatch Triage — Fix Workflow vs. Adapt Documentation

Every discrepancy between the documented steps and real app behavior (`FAIL` or `FRICTION`) must be resolved—never left broken:

1. **Fix the App / UI Workflow (`CODE_FIX`)** when:
   - A documented control exists or is promised, but clicking/dragging/typing throws an error, silently fails, drops state, deadlocks, clips/overlaps visually, or produces wrong DMX output.
   - The workflow requires awkward, unintuitive workarounds or broken focus/keyboard behavior.
   - *Action:* Fix the root cause in `crates/taktlight-engine`, `src-tauri`, or `src/` following `GEMINI.md` rules, re-test interactively in the live Tauri app via `ui-driver.mjs` + visual `read_file` screenshot verification, **and** codify the workflow in a permanent Playwright Tauri CDP test (`e2e/tauri.smoke.spec.ts` or `e2e/*.tauri.spec.ts`) plus unit/component tests.
2. **Adapt the Documentation & Screenshots (`DOC_ADAPT`)** when:
   - The real app UI intentionally evolved (e.g., consolidated tabs, cleaner control placement, renamed button/menu item) and the live workflow operates cleanly and ergonomically.
   - *Action:* Update the step-by-step prose in `docs/guide/*.md` / `docs/howto/*.md`, synchronize `src/lib/helpLinks.ts` heading anchors, verify `node scripts/check-docs-links.mjs`, and refresh any stale screenshots in `docs/assets/screenshots/*.png` (`node scripts/capture-doc-screenshots.mjs` or live CDP screenshot), inspecting the updated image with `read_file`.
3. **Escalate Ambiguous Intent (`ASK_USER`)** when:
   - Both the documented design and the current app behavior are plausible product choices with non-obvious trade-offs. Ask the user before altering user-facing behavior.

---

## Phase 5: Teardown, Regression Gates & Report

1. **Restore Clean App State & Shut Down CDP Session:**
   - Ensure TX output is disabled, parked channels are cleared, and `dev:debug` background processes are terminated cleanly so ports `5173` and `9222` and temp dialog queue files are released.
2. **Run Mandatory Verification Gates (whenever code, tests, or docs changed):**
   ```powershell
   cargo test
   npx tsc --noEmit
   npm run test:coverage
   node scripts/check-docs-links.mjs
   ```
   *(And run `npm run test:e2e:tauri` while `dev:debug` is up whenever `e2e/` or app code changed.)*
3. **Output Workflow Verification Scorecard:**

| Workflow / Doc Section | Verdict | Real-UI Evidence (Screenshots / DMX / Telemetry) | Resolution Applied |
| :--- | :--- | :--- | :--- |
| *e.g. Quickstart §3 Patch Fixtures* | `PASS` / `FIXED_APP` / `ADAPTED_DOCS` / `SKIPPED_NO_HARDWARE` | Verified 4× RLCV3 patched, Locate drove Ch 1–4 to `255`, 0 console errors | Clickable `file://` links to code fix, E2E spec, or updated doc/screenshot |
