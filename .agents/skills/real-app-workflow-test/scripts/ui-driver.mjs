#!/usr/bin/env node
/**
 * TaktLight Real-App Interactive CDP UI Driver
 *
 * Connects to a live native Tauri WebView2 instance over Chrome DevTools Protocol
 * (default http://127.0.0.1:9222, launched via `npm run dev:debug`) and executes
 * strictly real user UI interactions (mouse, keyboard, DOM locators, file inputs,
 * native dialog path queue) plus passive read-only inspection and screenshots.
 *
 * Anti-cheat design: exposes zero arbitrary JS evaluation, zero Tauri `invoke()`
 * mutations, and zero Zustand store setters.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { chromium } from "@playwright/test";

const CDP_PORT = Number(process.env.TAKTLIGHT_CDP_PORT ?? "9222");
const CDP_URL = process.env.TAKTLIGHT_CDP_URL ?? `http://127.0.0.1:${CDP_PORT}`;
const DIALOG_QUEUE_FILE =
  process.env.TAKTLIGHT_TEST_DIALOG_QUEUE_FILE ??
  path.join(os.tmpdir(), `taktlight-cdp-dialog-queue-${CDP_PORT}.txt`);

function printJson(obj) {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
}

function fail(message, extra = {}) {
  process.stderr.write(
    `${JSON.stringify({ ok: false, error: message, ...extra }, null, 2)}\n`,
  );
  process.exit(1);
}

function parseFlags(rawArgs) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < rawArgs.length; i++) {
    const token = rawArgs[i];
    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      if (eqIdx !== -1) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        const next = rawArgs[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}

async function connectTauriPage() {
  let browser;
  try {
    browser = await chromium.connectOverCDP(CDP_URL);
  } catch (err) {
    fail(
      `Cannot connect to TaktLight WebView2 CDP at ${CDP_URL}. Start the real desktop app first with 'npm run dev:debug' or 'npm run dev:debug:prebuilt'.`,
      { detail: String(err) },
    );
  }

  let page = null;
  for (const ctx of browser.contexts()) {
    for (const p of ctx.pages()) {
      const url = p.url();
      if (
        url.includes("localhost:5173") ||
        url.includes("127.0.0.1:5173") ||
        url.includes("tauri.localhost")
      ) {
        page = p;
        break;
      }
    }
    if (page) break;
  }
  if (!page) {
    page = browser.contexts()[0]?.pages()[0] ?? null;
  }
  if (!page) {
    await browser.close().catch(() => undefined);
    fail(`Connected to CDP at ${CDP_URL}, but no WebView2 page was found.`);
  }
  return { browser, page };
}

function parseXY(spec) {
  if (!spec || !spec.startsWith("xy:")) return null;
  const parts = spec.slice(3).split(",");
  if (parts.length !== 2) {
    fail(`Invalid xy coordinate '${spec}'. Expected 'xy:<x>,<y>'.`);
  }
  const x = Number(parts[0].trim());
  const y = Number(parts[1].trim());
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    fail(`Non-numeric xy coordinate '${spec}'.`);
  }
  return { x, y };
}

function resolveLocator(page, spec, indexFlag) {
  if (!spec) fail("Missing target locator argument.");
  let locator;
  if (spec.startsWith("testid:")) {
    locator = page.getByTestId(spec.slice("testid:".length));
  } else if (spec.startsWith("label:")) {
    locator = page.getByLabel(spec.slice("label:".length), { exact: false });
  } else if (spec.startsWith("text:")) {
    locator = page.getByText(spec.slice("text:".length), { exact: false });
  } else if (spec.startsWith("css:")) {
    locator = page.locator(spec.slice("css:".length));
  } else if (spec.startsWith("role:")) {
    const rest = spec.slice("role:".length);
    const sep = rest.indexOf(":");
    if (sep === -1) {
      locator = page.getByRole(rest);
    } else {
      const role = rest.slice(0, sep);
      const name = rest.slice(sep + 1);
      locator = page.getByRole(role, { name: new RegExp(escapeRegExp(name), "i") });
    }
  } else {
    // Convenience fallback: treat bare string as accessible button/menuitem/text or CSS if starting with [.#
    if (spec.startsWith("[") || spec.startsWith(".") || spec.startsWith("#")) {
      locator = page.locator(spec);
    } else {
      locator = page.getByText(spec, { exact: false });
    }
  }

  const idx = indexFlag !== undefined ? Number(indexFlag) : 0;
  return locator.nth(Number.isFinite(idx) ? idx : 0);
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function resolveCenterPoint(page, spec, indexFlag) {
  const xy = parseXY(spec);
  if (xy) return xy;
  const loc = resolveLocator(page, spec, indexFlag);
  const box = await loc.boundingBox({ timeout: 5000 });
  if (!box) {
    fail(`Target '${spec}' has no visible bounding box.`);
  }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function withErrorCapture(page, settleMs, actionFn) {
  const consoleErrors = [];
  const pageErrors = [];
  const onConsole = (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  };
  const onPageErr = (err) => {
    pageErrors.push(err.message);
  };
  page.on("console", onConsole);
  page.on("pageerror", onPageErr);
  try {
    const result = await actionFn();
    if (settleMs > 0) {
      await page.waitForTimeout(settleMs);
    }
    return { result, consoleErrors, pageErrors };
  } finally {
    page.off("console", onConsole);
    page.off("pageerror", onPageErr);
  }
}

function readDialogQueueLines() {
  if (!fs.existsSync(DIALOG_QUEUE_FILE)) return [];
  return fs
    .readFileSync(DIALOG_QUEUE_FILE, "utf-8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

function buildDemoMultiBandWavBuffer(durationSec = 30, sampleRate = 22050, bpm = 128) {
  const numSamples = Math.floor(durationSec * sampleRate);
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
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
    const halfBeatFrac = beatPos * 2 - Math.floor(beatPos * 2);

    const isIntro = barIdx < 4;
    const isBuild = barIdx >= 4 && barIdx < 8;
    const isDrop = barIdx >= 8 && barIdx < 12;

    let sample = 0;
    if (isDrop || isBuild || (isIntro && Math.floor(beatPos) % 2 === 0)) {
      const kickEnv = Math.exp(-beatFrac * 14);
      const kickFreq = 55 + 95 * Math.exp(-beatFrac * 24);
      const kickAmp = isDrop ? 0.85 : isBuild ? 0.55 : 0.42;
      sample += kickEnv * Math.sin(2 * Math.PI * kickFreq * beatFrac * beatSec) * kickAmp;
    }

    const midGain = isIntro
      ? 0.25
      : isBuild
        ? 0.4 + ((barIdx - 4) / 4) * 0.4
        : isDrop
          ? 0.58
          : 0.22;
    const chord =
      Math.sin(2 * Math.PI * 520 * t) * 0.5 +
      Math.sin(2 * Math.PI * 780 * t) * 0.35 +
      Math.sin(2 * Math.PI * 1040 * t) * 0.25;
    sample += chord * midGain * (0.65 + 0.35 * Math.sin(2 * Math.PI * beatPos * 0.5));

    if (isDrop || isBuild) {
      const hatEnv = Math.exp(-halfBeatFrac * 28);
      sample += nextNoise() * hatEnv * (isDrop ? 0.28 : 0.16);
    }

    const clamped = Math.max(-1, Math.min(1, sample));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buf;
}

function printHelp() {
  console.log(`TaktLight Real-App Interactive CDP UI Driver

Usage:
  node .agents/skills/real-app-workflow-test/scripts/ui-driver.mjs <command> [args] [--flags]

Commands:
  status                                    Verify live Tauri CDP attachment & 44 Hz engine telemetry
  snapshot [--scope <css>] [--limit <n>]    List visible interactive UI controls & hidden file inputs
  screenshot <out.png> [--selector <css>]   Capture live PNG screenshot (inspect via read_file)
  click <target> [--right] [--double]       Click real UI element or xy:<x>,<y> coordinate
  hover <target>                            Hover real mouse over element or xy:<x>,<y>
  fill <target> <value> [--enter]           Type/fill value into real input or NumericSlider field
  select <target> <valueOrLabel>            Select option in a real <select> dropdown
  press <key>                               Send real keyboard shortcut (e.g. Control+z, Escape, t)
  drag <from> <to> [--steps 10]             Real mouse drag between elements or xy:<x>,<y> points
  wheel <target> <deltaX> <deltaY>          Real mouse wheel scroll/zoom on element or xy:<x>,<y>
  set-file <target> <filePath>              Attach local file to an <input type="file">
  queue-dialog <path|__CANCEL__|--clear>    Queue path for next native rfd FileDialog click
  synth-wav <out.wav> [--duration 30] [--bpm 128]
                                            Generate 16-bit PCM multi-band WAV for Timeline testing
  read-bridge <status|dmx|nonzero-dmx|patch|scenes|fx|timelines|cells|canvas-geometry> [args]
                                            Read-only passive observer query (zero mutations)

Target syntax:
  role:<role>:<name> | testid:<id> | label:<aria-label> | text:<text> | css:<selector> | xy:<x>,<y>
`);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === "help" || command === "--help" || command === "-h") {
    printHelp();
    return;
  }

  const { positionals, flags } = parseFlags(rest);
  const settleMs = flags.wait !== undefined ? Number(flags.wait) : 180;

  // Offline / filesystem-only helper commands that don't require an active CDP connection first
  if (command === "synth-wav") {
    const outRel = positionals[0];
    if (!outRel) fail("Usage: synth-wav <outputPath.wav> [--duration 30] [--bpm 128]");
    const outPath = path.resolve(process.cwd(), outRel);
    const duration = flags.duration !== undefined ? Number(flags.duration) : 30;
    const bpm = flags.bpm !== undefined ? Number(flags.bpm) : 128;
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const wav = buildDemoMultiBandWavBuffer(duration, 22050, bpm);
    fs.writeFileSync(outPath, wav);
    printJson({
      ok: true,
      command: "synth-wav",
      path: outPath,
      bytes: wav.byteLength,
      durationSec: duration,
      bpm,
    });
    return;
  }

  if (command === "queue-dialog") {
    if (flags.clear || positionals[0] === "--clear") {
      fs.writeFileSync(DIALOG_QUEUE_FILE, "", "utf-8");
      printJson({
        ok: true,
        command: "queue-dialog",
        action: "cleared",
        queueFile: DIALOG_QUEUE_FILE,
        queued: [],
      });
      return;
    }
    const rawEntry = positionals[0];
    if (!rawEntry) {
      printJson({
        ok: true,
        command: "queue-dialog",
        queueFile: DIALOG_QUEUE_FILE,
        queued: readDialogQueueLines(),
      });
      return;
    }
    const resolvedEntry =
      rawEntry.toUpperCase() === "__CANCEL__" || rawEntry.toUpperCase() === "CANCEL"
        ? "__CANCEL__"
        : path.resolve(process.cwd(), rawEntry);
    const existing = readDialogQueueLines();
    existing.push(resolvedEntry);
    fs.mkdirSync(path.dirname(DIALOG_QUEUE_FILE), { recursive: true });
    fs.writeFileSync(DIALOG_QUEUE_FILE, `${existing.join("\n")}\n`, "utf-8");
    printJson({
      ok: true,
      command: "queue-dialog",
      added: resolvedEntry,
      queueFile: DIALOG_QUEUE_FILE,
      queued: existing,
    });
    return;
  }

  const { browser, page } = await connectTauriPage();
  try {
    switch (command) {
      case "status": {
        const info = await page.evaluate(() => {
          const bridge = window.__TAKTLIGHT_TEST__;
          return {
            title: document.title,
            url: window.location.href,
            viewport: { width: window.innerWidth, height: window.innerHeight },
            hasTestBridge: Boolean(bridge),
            bridgeStatus: bridge ? bridge.getStatus() : null,
          };
        });
        printJson({
          ok: true,
          cdpUrl: CDP_URL,
          dialogQueueFile: DIALOG_QUEUE_FILE,
          queuedDialogs: readDialogQueueLines(),
          ...info,
        });
        break;
      }

      case "snapshot": {
        const scopeSelector = typeof flags.scope === "string" ? flags.scope : null;
        const limit = flags.limit !== undefined ? Number(flags.limit) : 250;
        const snap = await page.evaluate(
          ({ scope, maxItems }) => {
            const root = scope ? document.querySelector(scope) : document.body;
            if (!root) {
              return { error: `Scope selector '${scope}' matched no element.` };
            }
            const interactiveSelector = [
              "button",
              "a[href]",
              "input",
              "select",
              "textarea",
              "canvas",
              "[role='button']",
              "[role='menuitem']",
              "[role='tab']",
              "[role='slider']",
              "[role='switch']",
              "[role='checkbox']",
              "[data-testid]",
            ].join(",");

            const nodes = Array.from(root.querySelectorAll(interactiveSelector));
            const controls = [];
            const fileInputs = [];

            for (const el of nodes) {
              const tag = el.tagName.toLowerCase();
              const type = el.getAttribute("type") || undefined;
              const ariaLabel = el.getAttribute("aria-label") || undefined;
              const testId = el.getAttribute("data-testid") || undefined;
              if (tag === "input" && type === "file") {
                fileInputs.push({
                  tag,
                  ariaLabel,
                  testId,
                  accept: el.getAttribute("accept") || undefined,
                });
                continue;
              }

              const style = window.getComputedStyle(el);
              if (
                style.display === "none" ||
                style.visibility === "hidden" ||
                Number(style.opacity) === 0
              ) {
                continue;
              }
              const rect = el.getBoundingClientRect();
              if (rect.width < 1 || rect.height < 1) continue;

              const role = el.getAttribute("role") || undefined;
              const isActionable =
                tag === "button" ||
                tag === "input" ||
                tag === "select" ||
                tag === "textarea" ||
                tag === "canvas" ||
                tag === "a" ||
                Boolean(role);
              // Skip purely decorative wrapper divs that only carry data-testid unless explicitly scoped
              if (!isActionable && !scope && el.children.length > 3) {
                continue;
              }

              const rawText = (el.innerText || el.textContent || "")
                .replace(/\s+/g, " ")
                .trim();
              const entry = {
                tag,
                ...(type ? { type } : {}),
                ...(role ? { role } : {}),
                ...(testId ? { testId } : {}),
                ...(ariaLabel ? { ariaLabel } : {}),
                ...(el.getAttribute("title") ? { title: el.getAttribute("title") } : {}),
                ...(rawText ? { text: rawText.slice(0, 90) } : {}),
                ...( "value" in el && (tag === "input" || tag === "select" || tag === "textarea")
                  ? { value: String(el.value).slice(0, 80) }
                  : {}),
                ...(el.hasAttribute("aria-pressed")
                  ? { pressed: el.getAttribute("aria-pressed") }
                  : {}),
                ...(el.hasAttribute("aria-expanded")
                  ? { expanded: el.getAttribute("aria-expanded") }
                  : {}),
                ...(el.disabled ? { disabled: true } : {}),
                rect: {
                  x: Math.round(rect.x),
                  y: Math.round(rect.y),
                  w: Math.round(rect.width),
                  h: Math.round(rect.height),
                  cx: Math.round(rect.x + rect.width / 2),
                  cy: Math.round(rect.y + rect.height / 2),
                },
              };
              controls.push(entry);
              if (controls.length >= maxItems) break;
            }

            const modals = Array.from(
              document.querySelectorAll("[role='dialog'], [aria-modal='true']"),
            ).map((m) => ({
              ariaLabel: m.getAttribute("aria-label") || undefined,
              testId: m.getAttribute("data-testid") || undefined,
              textPreview: (m.textContent || "").replace(/\s+/g, " ").trim().slice(0, 140),
            }));

            return {
              activeTab: window.__TAKTLIGHT_TEST__?.getStatus()?.activeTab ?? null,
              modals,
              controlCount: controls.length,
              truncated: nodes.length > maxItems,
              fileInputs,
              controls,
            };
          },
          { scope: scopeSelector, maxItems: limit },
        );

        if (snap.error) fail(snap.error);
        printJson({ ok: true, command: "snapshot", ...snap });
        break;
      }

      case "screenshot": {
        const outRel = positionals[0];
        if (!outRel) fail("Usage: screenshot <outputPath.png> [--selector <css>]");
        const outPath = path.resolve(process.cwd(), outRel);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        if (typeof flags.selector === "string") {
          const loc = resolveLocator(page, flags.selector, flags.index);
          await loc.screenshot({ path: outPath });
        } else {
          await page.screenshot({ path: outPath, fullPage: Boolean(flags["full-page"]) });
        }
        printJson({
          ok: true,
          command: "screenshot",
          path: outPath,
          bytes: fs.statSync(outPath).size,
        });
        break;
      }

      case "click": {
        const target = positionals[0];
        const button = flags.right ? "right" : flags.middle ? "middle" : "left";
        const clickCount = flags.double ? 2 : 1;
        const modifiers =
          typeof flags.modifiers === "string"
            ? flags.modifiers.split(",").map((m) => m.trim()).filter(Boolean)
            : undefined;

        const { consoleErrors, pageErrors } = await withErrorCapture(
          page,
          settleMs,
          async () => {
            const xy = parseXY(target);
            if (xy) {
              await page.mouse.click(xy.x, xy.y, { button, clickCount });
            } else {
              const loc = resolveLocator(page, target, flags.index);
              await loc.click({ button, clickCount, modifiers, timeout: 6000 });
            }
          },
        );
        printJson({
          ok: consoleErrors.length === 0 && pageErrors.length === 0,
          command: "click",
          target,
          button,
          clickCount,
          consoleErrors,
          pageErrors,
        });
        break;
      }

      case "hover": {
        const target = positionals[0];
        const { consoleErrors, pageErrors } = await withErrorCapture(
          page,
          settleMs,
          async () => {
            const xy = parseXY(target);
            if (xy) {
              await page.mouse.move(xy.x, xy.y);
            } else {
              const loc = resolveLocator(page, target, flags.index);
              await loc.hover({ timeout: 6000 });
            }
          },
        );
        printJson({
          ok: consoleErrors.length === 0 && pageErrors.length === 0,
          command: "hover",
          target,
          consoleErrors,
          pageErrors,
        });
        break;
      }

      case "fill": {
        const [target, value] = positionals;
        if (!target || value === undefined) {
          fail("Usage: fill <target> <value> [--enter]");
        }
        const { consoleErrors, pageErrors } = await withErrorCapture(
          page,
          settleMs,
          async () => {
            const loc = resolveLocator(page, target, flags.index);
            await loc.fill(String(value), { timeout: 6000 });
            if (flags.enter) {
              await loc.press("Enter");
            }
          },
        );
        printJson({
          ok: consoleErrors.length === 0 && pageErrors.length === 0,
          command: "fill",
          target,
          value: String(value),
          pressedEnter: Boolean(flags.enter),
          consoleErrors,
          pageErrors,
        });
        break;
      }

      case "select": {
        const [target, optionSpec] = positionals;
        if (!target || optionSpec === undefined) {
          fail("Usage: select <target> <optionValueOrLabel>");
        }
        const { result: selected, consoleErrors, pageErrors } = await withErrorCapture(
          page,
          settleMs,
          async () => {
            const loc = resolveLocator(page, target, flags.index);
            try {
              return await loc.selectOption({ value: optionSpec }, { timeout: 3000 });
            } catch {
              return await loc.selectOption({ label: optionSpec }, { timeout: 3000 });
            }
          },
        );
        printJson({
          ok: consoleErrors.length === 0 && pageErrors.length === 0,
          command: "select",
          target,
          selected,
          consoleErrors,
          pageErrors,
        });
        break;
      }

      case "press": {
        const key = positionals[0];
        if (!key) fail("Usage: press <key> (e.g. Control+z, Escape, Enter, t)");
        const { consoleErrors, pageErrors } = await withErrorCapture(
          page,
          settleMs,
          async () => {
            await page.keyboard.press(key);
          },
        );
        printJson({
          ok: consoleErrors.length === 0 && pageErrors.length === 0,
          command: "press",
          key,
          consoleErrors,
          pageErrors,
        });
        break;
      }

      case "drag": {
        const [fromSpec, toSpec] = positionals;
        if (!fromSpec || !toSpec) {
          fail("Usage: drag <fromTargetOrXY> <toTargetOrXY> [--steps 10]");
        }
        const steps = flags.steps !== undefined ? Math.max(2, Number(flags.steps)) : 10;
        const fromPt = await resolveCenterPoint(page, fromSpec, flags["from-index"]);
        const toPt = await resolveCenterPoint(page, toSpec, flags["to-index"]);

        const { consoleErrors, pageErrors } = await withErrorCapture(
          page,
          settleMs,
          async () => {
            if (!parseXY(fromSpec) && !parseXY(toSpec) && flags.html5) {
              const srcLoc = resolveLocator(page, fromSpec, flags["from-index"]);
              const dstLoc = resolveLocator(page, toSpec, flags["to-index"]);
              await srcLoc.dragTo(dstLoc, { timeout: 6000 });
            } else {
              await page.mouse.move(fromPt.x, fromPt.y);
              await page.mouse.down();
              await page.mouse.move(toPt.x, toPt.y, { steps });
              await page.mouse.up();
            }
          },
        );
        printJson({
          ok: consoleErrors.length === 0 && pageErrors.length === 0,
          command: "drag",
          from: fromPt,
          to: toPt,
          steps,
          consoleErrors,
          pageErrors,
        });
        break;
      }

      case "wheel": {
        const [target, dxRaw, dyRaw] = positionals;
        if (!target || dxRaw === undefined || dyRaw === undefined) {
          fail("Usage: wheel <targetOrXY> <deltaX> <deltaY>");
        }
        const pt = await resolveCenterPoint(page, target, flags.index);
        const deltaX = Number(dxRaw);
        const deltaY = Number(dyRaw);
        const { consoleErrors, pageErrors } = await withErrorCapture(
          page,
          settleMs,
          async () => {
            await page.mouse.move(pt.x, pt.y);
            await page.mouse.wheel(deltaX, deltaY);
          },
        );
        printJson({
          ok: consoleErrors.length === 0 && pageErrors.length === 0,
          command: "wheel",
          at: pt,
          deltaX,
          deltaY,
          consoleErrors,
          pageErrors,
        });
        break;
      }

      case "set-file": {
        const [target, fileRel] = positionals;
        if (!target || !fileRel) {
          fail("Usage: set-file <fileInputTarget> <filePath>");
        }
        const absFile = path.resolve(process.cwd(), fileRel);
        if (!fs.existsSync(absFile)) {
          fail(`File does not exist: ${absFile}`);
        }
        const { consoleErrors, pageErrors } = await withErrorCapture(
          page,
          settleMs,
          async () => {
            const loc = resolveLocator(page, target, flags.index);
            await loc.setInputFiles(absFile, { timeout: 6000 });
          },
        );
        printJson({
          ok: consoleErrors.length === 0 && pageErrors.length === 0,
          command: "set-file",
          target,
          file: absFile,
          consoleErrors,
          pageErrors,
        });
        break;
      }

      case "read-bridge": {
        const [query, ...qArgs] = positionals;
        const allowed = new Set([
          "status",
          "dmx",
          "nonzero-dmx",
          "patch",
          "scenes",
          "fx",
          "timelines",
          "cells",
          "canvas-geometry",
        ]);
        if (!query || !allowed.has(query)) {
          fail(
            `Read-only query must be one of: ${Array.from(allowed).join(", ")}. Arbitrary JS evaluation is disabled by anti-cheat rules.`,
          );
        }
        const data = await page.evaluate(
          ({ q, args }) => {
            const b = window.__TAKTLIGHT_TEST__;
            if (!b) return { __missingBridge: true };
            switch (q) {
              case "status":
                return b.getStatus();
              case "dmx":
                return b.getDmxSlice(
                  Number(args[0] ?? 1),
                  Number(args[1] ?? 1),
                  Number(args[2] ?? 32),
                );
              case "nonzero-dmx":
                return b.getNonZeroDmx(Number(args[0] ?? 1));
              case "patch":
                return b.getPatch();
              case "scenes":
                return b.getScenes();
              case "fx":
                return b.getFxBlocks();
              case "timelines":
                return b.getTimelines();
              case "cells":
                return b.getCellPreviews();
              case "canvas-geometry":
                return b.getCanvasGeometry();
              default:
                return null;
            }
          },
          { q: query, args: qArgs },
        );
        if (data && data.__missingBridge) {
          fail("window.__TAKTLIGHT_TEST__ is not installed on the target page.");
        }
        printJson({ ok: true, command: "read-bridge", query, data });
        break;
      }

      default:
        fail(`Unknown command '${command}'. Run with --help to list commands.`);
    }
  } finally {
    await browser.close().catch(() => undefined);
  }
}

main().catch((err) => {
  fail(err instanceof Error ? err.message : String(err));
});
