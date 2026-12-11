---
name: bug-hunt
description: >-
  Hunt for functional, invariant, concurrency, state-sync, and edge-case bugs
  across TaktLight (Rust engine, Tauri backend, MCP bridge, and React/Zustand UI),
  prove every suspected bug with a failing automated reproduction test first, and
  only then apply and verify the minimal root-cause fix. Use whenever asked to find,
  audit, hunt, reproduce, or fix bugs in TaktLight.
---

# TaktLight Test-Verified Bug Hunt

Systematically uncover real defects in TaktLight, **prove each bug exists via a failing automated test on unmodified production code**, and then apply a minimal root-cause fix verified against the full test suite.

## Hard Invariant: Red Test Before Any Fix

1. **Never edit production code before observing a failing test** that reproduces the defect.
2. **Assert expected behavior, not broken behavior:** Write the reproduction test asserting what *should* happen so it fails cleanly against current code and becomes a permanent regression guard once fixed.
3. **Reject unverified hypotheses:** If the reproduction test passes on unmodified code, either the test does not exercise the faulty path or the hypothesis is a false positive. Refine the test or discard the hypothesis—never apply speculative fixes.
4. **Report-Only Mode:** If the user explicitly asks to *only* hunt/list bugs without fixing them yet, execute Phases 1 and 2 (leaving or stashing reproduction tests as requested) and pause before Phase 3. Otherwise, complete Phases 1 through 5.

---

## Phase 1: Scope & Fault-Surface Hunt

If the user specifies a subsystem, symptom, or file range, focus there. Otherwise, audit TaktLight's primary fault surfaces systematically:

### 1. Signal Pipeline & Determinism (`crates/taktlight-engine/src/{engine,mixer,fx,frame}`)
- **Color space boundaries:** `<ColorPalette>` gradient interpolation and color-wheel matching must occur in **OKLAB**; Stage 3 mixing (`HTP` / `LTP` / `Add` / `Scale`), palette crossfades, and Stage 4 RGBW extraction must occur in **linear sRGB (`f32`)**.
- **Single gamma & exact zero:** Fixture gamma ($\gamma$) applies **once** in Stage 4. Linear `0.0` must always quantize to DMX `0`, bypassing `min_dimmer_dmx` deadzone clamping.
- **Phase precision:** Time and beat positions must remain `f64` until wrapped modulo `1.0`; casting to `f32` prior to `rem_euclid(1.0)` / `% 1.0` causes long-session phase drift.
- **Determinism & hysteresis:** `Engine::evaluate_frame` must depend solely on `(RenderPlan, ClockInput, RuntimeControl, &mut QuantizerState)`. Check for unseeded RNG state or failure to reset sequential hysteresis on non-contiguous time jumps (`> 0.1 s`).
- **Software strobe safety cap:** Fixtures without hardware `ShutterStrobe` channels must cap software dimmer strobing at **11 Hz** (minimum 4 frames per 50% duty cycle at 44 Hz).
- **Universe & channel math:** Off-by-one 1-based vs. 0-based DMX addressing, 512-channel boundary clamping, 16-bit coarse/fine channel splitting, and overlapping fixture patch edge cases.

### 2. Two-Plane State, Undo/Redo & XML Schema (`crates/taktlight-engine/src/{show,state,ofl}`)
- **Reversible `ShowCommand` symmetry:** Applying a `ShowCommand` (`show/undo.rs`), calling `undo()`, and calling `redo()` must restore identical `ShowState`, increment `revision`, and recompile `RenderPlan`. Hunt for orphaned cross-references when deleting fixtures, groups, palettes, FX, or scenes referenced by timelines, MIDI mappings, or energy profiles.
- **`ShowState` vs. `RuntimeControl` leakage:** Live actions (triggers, Grand Master, Blackout, Channel Park, Tap Tempo, group dimmer overrides, `palette_override`) must only mutate `RuntimeControl` via `ArcSwap` without pushing undo entries or dirtying `.takt.xml`. Check stale IDs in `RuntimeControl` after authored entities are removed.
- **`.takt.xml` & `.takt.zip` compatibility:** Round-trip serialization/deserialization fidelity (`quick-xml` + `serde`), missing `#[serde(default)]` on optional fields, empty-collection serialization anomalies, schema migration (`migrate_vX_to_vY`) edge cases, and `.takt.zip` (`show/bundle.rs`) path-traversal rejection, asset relinking, and SHA-256 manifest verification.

### 3. Real-Time 44 Hz Loop, Clocks & Network/Hardware I/O (`crates/taktlight-engine/src/{protocol,audio,midi,sync}`, `src-tauri/src/live_io.rs`)
- **44 Hz thread non-blocking discipline:** Lock contention, blocking I/O, or channel backpressure inside the `22,727 us` loop (`FrameCreditGate` starvation or leaked credits).
- **Clock continuity:** `InterpolatedAudioClock` sign/unit mismatches on `latency_offset_ms`, negative timeline time clamping, or `BeatClockAnchor` phase discontinuities when tapping/changing BPM or multipliers.
- **Art-Net / sACN / Offline fallback:** Packet header byte ordering, sACN priority/sequence wraparound and stream-termination flags, unicast/multicast routing, and `OfflineSink` reconnection recovery.

