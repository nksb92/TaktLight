# TaktLight — Repository Ground Rules

TaktLight is an offline-first, Ethernet-native DMX512 lighting controller and show designer built with **Tauri v2 (Rust + React/TypeScript)**. Every change in this repository must follow the architecture invariants, UX conventions, and verification rules below.

---

## 1. Architecture & Real-Time Boundaries

- **Rust computes, React edits:** Never evaluate DMX frames, run effect oscillators, perform audio DSP, or transmit network packets in TypeScript/React. All real-time math, mixing, quantization, audio analysis, and Art-Net/sACN I/O belong in `crates/taktlight-engine` (pure Rust, zero Tauri or UI dependencies).
- **Two-Plane State Split (`ShowState` vs. `RuntimeControl`):**
  - *Authored state (`ShowState`)*: Patch, palettes, groups, FX library, scenes, timelines, MIDI mappings, and energy profiles. All mutations must go through reversible `ShowCommand` variants in `crates/taktlight-engine/src/show/undo.rs`, bump `revision`, and publish a newly compiled immutable `RenderPlan` via `ArcSwap`.
  - *Live runtime state (`RuntimeControl`)*: Scene triggers/releases, Grand Master, Blackout, Channel Park, Tap/Sync Tempo, speed multipliers/freeze, flash/strobe, group dimmer overrides, live audio metrics, Energy Auto-Pilot state, and `palette_override`. Live mutations update `ArcSwap<RuntimeControl>` directly without pushing Undo entries, recompiling `RenderPlan`, or dirtying `.takt.xml`.
- **44 Hz Loop Discipline:** Never block the `taktlight-44hz` thread on IPC, disk I/O, or long locks. Preserve absolute-deadline pacing (`22,727 us`), non-blocking sACN stream termination pacing, and credit-gated binary frame streaming (`FrameCreditGate`).
- **Offline-First & Zero Cloud Dependencies:** No remote fonts, CDNs, telemetry, or online schema fetches. Embed OFL JSON schemas at compile time and maintain automatic `OfflineSink` fallback with periodic NIC reconnection when no Ethernet adapter is connected.
- **Single Master Clock per Mode:** Timeline playback derives time from `InterpolatedAudioClock` (with signed per-machine `latency_offset_ms`). Live/scene playback derives time from monotonic `Instant` and phase-continuous `BeatClockAnchor`.

---

## 2. Signal Pipeline & Determinism Invariants

- **Color Spaces:** Interpolate `<ColorPalette>` gradients and perform color-wheel slot matching in **OKLAB**; perform Stage 3 mixing (`HTP` / `LTP` / `Add` / `Scale`), palette crossfades, and Stage 4 RGBW extraction in **linear sRGB (`f32`)**.
- **Single Gamma & Exact Zero:** Apply fixture gamma ($\gamma$) **exactly once** in Stage 4. A `0.0` linear input must always quantize to DMX `0` (bypassing `min_dimmer_dmx` deadzone clamping).
- **Phase Precision:** Keep time and beat coordinates in `f64` until wrapped modulo `1.0`; cast only the wrapped phase to `f32`.
- **Deterministic Evaluation:** `Engine::evaluate_frame` must be a deterministic function of `(RenderPlan, ClockInput, RuntimeControl, &mut QuantizerState)`. Use seeded hashing for randomness rather than global RNG state, and reset sequential hysteresis on non-contiguous time jumps (`> 0.1 s`).
- **Software Strobe Safety Cap:** Fixtures without hardware `ShutterStrobe` channels cap software dimmer strobing at **11 Hz** (minimum 4 frames per 50% duty cycle at 44 Hz).

---

## 3. Data Schemas, Fixtures & IPC Contracts

- **Versioned `.takt.xml` Backward Compatibility:** `ShowState` uses `CURRENT_SHOW_SCHEMA_VERSION` (`1.2`). New XML elements/attributes must use `#[serde(default)]` and `skip_serializing_if` when empty so older `.takt.xml` shows load cleanly. Breaking schema changes require a pure migration function (`migrate_vX_to_vY`) and round-trip tests.
- **No Bundled Third-Party OFL Libraries:** Do not commit third-party Open Fixture Library collections to the repository. Ship only the built-in `RLCV3` standard profile (`fixtures/user/rlcv3.json`) and minimal test fixtures.
- **Strict Rust ↔ TypeScript Contract Parity:** Keep `src-tauri/src/lib.rs` commands/DTOs (`EngineSnapshotDto`, `ShowSnapshotDto`), `src/lib/*Logic.ts`, and `src/store/useTaktStore.ts` strictly synchronized.
- **Web Simulation Fallback:** Every Tauri IPC action added to `useTaktStore.ts` must provide a browser/simulation fallback when `isTauriEnvironment()` is false so Vite dev mode and Vitest component tests work without the native Tauri shell.

---

## 4. UI & AGE Design System V1.0 Ground Rules

- **Color Palette Tokens:** Use the configured Tailwind AGE Design System V1.0 tokens exclusively:
  - Surfaces: `void` (`#0A0F18`), `pitch` (`#0D1117`), `slate-dark` (`#111827`), `ink` (`#1A2030`), `slate` (`#1A2535`), `steel` (`#4A5A6A`).
  - Text: `fog` (`#8898A8`), `mist` (`#E8EEF6`), `frost` (`#F2F6FB`).
  - Accents: `ember` (`#FF5500`), `burnt` (`#D94400`), `cobalt` (`#2255AA`), `plum` (`#8833AA`), `pine` (`#1E6B35`), `signal` (`#CC0000`).
- **Typography:** Use local `@fontsource/dm-sans` (`font-sans`) for UI prose/headers and `@fontsource/fira-code` (`font-mono`) for numerical metrics, DMX addresses, BPM, timecodes, and status badges.
- **Layout Hierarchy:** Reserve the top bar strictly for global transport, live `44.0 Hz` telemetry, NIC/output status, Grand Master, and Blackout. Keep workspace navigation in the centered bottom navigation dock (`Patch`, `Studio`, `Live Control`, `Timeline`, `Fixtures`, `Monitor`).
- **Low Copy Density:** Avoid long explanatory paragraphs inside inspector panels. Prefer concise labels, direct numeric readouts, `NumericSlider` controls (supporting typed values and reset), and `HelpTooltip` popovers for contextual explanations.

---

## 5. Testing, Verification & Documentation Discipline

- **Test-First / Mandatory Verification:** Every Rust engine or UI change must include unit or component tests and pass before completion:
  - Rust engine: `cargo test -p taktlight-engine --lib`
  - Tauri backend: `cargo test -p taktlight-app`
  - TypeScript typecheck: `npx tsc --noEmit`
  - Frontend test suite: `npm run test -- --run`
- **Keep Docs Current:** Update `docs/FEATURES.md`, `docs/ROADMAP.md`, `docs/ARCHITECTURE.md`, and `README.md` whenever user-facing capabilities, `.takt.xml` elements, or runtime pipelines change.
- **Versioning:** Release versions follow calendar versioning (`YYYY.M.D`) synchronized via `scripts/sync-version.mjs` (`build-release.bat`). Do not hand-edit divergent versions across `Cargo.toml`, `package.json`, and `src-tauri/tauri.conf.json`.

---

## 6. Assistant Chat Style

- Start directly with the answer; omit filler, preamble, and sycophancy.
- Keep technical explanations concise, factual, and linked to exact workspace files.
