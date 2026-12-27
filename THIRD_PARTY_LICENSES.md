# Third-Party Licenses & Notices

TaktLight embeds a compressed offline fixture profile database (`crates/taktlight-engine/assets/offline_fixtures.zip`) generated from the following upstream open-source fixture libraries.

---

## 1. Open Fixture Library (OFL)

- **Project:** [Open Fixture Library](https://github.com/OpenLightingProject/open-fixture-library)
- **License:** MIT License (code & schemas) / CC-BY-4.0 (fixture definitions)
- **Attribution:** Fixture definitions authored by the Open Fixture Library contributors (`https://open-fixture-library.org/`). Individual fixture `meta.authors` metadata is preserved inside each profile.

---

## 2. Q Light Controller Plus (QLC+) Fixture Definitions

- **Project:** [QLC+ (`mcallegari/qlcplus`)](https://github.com/mcallegari/qlcplus)
- **License:** Apache License, Version 2.0 (`http://www.apache.org/licenses/LICENSE-2.0`)
- **Attribution:** QLC+ `.qxf` fixture definitions authored by Massimo Callegari and the QLC+ community, converted to TaktLight's OFL schema format via `taktlight-engine::ofl::qxf` with original author attribution preserved in `meta.authors`.

---

## 3. GDTF (DIN SPEC 15800)

- **Format:** General Device Type Format (`https://gdtf-share.com/`)
- **Usage:** TaktLight does not bundle third-party GDTF files; users may optionally import their own local `.gdtf` files on the fly using `taktlight-engine::ofl::gdtf`.
