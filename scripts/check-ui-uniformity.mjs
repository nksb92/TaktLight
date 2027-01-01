#!/usr/bin/env node
/**
 * TaktLight UI Uniformity Guardrail
 *
 * Enforces AGE Design System V1.0 token purity, canonical primitives,
 * border consistency, and keyboard focus-visible discipline across
 * production React components (`src/components/**`).
 */
import fs from "node:fs";
import path from "node:path";

const IGNORED_DIRS = new Set(["__tests__", "node_modules", "dist"]);

const STOCK_TAILWIND_RE =
  /\b(?:bg|text|border|ring|from|via|to|fill|stroke|accent|divide|outline|shadow|placeholder)-(?:amber|yellow|orange|red|rose|pink|sky|blue|indigo|purple|violet|emerald|green|teal|cyan|gray|zinc|neutral|stone)(?:-\d{2,3})?(?:\/\d+)?\b/g;

const RAW_CHECKBOX_RE = /type=["']checkbox["']/;
const RAW_RANGE_RE = /type=["']range["']/;
const BORDER_15_RE = /\bborder-\[1\.5px\]/;
const BARE_OUTLINE_NONE_RE = /\boutline-none\b/;
const FOCUS_VISIBLE_RE = /\bfocus-visible:/;

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walk(full, out);
    } else if (
      (entry.name.endsWith(".tsx") || entry.name.endsWith(".ts")) &&
      !entry.name.includes(".test.")
    ) {
      out.push(full);
    }
  }
  return out;
}

const files = walk("src/components");
const violations = [];

for (const file of files) {
  const rel = path.relative(process.cwd(), file).replace(/\\/g, "/");
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;

    const stockMatches = line.match(STOCK_TAILWIND_RE);
    if (stockMatches) {
      violations.push(
        `${rel}:${lineNo}: prohibited stock-Tailwind color class(es) [${[...new Set(stockMatches)].join(", ")}] — use AGE tokens (void, pitch, slate-dark, ink, slate, steel, fog, mist, frost, ember, burnt, cobalt, plum, pine, signal)`,
      );
    }

    if (rel !== "src/components/Switch.tsx" && RAW_CHECKBOX_RE.test(line)) {
      violations.push(
        `${rel}:${lineNo}: raw <input type="checkbox"> is prohibited — use <Switch> from src/components/Switch.tsx`,
      );
    }

    if (rel !== "src/components/NumericSlider.tsx" && RAW_RANGE_RE.test(line)) {
      violations.push(
        `${rel}:${lineNo}: raw <input type="range"> is prohibited — use <NumericSlider> from src/components/NumericSlider.tsx`,
      );
    }

    if (BORDER_15_RE.test(line)) {
      violations.push(
        `${rel}:${lineNo}: border-[1.5px] pane-shell drift — use standard 1px border (border border-steel)`,
      );
    }

    if (BARE_OUTLINE_NONE_RE.test(line) && !FOCUS_VISIBLE_RE.test(line)) {
      violations.push(
        `${rel}:${lineNo}: bare outline-none without focus-visible:* indicator — add focus-visible:ring-1 focus-visible:ring-ember`,
      );
    }
  }
}

if (violations.length > 0) {
  console.error("\nUI uniformity guardrail FAILED:");
  for (const v of violations) console.error(`  ✗ ${v}`);
  process.exit(1);
}

console.log(
  `UI uniformity guardrail PASSED (${files.length} component files checked: 0 stock-Tailwind hues, 0 raw checkboxes/ranges, 0 border-[1.5px], 0 bare outline-none).`,
);
