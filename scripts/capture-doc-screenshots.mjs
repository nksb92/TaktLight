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

/**
 * Generates a 30-second 128 BPM multi-band club demo WAV buffer (Intro -> Build -> Drop -> Outro)
 * so the Timeline screenshot showcases TaktLight's DJ 3-Band frequency-colored waveform.
 */
function buildDemoMultiBandWavBuffer(durationSec = 30, sampleRate = 22050, bpm = 128) {
  const numSamples = Math.floor(durationSec * sampleRate);
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);

  const beatSec = 60 / bpm;
  let noiseSeed = 1337;
  const nextNoise = () => {
    noiseSeed = (noiseSeed * 1664525 + 1013904223) >>> 0;
    return (noiseSeed / 0xffffffff) * 2 - 1;
  };

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const beatPos = t / beatSec;
    const beatFrac = beatPos - Math.floor(beatPos);
    const barIdx = Math.floor(beatPos / 4);
    const halfBeatFrac = (beatPos * 2) - Math.floor(beatPos * 2);

    // 4-bar Intro (0..3), 4-bar Build (4..7), 4-bar Drop (8..11), 4-bar Outro (12+)
    const isIntro = barIdx < 4;
    const isBuild = barIdx >= 4 && barIdx < 8;
    const isDrop = barIdx >= 8 && barIdx < 12;

    let sample = 0;
    // Low sub/kick (<200 Hz) — include clean beat-1 intro kick so downbeat aligns to 0.0s
    if (isDrop || isBuild || (isIntro && Math.floor(beatPos) % 2 === 0)) {
      const kickEnv = Math.exp(-beatFrac * 14);
      const kickFreq = 55 + 95 * Math.exp(-beatFrac * 24);
      const kickAmp = isDrop ? 0.85 : isBuild ? 0.55 : 0.42;
      sample += kickEnv * Math.sin(2 * Math.PI * kickFreq * beatFrac * beatSec) * kickAmp;
    }

    // Mid chord / synth pad (400-1400 Hz)
    const midGain = isIntro ? 0.25 : isBuild ? 0.4 + ((barIdx - 4) / 4) * 0.4 : isDrop ? 0.58 : 0.22;
    const chord =
      Math.sin(2 * Math.PI * 520 * t) * 0.5 +
      Math.sin(2 * Math.PI * 780 * t) * 0.35 +
      Math.sin(2 * Math.PI * 1040 * t) * 0.25;
    sample += chord * midGain * (0.65 + 0.35 * Math.sin(2 * Math.PI * beatPos * 0.5));

    // High hi-hats / riser (>3 kHz)
    if (isDrop || isBuild) {
      const hatRate = isBuild && barIdx >= 6 ? 4 : 2;
      const hatFrac = (beatPos * hatRate) - Math.floor(beatPos * hatRate);
      const hatEnv = Math.exp(-hatFrac * 24);
      const hiTone = nextNoise() * 0.65 + Math.sin(2 * Math.PI * 6200 * t) * 0.35;
      sample += hiTone * hatEnv * (isDrop ? 0.52 : 0.38);
    } else if (halfBeatFrac < 0.08) {
      sample += Math.sin(2 * Math.PI * 5400 * t) * 0.16;
    }

    const clamped = Math.max(-0.98, Math.min(0.98, sample));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buf;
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

      // 5. Multi-Track Timeline with DJ 3-Band Waveform, Keyframe Automation Drawer, A/B Loop & Section Markers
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
      // Load synthesized 128 BPM multi-band club track to showcase DJ 3-Band waveform
      const musicInput = page.locator('input[aria-label="Add Music File"]');
      if (await musicInput.count()) {
        await musicInput.setInputFiles({
          name: "club_demo_128bpm.wav",
          mimeType: "audio/wav",
          buffer: buildDemoMultiBandWavBuffer(30, 22050, 128),
        });
        await page.waitForTimeout(600);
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
      // Give the expanded timeline dock a bit more vertical room so Pixel Bar FX, Wash FX, and the 1.5x Music waveform all render unclipped
      const splitHandle = page.locator('[data-testid="split-studio-vertical"]');
      if (await splitHandle.count()) {
        const box = await splitHandle.boundingBox();
        if (box) {
          const cx = box.x + box.width / 2;
          const cy = box.y + box.height / 2;
          await page.mouse.move(cx, cy);
          await page.mouse.down();
          await page.mouse.move(cx, Math.max(220, cy - 110), { steps: 6 });
          await page.mouse.up();
          await page.waitForTimeout(200);
        }
      }
      // Scroll tracks viewport slightly so Pixel Bar FX, Wash FX, and the DJ 3-Band Music waveform are all visible
      await page.evaluate(() => {
        const wf = document.querySelector('[data-testid^="clip-waveform-"]');
        if (wf) {
          wf.scrollIntoView({ block: "end" });
        }
      });
      await page.waitForTimeout(200);
      const playTlBtn = page.locator("button", { hasText: "Play" }).first();
      if (await playTlBtn.count()) {
        await playTlBtn.click().catch(() => undefined);
        await page.mouse.move(10, 10);
        await page.waitForTimeout(900);
      }
      await dismissToastIfPresent(page);
      await page.screenshot({ path: path.join(OUT_DIR, "timeline-automation.png") });
      console.log("Captured timeline-automation.png");

      // 6. Fixtures Workspace (3-Column Unified Database & Details)
      await page.locator("footer nav button", { hasText: "Fixtures" }).click();
      await page.waitForTimeout(450);
      await dismissToastIfPresent(page);
      await page.screenshot({ path: path.join(OUT_DIR, "fixture-builder.png") });
      console.log("Captured fixture-builder.png");

      // 7. Automation, Local API & MCP Settings Modal (with Local API active showing endpoints)
      await page.locator("footer nav button", { hasText: "Studio" }).click();
      await page.waitForTimeout(300);
      await page.locator('[data-testid="topbar-settings-btn"]').click();
      await page.waitForTimeout(200);
      await page.locator('[data-testid="settings-tab-automation"]').click();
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
