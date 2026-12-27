#!/usr/bin/env node
/**
 * Refreshes `crates/taktlight-engine/assets/offline_fixtures.zip` from upstream
 * Open Fixture Library (MIT / CC-BY-4.0) and QLC+ (Apache-2.0) fixture definitions.
 *
 * Usage:
 *   node scripts/update-offline-fixture-pack.mjs
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "..");
const tmpDir = path.join(os.tmpdir(), "taktlight_offline_fixture_pack_build");
const oflRepo = path.join(tmpDir, "ofl");
const qlcRepo = path.join(tmpDir, "qlcplus");
const outputZip = path.join(
  repoRoot,
  "crates",
  "taktlight-engine",
  "assets",
  "offline_fixtures.zip",
);

fs.rmSync(tmpDir, { recursive: true, force: true });
fs.mkdirSync(tmpDir, { recursive: true });

console.log("[1/3] Sparse-cloning Open Fixture Library...");
execFileSync(
  "git",
  [
    "clone",
    "--depth",
    "1",
    "--filter=blob:none",
    "--sparse",
    "https://github.com/OpenLightingProject/open-fixture-library.git",
    oflRepo,
  ],
  { stdio: "inherit" },
);
execFileSync("git", ["-C", oflRepo, "sparse-checkout", "set", "fixtures"], {
  stdio: "inherit",
});

console.log("[2/3] Sparse-cloning QLC+ fixtures...");
execFileSync(
  "git",
  [
    "clone",
    "--depth",
    "1",
    "--filter=blob:none",
    "--sparse",
    "https://github.com/mcallegari/qlcplus.git",
    qlcRepo,
  ],
  { stdio: "inherit" },
);
execFileSync(
  "git",
  ["-C", qlcRepo, "sparse-checkout", "set", "resources/fixtures"],
  { stdio: "inherit" },
);

console.log("[3/3] Compiling validated offline_fixtures.zip via taktlight-engine...");
execFileSync(
  "cargo",
  [
    "run",
    "--release",
    "-p",
    "taktlight-engine",
    "--example",
    "build_fixture_pack",
    "--",
    path.join(oflRepo, "fixtures"),
    path.join(qlcRepo, "resources", "fixtures"),
    outputZip,
  ],
  { cwd: repoRoot, stdio: "inherit" },
);

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log("Done:", outputZip);
