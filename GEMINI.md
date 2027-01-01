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

## 3. Data Schemas, Security & Multi-Surface Contracts

- **Versioned `.takt.xml` Backward Compatibility:** `ShowState` uses `CURRENT_SHOW_SCHEMA_VERSION` in `crates/taktlight-engine/src/show/xml/`. New XML elements/attributes must use `#[serde(default)]` and `skip_serializing_if` when empty so older `.takt.xml` shows load cleanly. Breaking schema changes require a pure migration function (`migrate_vX_to_vY`) and round-trip tests.
- **Bundled Offline Fixture Database Pack (`offline_fixtures.zip`):** Do not commit loose third-party Open Fixture Library or QLC+ directory trees to the repository. Ship the built-in `RLCV3` standard profile (`fixtures/user/rlcv3.json`), 5 first-party Generic static profiles, minimal synthetic test fixtures, and the single compressed release pack (`crates/taktlight-engine/assets/offline_fixtures.zip`, generated via `scripts/update-offline-fixture-pack.mjs` with attribution in `THIRD_PARTY_LICENSES.md`).
- **Four-Surface Contract Parity:** Keep authored commands, runtime actions, and DTOs (`EngineSnapshotDto`, `ShowSnapshotDto`) strictly synchronized across all four control surfaces:
  1. Tauri IPC (`src-tauri/src/{lib.rs,state/,commands/}`)
  2. Local HTTP/WebSocket API, OpenAPI 3.1 spec, and JSON Schemas (`src-tauri/src/api/{routes,ws,openapi,schemas}.rs`)
  3. MCP tool/resource definitions and stdio wrapper (`src-tauri/src/api/mcp.rs`, `crates/taktlight-mcp`)
  4. React/Zustand store and logic (`src/lib/*Logic.ts`, `src/store/{useTaktStore.ts,slices/}`, and generated `ts-rs` bindings in `src/types/generated/`)
- **Web Simulation Fallback:** Every Tauri IPC action added to `src/store/slices/` must provide a browser/simulation fallback when `isTauriEnvironment()` is false so Vite dev mode and Vitest component tests work without the native Tauri shell.
- **Local API & Bundle Security:** Bind the local HTTP/WS server (`src-tauri/src/api/mod.rs`) strictly to `127.0.0.1`, keep it disabled by default for venue network safety, and enforce optional `bearer_token` auth uniformly across REST, WebSocket, and `/mcp`. Enforce path-traversal rejection and SHA-256 manifest verification on `.takt.zip` archives (`crates/taktlight-engine/src/show/bundle.rs`).

---

## 4. UI & AGE Design System V1.0 Ground Rules

- **Binding UI, Modularity & Feature Uniformity Rules:** Follow `.agents/rules/ui-and-feature-uniformity.md` for all UI components, interaction patterns, canonical vocabulary, single-control-per-outcome ownership, and cross-surface feature completeness, and `.agents/rules/file-size-guardrails.md` for file-size budgets, module splitting, and shared UI primitives (`src/components/ui/`: `ScrollArea`, `Modal`, `NumberInput`).
- **Color Palette Tokens:** Use the configured Tailwind AGE Design System V1.0 tokens exclusively:
  - Surfaces: `void` (`#0A0F18`), `pitch` (`#0D1117`), `slate-dark` (`#111827`), `ink` (`#1A2030`), `slate` (`#1A2535`), `steel` (`#4A5A6A`).
  - Text: `fog` (`#8898A8`), `mist` (`#E8EEF6`), `frost` (`#F2F6FB`).
  - Accents: `ember` (`#FF5500`), `burnt` (`#D94400`), `cobalt` (`#2255AA`), `plum` (`#8833AA`), `pine` (`#1E6B35`), `signal` (`#CC0000`).
- **Typography:** Use local `@fontsource/dm-sans` (`font-sans`) for UI prose/headers and `@fontsource/fira-code` (`font-mono`) for numerical metrics, DMX addresses, BPM, timecodes, and status badges.
- **Layout Hierarchy:** Reserve the top bar strictly for global transport, live `44.0 Hz` telemetry, NIC/output status, Grand Master, and Blackout. Keep workspace navigation in the centered bottom navigation dock (`Fixtures`, `Patch`, `Studio`, `Live`, `Monitor`).
- **Uniform Control Heights & Zero-Noise Copy:** Size all interactive controls with explicit fixed heights (`h-5`..`h-9`, matching every `<button>`, `<input>`, `<select>`, `<HelpLink>`, and segmented wrapper in the same row via `inline-flex items-center justify-center`) rather than `py-*` padding. Omit restating subtitles, pointer/scroll hints, internal path parentheticals, and multi-sentence empty-state tutorials; keep empty states to one short phrase and place non-obvious details in `<HelpTooltip>` / `<HelpLink>`.

