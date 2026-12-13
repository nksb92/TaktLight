import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = process.cwd();
const DOCS_DIR = path.resolve(REPO_ROOT, "docs");

function slugifyHeading(raw) {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, "")
    .replace(/&amp;|&/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function extractHeadingSlugs(markdown) {
  const slugs = new Set();
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (match) {
      slugs.add(slugifyHeading(match[1]));
    }
  }
  return slugs;
}

function listNonArchivedDocs(dir, relPrefix = "") {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (rel === "archive") continue;
      results.push(...listNonArchivedDocs(path.join(dir, entry.name), rel));
    } else if (entry.name.endsWith(".md")) {
      results.push(rel);
    }
  }
  return results;
}

const errors = [];

// 1. Validate every HELP_TOPICS docFile + anchor in src/lib/helpLinks.ts
const helpLinksSrc = fs.readFileSync(
  path.resolve(REPO_ROOT, "src/lib/helpLinks.ts"),
  "utf8",
);
const topicBlockRegex = /(\w+):\s*\{([^}]*)\}/g;
let topicCount = 0;
for (const match of helpLinksSrc.matchAll(topicBlockRegex)) {
  const [, topicId, body] = match;
  const docFileMatch = /docFile:\s*"([^"]+)"/.exec(body);
  if (!docFileMatch) continue;
  const docFile = docFileMatch[1];
  const anchor = /anchor:\s*"([^"]+)"/.exec(body)?.[1];
  topicCount += 1;
  const fullPath = path.resolve(DOCS_DIR, docFile);
  if (!fs.existsSync(fullPath)) {
    errors.push(`HELP_TOPICS.${topicId}: missing docs/${docFile}`);
    continue;
  }
  if (anchor) {
    const slugs = extractHeadingSlugs(fs.readFileSync(fullPath, "utf8"));
    if (!slugs.has(anchor)) {
      errors.push(
        `HELP_TOPICS.${topicId}: anchor '#${anchor}' not found in docs/${docFile}`,
      );
    }
  }
}
if (topicCount < 10) {
  errors.push(`Expected >= 10 HELP_TOPICS entries, parsed ${topicCount}`);
}

// 2. Validate every .md entry in mkdocs.yml nav & ensure no non-archived docs/*.md is orphaned
const mkdocsRaw = fs.readFileSync(path.resolve(REPO_ROOT, "mkdocs.yml"), "utf8");
const navFiles = Array.from(
  mkdocsRaw.matchAll(/:\s+([a-zA-Z0-9_/-]+\.md)\s*$/gm),
).map((m) => m[1]);
const navSet = new Set(navFiles);
if (navFiles.length < 8) {
  errors.push(`Expected >= 8 nav markdown files in mkdocs.yml, found ${navFiles.length}`);
}
for (const rel of navFiles) {
  if (!fs.existsSync(path.resolve(DOCS_DIR, rel))) {
    errors.push(`mkdocs.yml nav references missing file: docs/${rel}`);
  }
}
const nonArchivedDocs = listNonArchivedDocs(DOCS_DIR);
for (const rel of nonArchivedDocs) {
  if (!navSet.has(rel)) {
    errors.push(`Unreferenced doc file 'docs/${rel}' is missing from mkdocs.yml nav (or exclude_docs)`);
  }
}

// 3. Validate all relative markdown links and HTML <img>/<source> assets across README, examples, and all published docs
const filesToCheck = [
  "README.md",
  "examples/README.md",
  ...nonArchivedDocs.map((rel) => `docs/${rel}`),
];

function checkTarget(rel, filePath, target, enforceInsideDocs) {
  if (
    !target ||
    target.startsWith("http://") ||
    target.startsWith("https://") ||
    target.startsWith("mailto:")
  ) {
    return;
  }
  const [pathPart, anchorPart] = target.split("#");
  const resolved = pathPart
    ? path.resolve(path.dirname(filePath), pathPart)
    : filePath;
  if (!fs.existsSync(resolved)) {
    errors.push(`Broken link '${target}' in ${rel}`);
    return;
  }
  if (enforceInsideDocs && pathPart && !resolved.startsWith(DOCS_DIR + path.sep) && resolved !== DOCS_DIR) {
    errors.push(`MkDocs link escapes docs/ directory: '${target}' in ${rel}`);
  }
  if (anchorPart && resolved.endsWith(".md")) {
    const slugs = extractHeadingSlugs(fs.readFileSync(resolved, "utf8"));
    if (!slugs.has(anchorPart)) {
      errors.push(`Broken anchor '#${anchorPart}' in '${target}' from ${rel}`);
    }
  }
}

for (const rel of filesToCheck) {
  const filePath = path.resolve(REPO_ROOT, rel);
  if (!fs.existsSync(filePath)) {
    errors.push(`Missing expected doc file: ${rel}`);
    continue;
  }
  const enforceInsideDocs = rel.startsWith("docs/");
  const raw = fs.readFileSync(filePath, "utf8");
  let inFence = false;
  for (const line of raw.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    for (const m of line.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      checkTarget(rel, filePath, m[1].trim(), enforceInsideDocs);
    }
    for (const m of line.matchAll(/\b(?:src|srcset)="([^"]+)"/g)) {
      checkTarget(rel, filePath, m[1].trim(), enforceInsideDocs);
    }
  }
}

if (errors.length > 0) {
  console.error("Documentation integrity check FAILED:");
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `Documentation integrity check PASSED (${topicCount} in-app help topics, ${navFiles.length} mkdocs nav pages, ${filesToCheck.length} markdown files verified).`,
);
