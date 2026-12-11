---
name: verify-runtime-e2e
description: >-
  Run end-to-end runtime verification across TaktLight's Playwright browser suite,
  UI layout audit, live Tauri WebView2 CDP harness, UDP Art-Net/sACN packet sniffer,
  and 44 Hz real-time jitter benchmark. Use when verifying UI layout, live Tauri IPC,
  DMX network packet output, or 44 Hz timing SLAs.
---

# TaktLight Runtime, E2E, Network & 44 Hz Timing Verification

Use this runbook to verify TaktLight beyond unit tests—covering real DOM/Canvas layout, native Tauri WebView2 IPC via CDP, live UDP Art-Net/sACN packets on the wire, and the 44 Hz real-time loop jitter SLA. Run all commands from the `TaktLight/` root.

## 1. Browser Simulation Playwright E2E & UI Layout Audit

Runs against Vite (`!isTauriEnvironment()` web simulation mode) using `playwright.config.ts`:

- **Full Browser E2E Suite (`e2e/taktlight.spec.ts`, `e2e/drop2-live-control.spec.ts`, etc.):**
  ```powershell
  npm run test:e2e
  ```
- **UI Layout & Overflow Audit (`e2e/ui-layout-audit.spec.ts`):**
  Audits top transport bar, bottom workspace dock, inspector panels, and canvas bounds across views for clipping, overlap, or AGE Design System regressions:
  ```powershell
  npm run test:ui-layout
  ```

---

## 2. Native Tauri Desktop E2E via CDP (`playwright.tauri.config.ts`)

Exercises the real Rust `taktlight-app` binary, native Tauri IPC, 44 Hz binary `Channel` frame streaming, and `window.__TAKTLIGHT_TEST__` bridge (`e2e/tauri.fixture.ts`, `e2e/tauri.smoke.spec.ts`).

1. **Launch TaktLight with WebView2 Remote Debugging (`127.0.0.1:9222`):**
   - Start from source (spawns Vite on `:5173` + debug Tauri binary with CDP enabled):
     ```powershell
     npm run dev:debug
     ```
   - Or use an already compiled debug binary (`target/debug/taktlight-app.exe`) to skip `cargo build`:
     ```powershell
     npm run dev:debug:prebuilt
     ```
   *(Custom ports can be set via `TAKTLIGHT_CDP_PORT` / `TAKTLIGHT_VITE_PORT` and `TAKTLIGHT_CDP_URL`.)*
2. **Run the Tauri Playwright Suite (in a second terminal while `dev:debug` is running):**
   ```powershell
   npm run test:e2e:tauri
   ```
3. **Shut down `dev:debug`** cleanly after the spec completes so ports `5173` and `9222` are released.

---

## 3. Live Art-Net v4 & sACN UDP Packet Sniffing (`scripts/dmx-sniffer-cli.mjs`)

Captures and decodes real UDP `ArtDmx` (`0x5000` on port `6454`) and ANSI E1.31 `sACN` (port `5568`, including priority, sequence, preview, and stream-termination flags) packets emitted by the 44 Hz engine:

```powershell
node scripts/dmx-sniffer-cli.mjs --duration 3000 --host 0.0.0.0 --artnet-port 6454 --sacn-port 5568
```

- Use alternate localhost/custom ports when testing side-by-side without root/firewall conflicts if configuring custom universe targets.
- Verify:
  - Steady ~44 packets/sec per active universe (`~22.7 ms` cadence).
  - Monotonic 8-bit sequence counter wraparound (`0..=255`).
  - Exact zero (`0`) on blacked-out channels and clean sACN `Stream_Terminated` (`bit 6`) burst on output stop.

---

## 4. 44 Hz Real-Time Loop Jitter Benchmark (`crates/taktlight-bench`)

Runs the standalone Rust timing benchmark (`run_realtime_loop_with_sink` against `MockPacketSink`) and enforces the hard SLA (`p99_jitter_us < 500.0` and `dropped_frames == 0`):

- **Quick Smoke Benchmark (e.g., 10 seconds during active iteration):**
  ```powershell
  cargo run --release -p taktlight-bench -- --duration-sec 10
  ```
- **Full Soak Benchmark (default 600 seconds / 10 minutes for runner, lock, or GC/thread-priority changes):**
  ```powershell
  cargo run --release -p taktlight-bench
  ```

Always pass `--release` (or verify `opt-level = 3` on `taktlight-engine`) so timing measurements reflect production codegen. If the command exits non-zero, inspect `crates/taktlight-engine/src/engine/runner.rs` and any recent `ArcSwap` / channel / lock touches on the `taktlight-44hz` path.