### 4. Four-Surface Contracts, Local API Security & Web Fallback (`src-tauri/src/`, `crates/taktlight-mcp/`, `src/store/useTaktStore.ts`, `src/lib/*Logic.ts`, `src/components/`)
- **Four-surface contract drift:** Field names, enum representations, unit scales (ms vs. s, 0–1 vs. 0–255 vs. 0–100%), or nullable fields diverging across Tauri IPC (`src-tauri/src/lib.rs`), HTTP/WS/OpenAPI (`src-tauri/src/api/{routes,ws,openapi,schemas}.rs`), MCP tools (`src-tauri/src/api/mcp.rs`, `crates/taktlight-mcp`), and frontend store/logic (`src/lib/*Logic.ts`, `src/store/useTaktStore.ts`).
- **Local API auth & loopback safety:** Missing `check_auth` guards on REST, WebSocket, or `/mcp` endpoints, or binding outside `127.0.0.1`.
- **Web simulation parity:** Missing or divergent `!isTauriEnvironment()` fallback branches in `useTaktStore.ts` causing browser dev mode or component tests to behave differently from native Tauri IPC.
- **UI & interaction edge cases:** Stale Zustand closures across async `invoke()` calls, `NumericSlider` min/max/step/NaN typed-input clamping and reset behavior, keyboard shortcut conflicts while typing in inputs, and timeline clip drag/trim boundary math.

---

## Phase 2: Reproduce & Prove with a Failing Test (Red Gate)

For each candidate bug, write a focused deterministic test in the closest existing test module (or a dedicated test file) using the production code path:

| Layer | Where to Add Test | Targeted Verification Command (run from `TaktLight/`) |
| :--- | :--- | :--- |
| **Rust Engine** (`taktlight-engine`) | `#[cfg(test)]` in module or `crates/taktlight-engine/tests/*.rs` (`#[test]` or `proptest!`) | `cargo test -p taktlight-engine <test_name> -- --nocapture` |
| **Tauri Backend / HTTP & WS API** (`taktlight-app`) | `#[cfg(test)]` in `src-tauri/src/**` | `cargo test -p taktlight-app <test_name> -- --nocapture` |
| **MCP Crate** (`taktlight-mcp`) | `#[cfg(test)]` in `crates/taktlight-mcp/src/**` | `cargo test -p taktlight-mcp <test_name> -- --nocapture` |
| **Frontend Logic / Store / UI** | `src/**/*.test.ts` or `src/**/*.test.tsx` (Vitest + Testing Library) | `npx vitest run <path/to/file.test.ts> -t "<test_name>"` |
| **Browser / Layout E2E** | `e2e/*.spec.ts` (Playwright, only when real DOM layout/canvas is required) | `npx playwright test <e2e/spec.ts> -g "<test_name>"` |

### Red-Gate Checklist
1. Run the targeted test command **before** touching any production code.
2. Record the exact assertion failure message.
3. Verify the failure occurs for the **exact causal reason** predicted (not a compile error, mock misconfiguration, or unrelated panic).
4. If the test passes, **stop**: re-examine the code path. Either tighten the reproduction inputs (or use `proptest!` to shrink a counterexample) or drop the false positive.

---

## Phase 3: Apply Minimal Root-Cause Fix (Green Gate)

Once the bug is proven by a failing test:

1. Implement the smallest clean fix addressing the root cause—not a superficial symptom clamp.
2. Enforce all `GEMINI.md` architectural rules:
   - Keep real-time DMX/DSP/FX math strictly in `crates/taktlight-engine`.
   - Route authored mutations exclusively through reversible `ShowCommand` variants.
   - Maintain four-surface contract parity (Tauri IPC, HTTP/WS/OpenAPI, MCP, and React/Zustand) plus `!isTauriEnvironment()` fallbacks.
   - Use AGE Design System V1.0 Tailwind tokens (`void`, `pitch`, `slate-dark`, `ink`, `slate`, `steel`, `fog`, `mist`, `frost`, `ember`, `burnt`, `cobalt`, `plum`, `pine`, `signal`) and `font-sans` / `font-mono` for any UI fix.
3. Re-run the targeted reproduction test **without weakening its assertion** and confirm it transitions from **FAIL → PASS**.

---

## Phase 4: Full Regression Verification

After fixing all verified bugs in the batch, run the full repository verification suite from `TaktLight/`:

```powershell
cargo test -p taktlight-engine
cargo test -p taktlight-app
cargo test -p taktlight-mcp
npx tsc --noEmit
npm run test -- --run
```

*(If `e2e/` or layout code was affected, also run the relevant Playwright spec.)*

All suites must pass with zero regressions. If user-facing behavior, `.takt.xml` schema attributes, or pipeline contracts changed, update `docs/FEATURES.md`, `docs/ARCHITECTURE.md`, or `docs/ROADMAP.md` accordingly.

---

## Phase 5: Bug Hunt Report Format

Present findings concisely using this structure for every verified bug:

- **Bug:** Short descriptive title
- **Location:** Clickable `file://` link with line range
- **Root Cause:** Exact mechanism and invariant violated
- **Test Proof (Red → Green):**
  - *Test:* Clickable `file://` link to the new test function/case
  - *Before Fix (Red):* Exact failing assertion / counterexample observed
  - *After Fix (Green):* Passing status + full regression suite counts
- **Fix Applied:** Concise summary of the production change

If candidate areas were audited and proven clean (or suspected bugs were refuted during Phase 2), list the audited modules briefly under **Clean / Refuted Checks** (and remove any temporary passing throwaway probes unless they add meaningful missing coverage).
