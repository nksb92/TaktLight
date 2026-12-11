---
name: ofl-fixture-author
description: >-
  Author, expand, and validate Open Fixture Library (OFL) .json fixture profiles
  for TaktLight against its compile-time embedded OFL schemas, channel expanders,
  matrix pixelGroups, and color-wheel/strobe capabilities. Use when creating test
  fixtures, custom user fixture profiles, starter show bundles, or extending OFL
  trait support (such as 16-bit Pan/Tilt or moving heads).
---

# Author & Validate TaktLight OFL `.json` Fixture Profiles

TaktLight uses native Open Fixture Library (OFL) `.json` profiles validated completely offline against compile-time embedded JSON Schemas (`crates/taktlight-engine/src/ofl/`). Use this procedure when creating or debugging fixture profiles or extending TaktLight's OFL parser/expander.

## Repository Policy Guardrail

- **Never commit third-party OFL fixture libraries** into `TaktLight/`. Only the built-in `fixtures/user/rlcv3.json` profile and minimal purpose-built synthetic test fixtures belong in version control. User-authored profiles for personal rigs belong in the user's local OFL import folder or inside `.takt.zip` portable show bundles.

---

## Step 1: Conform to Embedded Offline OFL Schemas

`OfflineOflRetriever` (`crates/taktlight-engine/src/ofl/validator.rs`) validates every imported or Builder-generated `.json` file against the embedded schemas in `crates/taktlight-engine/schemas/ofl/`:
- `fixture.json` (root `$schema`: `https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json`)
- `definitions.json`, `channel.json`, `capability.json`, `matrix.json`, `wheel-slot.json`

Key structural requirements:
1. **Top-Level Metadata:** Provide valid `$schema`, `name`, `categories` (non-empty array of valid OFL categories), `meta` (`authors`, `createDate`, `lastModifyDate` in `YYYY-MM-DD`), `availableChannels`, and `modes`.
2. **Capabilities Coverage:** Multi-capability channels must cover the full DMX range `[0, 255]` (or `[0, 65535]` for 16-bit fine ranges) contiguously without overlaps or gaps (`dmxRange: [start, end]`).
3. **Supported Trait Mappings (`ofl/model.rs`, `ofl/expander.rs`):**
   - `Intensity` (master/cell dimmer)
   - `ColorIntensity` (`Red`, `Green`, `Blue`, `White`, `Amber`, `UV`, etc.)
   - `ShutterStrobe` (`Open`, `Closed`, `Strobe` with frequency/speed ranges—unlocks hardware strobe instead of the 11 Hz software dimmer strobe safety cap)
   - `WheelSlot` / `ColorPreset` (matched in **OKLAB** against slot colors defined in `wheels`)
   - 16-bit channels via `fineChannelAliases` (`coarse` + `fine` channel pairs)
4. **Multi-Cell / Pixel Bar Matrices (`ofl/matrix.rs`):**
   - Define `matrix` (`pixelKeys` 3D layout or `pixelCount` + `pixelGroups`) whenever any mode uses `insert: "matrixChannels"`.
   - Ensure every `templateChannels` key (`$pixelKey`) referenced in `channelOrder` exists and every named `repeatFor` group exists in `matrix.pixelGroups`.

---

## Step 2: Reference Implementation

Inspect `fixtures/user/rlcv3.json` and the unit tests in:
- `crates/taktlight-engine/src/ofl/validator.rs`
- `crates/taktlight-engine/src/ofl/expander.rs`
- `crates/taktlight-engine/src/ofl/matrix.rs`

Use these as structural templates so field casing, `$schema` URI, and capability attributes pass strict `jsonschema` validation on the first attempt.

---

## Step 3: Validate Offline via `taktlight-engine`

Never rely on eye-balling JSON. Validate every authored or modified fixture through both `ofl::validator` (schema compliance) and `ofl::expander` (mode channel expansion into TaktLight traits):

1. Run the OFL test suite from `TaktLight/`:
   ```powershell
   cargo test -p taktlight-engine ofl:: -- --nocapture
   ```
2. For a new fixture or new trait capability (e.g., Drop 6 `Pan` / `Tilt`), add a targeted test asserting:
   - `validate_ofl_fixture_json(raw_json)` returns `Ok(())` with zero `SchemaValidationIssue` entries.
   - Expanding every declared `mode` resolves the expected channel count, 1-based DMX offsets, 16-bit fine aliases, and cell matrix coordinates `(x, y)`.
   - Stage 4 quantization (`crates/taktlight-engine/src/frame/`) maps normalized linear trait values (`0.0..=1.0`) to exact expected DMX byte values (including `0.0` → DMX `0`).
