---
name: release-changelog
description: >-
  Generate a standardized, copy-and-paste-ready Markdown changelog and GitHub Release
  notes for a TaktLight CalVer release from git history between the previous release
  tag and the target tag or branch. Use whenever preparing release notes, summarizing
  changes since the last release, or updating a GitHub Release description.
---

# TaktLight Standardized Release Changelog Generator

Use this procedure to produce a clean, copy-and-paste-ready Markdown changelog for a TaktLight CalVer release (`vYYYY.M.D`).

---

## Step 1: Identify the Release Range

Run these commands from the `TaktLight/` repository root (PowerShell-safe):

```powershell
git fetch origin --tags
git tag --sort=-creatordate | Select-Object -First 10
```

- **`PREV_TAG`**: The most recent published release tag *before* the target release (verify it has a published GitHub Release; ignore orphan/failed tags).
- **`TARGET_REF`**: The new release tag (e.g. `v2026.12.12`) or `origin/main` if the tag has not been created yet.
- **`VERSION`**: `TARGET_REF` without the leading `v` (e.g. `2026.12.12`).

---

## Step 2: Gather Verified Git History & Stats

Inspect merged PRs, non-merge commits, and diff stats for `PREV_TAG..TARGET_REF`:

```powershell
git log <PREV_TAG>..<TARGET_REF> --merges --oneline
git log <PREV_TAG>..<TARGET_REF> --no-merges --oneline
git diff --shortstat <PREV_TAG>..<TARGET_REF>
```

If any commit message is ambiguous, inspect its diff (`git show --stat <sha>`) before summarizing it. Never invent features, PR numbers, or fixes that are not in the commit range.

---

## Step 3: Categorize by User-Facing Impact

Consolidate related commits into concise, user-facing bullets (1–2 lines each) under these standard sections. **Omit any section that has no changes** rather than leaving it empty:

1. **`### ✨ New Features`** — User-facing capabilities, major drops, new UI workspaces, protocols, APIs, or CLI tools.
2. **`### 🐛 Bug Fixes`** — Engine, real-time loop, show/undo, API/MCP, audio, or UI defect fixes.
3. **`### ⚙️ Improvements & Cross-Platform`** — UX polish, performance, Linux/Windows parity, packaging, and build/release workflow fixes.
4. **`### 🧪 Testing, CI & Tooling`** — New test suites (`proptest`, `insta`, Vitest coverage gates, E2E), CI gates, documentation, and agent skills.

### Writing Rules
- Lead each bullet with a **bold short topic** followed by a concise factual description and PR reference when available (e.g., `(#16)`).
- Combine multiple commits that belong to the same feature or fix into a single clear bullet; do not dump raw git log lines.
- Avoid internal-only noise (e.g., minor typo or temporary fixup commits) unless it affects users or contributors.
- Keep technical terms exact (`Art-Net v4`, `sACN`, `.takt.xml`, `.takt.zip`, `OFL`, `MCP`, `taktlight-mcp`, `SHA256SUMS.txt`).

---

## Step 4: Output the Standardized Copy-and-Paste Template

Present the final changelog inside a **single fenced `markdown` code block** so the user can copy and paste it directly into GitHub Releases with one click. Do not put commentary inside the fenced block.

Use this exact structure:

````markdown
## TaktLight v<VERSION>

<1–2 sentence executive summary of the release highlights.>

**<N> PRs merged (<#PR list>) · <M> commits · <F> files changed (+<ins> / -<del> lines)**

---

### ✨ New Features
- **<Feature Name>:** <Concise user-facing summary.> (#<PR>)

### 🐛 Bug Fixes
- **<Subsystem>:** <Concise description of what was fixed.> (#<PR>)

### ⚙️ Improvements & Cross-Platform
- **<Area>:** <Concise description of improvement or platform parity change.> (#<PR>)

### 🧪 Testing, CI & Tooling
- **<Area>:** <Concise description of tests, coverage gates, CI, or docs.> (#<PR>)

---

### 📦 Downloads & Verification

**Windows (x64)**
- `TaktLight_<VERSION>_x64-setup.exe` — Windows NSIS installer (recommended)
- `taktlight-app.exe` — Portable standalone executable
- `taktlight-mcp.exe` — Standalone MCP stdio wrapper

**Linux (x64)**
- `TaktLight_<VERSION>_amd64.deb` — Debian/Ubuntu package
- `TaktLight_<VERSION>_amd64.AppImage` — Portable AppImage (`chmod +x` to run)
- `taktlight-mcp-linux-x64` — Standalone MCP stdio wrapper

**Verification**
- `SHA256SUMS.txt` — Combined SHA-256 verification hashes

> **Windows SmartScreen Notice:** This release is unsigned. On first launch, Windows SmartScreen may show an "Unknown publisher" warning; choose **More info → Run anyway** to proceed.

**Full Changelog:** https://github.com/nksb92/TaktLight/compare/<PREV_TAG>...v<VERSION>
````

---

## Step 5: Optional Sanity Check

Before delivering the block, verify:
- `<VERSION>` matches CalVer (`YYYY.M.D`, no leading zeros) and matches the synced manifests (`Cargo.toml`, `package.json`, `src-tauri/tauri.conf.json`).
- `<PREV_TAG>` is the last actually published release tag.
- Every PR number, file name, and count in the stats line matches the git commands from Step 2.