---

## 5. Testing, Cross-Platform Parity & Release Discipline

- **Test-First / Mandatory Verification:** Every Rust engine, API/MCP, or UI change must include unit or component tests and pass before completion:
  - Rust formatting & lint: `cargo fmt --all -- --check` and `cargo clippy --workspace --all-targets -- -D clippy::correctness`
  - Rust engine (unit, XML parity, UDP loopback, `proptest` property tests, `insta` golden frames, `ts-rs` binding sync, and synthetic OFL conformance): `cargo test -p taktlight-engine` (regenerate DTO bindings via `UPDATE_TS_BINDINGS=1 cargo test -p taktlight-engine ts_bindings_are_in_sync`)
  - Tauri backend & HTTP/WS/MCP API: `cargo test -p taktlight-app`
  - MCP stdio wrapper: `cargo test -p taktlight-mcp`
  - File-size budgets & Biome lint: `npm run check:file-sizes` and `npm run lint`
  - TypeScript typecheck: `npx tsc --noEmit`
  - Frontend test suite & V8 coverage gate (`vitest.config.ts` enforces `src/components/*.tsx` >= 95% lines/statements and >= 80% branches; `src/lib/*.ts` >= 85% lines and >= 78% branches; enforced in CI): `npm run test:coverage` (or `npm run test -- --run` for fast local iteration)
  - Browser Playwright smoke & layout audit: `npm run test:e2e:smoke`
- **Windows & Linux Parity:** Guard OS-specific behavior cleanly with `#[cfg(target_os = ...)]` (such as WASAPI vs. PipeWire/PulseAudio loopback in `crates/taktlight-engine/src/audio/live.rs` and thread scheduling in `crates/taktlight-engine/src/engine/runner.rs`), and keep `build-release.bat`, `scripts/build-linux-release.sh`, and `.github/workflows/{ci,release}.yml` aligned.
- **Keep Docs Current:** Every feature and drop after Drop 6 must update all affected documentation before the task is considered complete:
  - Technical & project docs: `docs/FEATURES.md`, `docs/ROADMAP.md`, `docs/ARCHITECTURE.md`, and `README.md`.
  - User manual & How-To guides: `docs/index.md`, `docs/guide/{quickstart,workspaces,starter-shows}.md`, and `docs/howto/{hardware-and-network,show-programming,api-and-mcp,troubleshooting}.md` (covering new workflows, API/MCP/WebSocket endpoints, `.takt.xml` elements, and troubleshooting entries).
  - Starter shows & contextual in-app help: update curated `.takt.xml` starter shows in `examples/` when applicable, keep `src/lib/helpLinks.ts` and contextual `<HelpLink>` buttons synchronized with heading anchors, and keep `mkdocs.yml` navigation in sync.
- **Branch Hygiene:** Always switch to `main` and pull the latest changes (`git checkout main; git pull --ff-only origin main`) before creating a new feature branch (`git checkout -b ...`); never branch off a stale local branch or work directly on `main`.
- **Versioning:** Release versions follow calendar versioning (`YYYY.M.D`, no leading zeros) synchronized via `scripts/sync-version.mjs` (`npm run version:sync`). Do not hand-edit divergent versions across `Cargo.toml`, `package.json`, `package-lock.json`, and `src-tauri/tauri.conf.json`.

---

## 6. Assistant Chat Style & Rule Maintenance

- Start directly with the answer; omit filler, preamble, and sycophancy.
- Keep technical explanations concise, factual, and linked to exact workspace files.
- **Workspace Rule & Skill Self-Improvement:** Follow `.agents/rules/customization-self-improvement.md` — when a critical defect (broken/stale instructions, contradiction, safety/regression gap, or repeated user correction) is detected in `.agents/rules/`, `.agents/skills/`, or `GEMINI.md`, append a concise opt-in prompt at the end of the turn and never edit without explicit user confirmation.
