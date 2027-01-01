#!/usr/bin/env node
/**
 * TaktLight Anti-Monolith File-Size Guardrail (#92)
 *
 * Enforces production line budgets across React components, TypeScript modules,
 * and Rust source files, with a strict non-growing allowlist for legacy Tier 2/3 files.
 */
import fs from "node:fs";
import path from "node:path";

const BUDGETS = {
  component: 1050, // src/components/**/*.{ts,tsx}
  tsModule: 1250,  // src/lib/*.ts, src/store/**/*.ts, src/*.ts(x)
  rustProd: 1250,  // crates/**/*.rs, src-tauri/src/**/*.rs (excluding #[cfg(test)])
};

// Shrinking legacy allowlist (pinned ceilings — must never grow or add new entries)
const LEGACY_ALLOWLIST = {
  "src/lib/mixerLogic.ts": 4650,
  "src/components/PatchView.tsx": 3760,
  "src/components/FixtureGrid2D.tsx": 2620,
  "crates/taktlight-engine/src/audio/live.rs": 2400,
  "src-tauri/src/api/routes.rs": 2410,
  "crates/taktlight-engine/src/audio/autopilot.rs": 2320,
  "src-tauri/src/api/mcp.rs": 2195,
  "src/components/LiveControlView.tsx": 2030,
  "src/lib/oflBuilder.ts": 1780,
  "crates/taktlight-engine/src/show/auto_timeline.rs": 1660,
  "src/components/FixtureCreatorView.tsx": 1660,
  "src/lib/fixtureCatalogLogic.ts": 1610,
  "src/components/PalettesAndControls.tsx": 1500,
  "crates/taktlight-engine/src/audio/mod.rs": 1490,
  "crates/taktlight-engine/src/midi/mod.rs": 1910,
  "crates/taktlight-engine/src/show/undo.rs": 1380,
  "src/components/EnergyAutoPilotPanel.tsx": 1350,
  "crates/taktlight-engine/src/protocol/usb_dmx.rs": 1340,
  "crates/taktlight-engine/src/ofl/creator.rs": 1350,
  "crates/taktlight-engine/src/engine/runner.rs": 1280,
  "src/components/TopStatusBar.tsx": 1280,
  "src/components/TimelineRightInspector.tsx": 1210,
};

const IGNORED_DIRS = new Set([
  "node_modules",
  "dist",
  "target",
  "__tests__",
  "generated",
  "test",
  "tests",
  "examples",
]);

function walk(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walk(full, exts, out);
    } else if (
      exts.some((ext) => entry.name.endsWith(ext)) &&
      !entry.name.includes(".test.") &&
      entry.name !== "tests.rs"
    ) {
      out.push(full);
    }
  }
  return out;
}

function countProdLines(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const lines = raw.split(/\r?\n/);
  if (filePath.endsWith(".rs")) {
    const testIdx = lines.findIndex((l) => l.trim() === "#[cfg(test)]");
    if (testIdx !== -1) return testIdx;
  }
  return lines.length;
}

function budgetFor(relPath) {
  if (relPath.endsWith(".rs")) return BUDGETS.rustProd;
  if (relPath.startsWith("src/components/")) return BUDGETS.component;
  return BUDGETS.tsModule;
}

const files = [
  ...walk("src", [".ts", ".tsx"]),
  ...walk("crates", [".rs"]),
  ...walk("src-tauri/src", [".rs"]),
];

const violations = [];
const staleAllowlist = [];

for (const file of files) {
  const rel = path.relative(process.cwd(), file).replace(/\\/g, "/");
  const prodLines = countProdLines(file);
  const baseBudget = budgetFor(rel);
  const allowCap = LEGACY_ALLOWLIST[rel];

  if (allowCap !== undefined) {
    if (prodLines > allowCap) {
      violations.push(
        `${rel}: ${prodLines} prod lines exceeds legacy allowlist cap ${allowCap} (extract submodules instead of growing legacy monoliths)`,
      );
    } else if (prodLines <= baseBudget) {
      staleAllowlist.push(
        `${rel}: ${prodLines} prod lines is now <= ${baseBudget}; remove from LEGACY_ALLOWLIST`,
      );
    }
  } else if (prodLines > baseBudget) {
    violations.push(
      `${rel}: ${prodLines} prod lines exceeds budget ${baseBudget} (split into smaller modules per .agents/rules/file-size-guardrails.md)`,
    );
  }
}

for (const rel of Object.keys(LEGACY_ALLOWLIST)) {
  if (!fs.existsSync(rel)) {
    staleAllowlist.push(`${rel}: file no longer exists; remove from LEGACY_ALLOWLIST`);
  }
}

if (staleAllowlist.length > 0) {
  console.log("Notice — stale LEGACY_ALLOWLIST entries that can be pruned:");
  for (const msg of staleAllowlist) console.log(`  - ${msg}`);
}

if (violations.length > 0) {
  console.error("\nFile-size guardrail FAILED:");
  for (const v of violations) console.error(`  ✗ ${v}`);
  process.exit(1);
}

console.log(
  `File-size guardrail PASSED (${files.length} production files checked, ${Object.keys(LEGACY_ALLOWLIST).length} legacy allowlist entries within caps).`,
);
