import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "@playwright/test";

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, "dist");
const OUT_DIR = path.resolve(ROOT, "docs/assets/screenshots");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
};

function startStaticDistServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const candidate = path.resolve(DIST_DIR, rel);
      const safePath =
        candidate.startsWith(DIST_DIR) &&
        fs.existsSync(candidate) &&
        fs.statSync(candidate).isFile()
          ? candidate
          : path.resolve(DIST_DIR, "index.html");
      const ext = path.extname(safePath).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      });
      fs.createReadStream(safePath).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function loadExampleShow(page, filename) {
  const filePath = path.resolve(ROOT, "examples", filename);
  await page
    .locator('input[aria-label="Open Project File"]')
    .setInputFiles(filePath);
  await page.waitForTimeout(450);
}

async function dismissToastIfPresent(page) {
  const dismissBtn = page.locator('button[aria-label="Dismiss notification"]');
  if (await dismissBtn.count()) {
    await dismissBtn.first().click().catch(() => undefined);
    await page.waitForTimeout(120);
  }
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
    throw new Error("dist/index.html not found — run `npm run build` first.");
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const { server, url } = await startStaticDistServer();
  try {
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({
        viewport: { width: 1920, height: 1080 },
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      const runtimeErrors = [];
      page.on("pageerror", (err) => {
        runtimeErrors.push(`pageerror: ${err.message}`);
      });
      page.on("console", (msg) => {
        if (msg.type() === "error") {
          runtimeErrors.push(`console.error: ${msg.text()}`);
        }
      });
      await page.goto(url, { waitUntil: "load" });
      await page
        .locator('[data-testid="bottom-nav-dock"]')
        .waitFor({ state: "visible", timeout: 15000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(350);

      // 1. Patch View (Autopilot Club Rig — 4x pixel bar + 4x wash + 2x strobe footprint)
      await loadExampleShow(page, "autopilot_club_rig.takt.xml");
      await page.locator("footer nav button", { hasText: "Patch" }).click();
      await page.waitForTimeout(350);
      const firstFixtureCell = page.locator('[data-testid="patch-cell-1-1"]');
      if (await firstFixtureCell.count()) {
        await firstFixtureCell.click();
        await page.waitForTimeout(200);
      }
      await dismissToastIfPresent(page);
      await page.screenshot({ path: path.join(OUT_DIR, "patch-view.png") });
      console.log("Captured patch-view.png");

      // 2. Studio Workspace (Pixel Bar FX Showcase — 6x 24-segment bars illuminated by 2D Rainbow Sweep + Shader Gizmo)
      await loadExampleShow(page, "pixel_bar_fx_showcase.takt.xml");
      await page.locator("footer nav button", { hasText: "Studio" }).click();
      await page.waitForTimeout(450);
      await page.locator('[data-testid="trigger-scene-sc_dim_full"]').click();
      await page.waitForTimeout(150);
      await page.locator('[data-testid="scene-tile-sc_2d_sweep"]').click();
      await page.waitForTimeout(150);
      await page.locator('[data-testid="trigger-scene-sc_2d_sweep"]').click();
      await page.waitForTimeout(450);
      const gizmoFitBtn = page.locator('[data-testid="gizmo-fit-btn"]');
      if (await gizmoFitBtn.count()) {
        await gizmoFitBtn.click();
        await page.waitForTimeout(250);
      }
      const fitBtn = page.locator("button", { hasText: "Fit All" }).first();
      if (await fitBtn.count()) {
        await fitBtn.click().catch(() => undefined);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(300);
      }
      await dismissToastIfPresent(page);
      await page.screenshot({ path: path.join(OUT_DIR, "studio-workspace.png") });
      console.log("Captured studio-workspace.png");

      // 3. DMX Monitor + Live Channel Inspection (rainbow pixel bar DMX values + selected channel)
      await page.locator("footer nav button", { hasText: "Monitor" }).click();
      await page.waitForTimeout(450);
      const activeCh = page.locator('[data-testid="dmx-cell-80"]');
      if (await activeCh.count()) {
        await activeCh.click();
        await page.mouse.move(10, 10);
        await page.waitForTimeout(200);
      }
      await dismissToastIfPresent(page);
      await page.screenshot({ path: path.join(OUT_DIR, "dmx-monitor.png") });
      console.log("Captured dmx-monitor.png");

      // 4. Live Control & Energy Auto-Pilot (Autopilot Club Rig)
      await loadExampleShow(page, "autopilot_club_rig.takt.xml");
      await page.locator('[data-testid="nav-live-tab"]').click();
      await page.waitForTimeout(450);
      const cyberPad = page.locator("button", { hasText: "Cyberpunk Dual" }).first();
      if (await cyberPad.count()) await cyberPad.click();
      const dropPad = page.locator("button", { hasText: "High: Drop Surge" }).first();
      if (await dropPad.count()) await dropPad.click();
      const autoTab = page.locator("button", { hasText: "Auto-Pilot" }).first();
      if (await autoTab.count()) await autoTab.click();
      await page.waitForTimeout(450);
      await dismissToastIfPresent(page);
      await page.screenshot({ path: path.join(OUT_DIR, "live-control.png") });
      console.log("Captured live-control.png");

      // 5. Multi-Track Timeline with Keyframe Automation Drawer, A/B Loop & Section Markers
      await loadExampleShow(page, "timeline_automation_demo.takt.xml");
      await page.locator("footer nav button", { hasText: "Studio" }).click();
      await page.waitForTimeout(450);
      await page.locator('[data-testid="scene-tile-sc_timeline_launch"]').click();
      await page.waitForTimeout(450);
      const expandTlBtn = page.locator('[data-testid="timeline-expand-toggle"]');
      if (await expandTlBtn.count()) {
        await expandTlBtn.click();
        await page.waitForTimeout(450);
      }
      const buildClip = page.locator('[data-testid="timeline-clip-trk_fx_tubes-1"]');
      if (await buildClip.count()) {
        await buildClip.click();
        await page.waitForTimeout(250);
      }
      const curvesToggle = page.locator('[data-testid="timeline-curves-drawer-toggle"]');
      if (await curvesToggle.count()) {
        await curvesToggle.click();
        await page.waitForTimeout(250);
      }
      const playTlBtn = page.locator("button", { hasText: "Play" }).first();
      if (await playTlBtn.count()) {
        await playTlBtn.click().catch(() => undefined);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(900);
      }
      await dismissToastIfPresent(page);
      await page.screenshot({ path: path.join(OUT_DIR, "timeline-automation.png") });
      console.log("Captured timeline-automation.png");

      // 6. Fixture Builder (OFL RLCV3 profile)
      await page.locator("footer nav button", { hasText: "Fixtures" }).click();
      await page.waitForTimeout(450);
      await dismissToastIfPresent(page);
      await page.screenshot({ path: path.join(OUT_DIR, "fixture-builder.png") });
      console.log("Captured fixture-builder.png");

      // 7. Automation, Local API & MCP Modal (with Local API active showing endpoints)
      await page.locator("footer nav button", { hasText: "Studio" }).click();
      await page.waitForTimeout(300);
      await page.locator('[data-testid="menu-view-btn"]').click();
      await page.waitForTimeout(150);
      await page.locator('[data-testid="menu-view-automation-api"]').click();
      await page.waitForTimeout(250);
      const enableApiBtn = page.locator('[data-testid="local-api-enable-toggle"]');
      if (await enableApiBtn.count()) {
        await enableApiBtn.click();
        await page.waitForTimeout(150);
      }
      const applyApiBtn = page.locator('[data-testid="local-api-apply-btn"]');
      if (await applyApiBtn.count()) {
        await applyApiBtn.click();
        await page.waitForTimeout(250);
      }
      await page.screenshot({ path: path.join(OUT_DIR, "automation-api-modal.png") });
      console.log("Captured automation-api-modal.png");

      if (runtimeErrors.length > 0) {
        throw new Error(
          `Detected ${runtimeErrors.length} runtime console/page error(s) during screenshot capture:\n${runtimeErrors.join("\n")}`,
        );
      }
      console.log("Verified zero console.error / pageerror exceptions across all 7 views.");
    } finally {
      await browser.close();
    }
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
