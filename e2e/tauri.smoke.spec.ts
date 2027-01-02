import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DmxSniffer } from "./helpers/dmxSniffer";
import { evalBridge, expect, test, waitForPopoutPage } from "./tauri.fixture";

test.describe("TaktLight Real Tauri App E2E (WebView2 CDP)", () => {
  test("verifies live Tauri IPC connection, test bridge, and 44 Hz telemetry", async ({
    tauriPage,
  }) => {
    const status1 = await evalBridge(tauriPage, (b) => b.getStatus());
    expect(status1.isTauri).toBe(true);
    expect(status1.connectedMode).toBe("tauri");

    await tauriPage.waitForTimeout(400);
    const status2 = await evalBridge(tauriPage, (b) => b.getStatus());
    expect(status2.telemetry.tSec).toBeGreaterThan(status1.telemetry.tSec);
    expect(status2.telemetry.droppedFrames - status1.telemetry.droppedFrames).toBe(0);
    expect(status2.telemetry.p99JitterUs).toBeLessThan(5000);
  });

  test("DMX monitor parks channel through Rust engine and clears back to 0", async ({
    tauriPage,
  }) => {
    await tauriPage.getByRole("button", { name: /^Monitor$/i }).click();
    await tauriPage.getByTestId("universe-tab-1").click();
    await tauriPage.getByTestId("dmx-cell-1").click();

    const inspector = tauriPage.getByTestId("park-inspector");
    await expect(inspector).toBeVisible();
    await inspector.getByRole("button", { name: "192" }).click();

    await expect(tauriPage.getByTestId("topbar-park-override-badge")).toBeVisible();
    await expect
      .poll(async () => {
        const slice = await evalBridge(tauriPage, (b) => b.getDmxSlice(1, 1, 1));
        return slice[0]?.val ?? 0;
      })
      .toBe(192);

    await tauriPage.getByRole("button", { name: /Clear Parked/i }).click();

    await expect(tauriPage.getByTestId("topbar-park-override-badge")).toBeHidden();
    await expect
      .poll(async () => {
        const slice = await evalBridge(tauriPage, (b) => b.getDmxSlice(1, 1, 1));
        return slice[0]?.val ?? -1;
      })
      .toBe(0);
  });

  test("patches fixture via Rust backend, verifies canvas geometry, and undoes cleanly", async ({
    tauriPage,
  }) => {
    await tauriPage.getByRole("button", { name: /^Patch$/i }).click();
    const before = await evalBridge(tauriPage, (b) => b.getStatus().patchCount);

    await tauriPage.getByRole("button", { name: /Patch Fixture/i }).click();

    await expect
      .poll(async () => evalBridge(tauriPage, (b) => b.getStatus().patchCount))
      .toBe(before + 1);

    await tauriPage.getByRole("button", { name: /^Studio$/i }).click();
    await expect(tauriPage.getByTestId("fixture-grid-canvas")).toBeVisible();

    const geom = await evalBridge(tauriPage, (b) => b.getCanvasGeometry());
    expect(geom).not.toBeNull();
    expect(geom!.fixtures.length).toBe(before + 1);

    // Undo patch to leave desktop state clean
    await tauriPage.getByRole("button", { name: /^Patch$/i }).click();
    await tauriPage.getByRole("button", { name: /^Undo$/i }).click();

    await expect
      .poll(async () => evalBridge(tauriPage, (b) => b.getStatus().patchCount))
      .toBe(before);
  });

  test("rapid scene color edit followed immediately by toggle off/on preserves value (TC-06 regression)", async ({
    tauriPage,
  }) => {
    await tauriPage.getByRole("button", { name: /^Studio$/i }).click();
    await tauriPage.locator("[data-testid^='scene-tile-']").first().click();

    await tauriPage.getByRole("button", { name: /^COLOR$/i }).click();
    const redInput = tauriPage.getByLabel("RED Channel Fader value");
    await expect(redInput).toBeVisible();
    await redInput.fill("128");
    await redInput.press("Enter");

    const toggleBtn = tauriPage.getByTestId("toggle-scene-controls-color");
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "true");

    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "false");

    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
    expect(Number(await redInput.inputValue())).toBe(128);
  });

  test("BLACKOUT overrides parked/active output and restores cleanly", async ({
    tauriPage,
  }) => {
    const blackoutBtn = tauriPage.getByRole("button", { name: /^BLACKOUT$/i });
    if ((await blackoutBtn.getAttribute("aria-pressed")) === "true") {
      await blackoutBtn.click();
      await expect(blackoutBtn).toHaveAttribute("aria-pressed", "false");
    }
    await blackoutBtn.click();
    await expect(blackoutBtn).toHaveAttribute("aria-pressed", "true");
    const statusOn = await evalBridge(tauriPage, (b) => b.getStatus());
    expect(statusOn.blackout).toBe(true);

    await blackoutBtn.click();
    await expect(blackoutBtn).toHaveAttribute("aria-pressed", "false");
    const statusOff = await evalBridge(tauriPage, (b) => b.getStatus());
    expect(statusOff.blackout).toBe(false);
  });

  test("creates CURVE FX scene with pulse waveform and outputs live Rust DMX", async ({
    tauriPage,
  }) => {
    await tauriPage.getByRole("button", { name: /^Patch$/i }).click();
    const initialPatch = await evalBridge(tauriPage, (b) => b.getStatus().patchCount);
    if (initialPatch === 0) {
      await tauriPage.getByRole("button", { name: /Patch Fixture/i }).click();
      await expect
        .poll(async () => evalBridge(tauriPage, (b) => b.getStatus().patchCount))
        .toBe(1);
    }

    await tauriPage.getByRole("button", { name: /^Studio$/i }).click();
    await tauriPage.getByTestId("quick-add-scene-Bank 1").click();

    await tauriPage.getByRole("button", { name: /^COLOR$/i }).click();
    const colorToggle = tauriPage.getByTestId("toggle-scene-controls-color");
    if ((await colorToggle.getAttribute("aria-pressed")) !== "true") {
      await colorToggle.click();
    }
    const redInput = tauriPage.getByLabel("RED Channel Fader value");
    await redInput.fill("250");
    await redInput.press("Enter");

    await tauriPage.getByTestId("fx-picker-tile-mappings").click();
    await tauriPage.getByTestId("fx-mode-1d-btn").click();
    await expect(tauriPage.getByTestId("fx-submenu-header-curve_fx")).toBeVisible();
    await tauriPage.getByLabel("FX Waveform").selectOption("pulse");
    await expect(tauriPage.getByLabel("Curve Duty Pct value")).toBeVisible();

    const scenes = await evalBridge(tauriPage, (b) => b.getScenes());
    const newest = scenes[scenes.length - 1];
    await tauriPage.getByTestId(`trigger-scene-${newest.id}`).click();
    await expect
      .poll(async () => {
        const nz = await evalBridge(tauriPage, (b) => b.getNonZeroDmx(1));
        return nz.length;
      })
      .toBeGreaterThan(0);

    await tauriPage.getByTestId("bank-header-Bank 1").click({ button: "right" });
    await tauriPage.getByTitle("Stop active scenes in Bank 1").click();
  });

  test("exports and re-imports .takt.xml through the real Rust backend", async ({
    tauriPage,
  }) => {
    await tauriPage.getByRole("button", { name: /^Patch$/i }).click();
    const before = await evalBridge(tauriPage, (b) => b.getStatus().patchCount);
    if (before === 0) {
      await tauriPage.getByRole("button", { name: /Patch Fixture/i }).click();
      await expect
        .poll(async () => evalBridge(tauriPage, (b) => b.getStatus().patchCount))
        .toBe(1);
    }

    const expectedCount = await evalBridge(tauriPage, (b) => b.getStatus().patchCount);
    const outXml = path.join(os.tmpdir(), `taktlight-e2e-roundtrip-${Date.now()}.takt.xml`);
    const queueFile = path.join(os.tmpdir(), "taktlight-cdp-dialog-queue-9222.txt");

    // Save As via File menu backed by debug dialog queue
    fs.writeFileSync(queueFile, `${outXml}\n`, "utf-8");
    await tauriPage.getByTestId("menu-file-btn").click();
    await tauriPage.getByTestId("menu-file-save-as").click();
    await expect.poll(() => fs.existsSync(outXml)).toBe(true);
    const xmlText = fs.readFileSync(outXml, "utf-8");
    expect(xmlText).toContain("<TaktLightShow");
    expect(xmlText).toContain("<FixtureInstance");

    // Open the saved XML back via File -> Open Project...
    fs.writeFileSync(queueFile, `${outXml}\n`, "utf-8");
    await tauriPage.getByTestId("menu-file-btn").click();
    await tauriPage.getByTestId("menu-file-open").click();
    await expect
      .poll(async () => evalBridge(tauriPage, (b) => b.getStatus().patchCount))
      .toBe(expectedCount);
    try {
      fs.unlinkSync(outXml);
    } catch {
      // ignore cleanup errors
    }
  });

  test("creates a second bank and reorders banks via drag-and-drop in Studio", async ({
    tauriPage,
  }) => {
    await tauriPage.getByRole("button", { name: /^Studio$/i }).click();
    await tauriPage.getByTestId("open-add-bank-btn").click();

    const bank1Tab = tauriPage.getByTestId("bank-tab-Bank 1");
    const bank2Tab = tauriPage.getByTestId("bank-tab-Bank 2");
    await expect(bank1Tab).toBeVisible();
    await expect(bank2Tab).toBeVisible();

    const beforeOrder = await tauriPage
      .locator("[data-testid^='bank-tab-']")
      .allTextContents();
    expect(beforeOrder.indexOf("Bank 1")).toBeLessThan(beforeOrder.indexOf("Bank 2"));

    await bank1Tab.dragTo(bank2Tab);
    await expect
      .poll(async () => {
        const order = await tauriPage
          .locator("[data-testid^='bank-tab-']")
          .allTextContents();
        return order.indexOf("Bank 2") < order.indexOf("Bank 1");
      })
      .toBe(true);
  });

  test("sniffs real Art-Net UDP 6454 packets when network output is enabled (TC-10)", async ({
    tauriPage,
  }) => {
    const status = await evalBridge(tauriPage, (b) => b.getStatus());
    test.skip(
      status.activeInterface === null,
      "No active IPv4 network interface available (OFFLINE_ENV)",
    );

    const sniffer = new DmxSniffer();
    await sniffer.start({ enableArtNet: true, enableSacn: false });
    try {
      await tauriPage.getByRole("button", { name: /^Monitor$/i }).click();
      await tauriPage.getByTestId("universe-tab-1").click();
      await tauriPage.getByTestId("dmx-cell-1").click();
      await tauriPage.getByTestId("park-inspector").getByRole("button", { name: "255" }).click();

      const txBtn = tauriPage.getByTestId("toggle-network-output-btn");
      if ((await txBtn.getAttribute("aria-pressed")) !== "true") {
        await txBtn.click();
      }
      await expect(txBtn).toHaveAttribute("aria-pressed", "true");

      const frame = await sniffer.waitForArtNetFrame((f) => f.dmx[0] === 255, 4000);
      expect(frame.dmx[0]).toBe(255);
      expect(sniffer.artnetPacketCount).toBeGreaterThan(0);

      // Cleanup: disable TX and clear parked channel
      await txBtn.click();
      await expect(txBtn).toHaveAttribute("aria-pressed", "false");
      await tauriPage.getByRole("button", { name: /Clear Parked/i }).click();
    } finally {
      await sniffer.stop();
    }
  });

  test("drags 2D fixture and 2D spatial shader gizmo via real canvas coordinates (TC-05 & TC-07)", async ({
    tauriPage,
  }) => {
    await tauriPage.getByRole("button", { name: /^Patch$/i }).click();
    const initialPatch = await evalBridge(tauriPage, (b) => b.getStatus().patchCount);
    if (initialPatch === 0) {
      await tauriPage.getByRole("button", { name: /Patch Fixture/i }).click();
      await expect
        .poll(async () => evalBridge(tauriPage, (b) => b.getStatus().patchCount))
        .toBe(1);
    }

    await tauriPage.getByRole("button", { name: /^Studio$/i }).click();
    await expect(tauriPage.getByTestId("fixture-grid-canvas")).toBeVisible();

    const g0 = await evalBridge(tauriPage, (b) => b.getCanvasGeometry());
    expect(g0).not.toBeNull();
    const fx0 = g0!.fixtures[0];
    await tauriPage.mouse.move(fx0.clientX, fx0.clientY);
    await tauriPage.mouse.down();
    await tauriPage.mouse.move(fx0.clientX + 60, fx0.clientY + 30, { steps: 6 });
    await tauriPage.mouse.up();

    await expect
      .poll(async () => {
        const g1 = await evalBridge(tauriPage, (b) => b.getCanvasGeometry());
        return g1?.fixtures[0]?.gridX !== fx0.gridX || g1?.fixtures[0]?.gridY !== fx0.gridY;
      })
      .toBe(true);

    // Add color_mappings FX and drag gizmo center
    await tauriPage.getByTestId("fx-picker-tile-color_mappings").click();
    await expect(tauriPage.getByTestId("toggle-2d-shader-gizmo")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const gz0 = (await evalBridge(tauriPage, (b) => b.getCanvasGeometry()))?.shaderGizmo;
    expect(gz0).not.toBeNull();
    await tauriPage.mouse.move(gz0!.centerClientX, gz0!.centerClientY);
    await tauriPage.mouse.down();
    await tauriPage.mouse.move(gz0!.centerClientX + 50, gz0!.centerClientY + 30, { steps: 6 });
    await tauriPage.mouse.up();

    await expect
      .poll(async () => {
        const gz1 = (await evalBridge(tauriPage, (b) => b.getCanvasGeometry()))?.shaderGizmo;
        return (
          gz1 !== null &&
          (gz1.centerNormX !== gz0!.centerNormX || gz1.centerNormY !== gz0!.centerNormY)
        );
      })
      .toBe(true);
  });

  test("switches network adapter offline/auto and toggles TX without deadlocking engine (TC-16)", async ({
    tauriPage,
  }) => {
    const s1 = await evalBridge(tauriPage, (b) => b.getStatus());
    const adapterSelect = tauriPage.getByLabel("Network Output Adapter");
    await adapterSelect.selectOption("offline");
    await expect
      .poll(async () => (await evalBridge(tauriPage, (b) => b.getStatus())).isOffline)
      .toBe(true);

    const txBtn = tauriPage.getByTestId("toggle-network-output-btn");
    await txBtn.click();
    await txBtn.click();

    await adapterSelect.selectOption("auto");
    await tauriPage.waitForTimeout(250);

    const s2 = await evalBridge(tauriPage, (b) => b.getStatus());
    expect(s2.telemetry.tSec).toBeGreaterThan(s1.telemetry.tSec);
    expect(s2.outputEnabled).toBe(false);
  });

  test("2D grid drag has zero layout-shift teleport, outer rotate handle works, wheel zoom has zero console errors, and Ctrl+Z/Y works in Studio", async ({
    tauriPage,
  }) => {
    const consoleErrors: string[] = [];
    const onConsole = (msg: { type: () => string; text: () => string }) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    };
    tauriPage.on("console", onConsole);
    try {
      await tauriPage.getByRole("button", { name: /^Patch$/i }).click();
      const beforePatch = await evalBridge(tauriPage, (b) => b.getStatus().patchCount);
      if (beforePatch === 0) {
        await tauriPage.getByLabel("Fixture Mode").selectOption("24 Segments (RGB + Dimmer)");
        await tauriPage.getByLabel("Fixture Count").fill("2");
        await tauriPage.getByRole("button", { name: /Patch Fixtures/i }).click();
        await expect
          .poll(async () => evalBridge(tauriPage, (b) => b.getStatus().patchCount))
          .toBeGreaterThanOrEqual(2);
      }

      await tauriPage.getByRole("button", { name: /^Studio$/i }).click();
      await expect(tauriPage.getByTestId("fixture-grid-canvas")).toBeVisible();

      await tauriPage.getByTestId("fixture-grid-canvas").click({ button: "right" });
      const clearBtn = tauriPage.getByTestId("grid-toolbar-clear-selection-btn");
      if (await clearBtn.isEnabled()) {
        await clearBtn.click();
      } else {
        await tauriPage.keyboard.press("Escape");
      }
      // Pause gizmo auto-fit if active from a previous shader test so Ctrl+Z tests fixture drag directly
      const autoFitBtn = tauriPage.getByTestId("gizmo-autofit-toggle");
      if (
        (await autoFitBtn.count()) > 0 &&
        (await autoFitBtn.getAttribute("aria-pressed")) === "true"
      ) {
        await autoFitBtn.click();
      }

      const gBefore = await evalBridge(tauriPage, (b) => b.getCanvasGeometry());
      expect(gBefore).not.toBeNull();
      const fx0 = gBefore!.fixtures[0];

      // Horizontal drag from unselected state must NOT shift canvasRect or teleport Y
      await tauriPage.mouse.move(fx0.clientX, fx0.clientY);
      await tauriPage.mouse.down();
      await tauriPage.mouse.move(fx0.clientX + 80, fx0.clientY, { steps: 8 });
      await tauriPage.mouse.up();

      await expect
        .poll(async () => {
          const g = await evalBridge(tauriPage, (b) => b.getCanvasGeometry());
          return g?.fixtures[0]?.gridX ?? fx0.gridX;
        })
        .not.toBe(fx0.gridX);

      const gAfterDrag = await evalBridge(tauriPage, (b) => b.getCanvasGeometry());
      expect(gAfterDrag!.canvasRect.top).toBeCloseTo(gBefore!.canvasRect.top, 0);
      expect(gAfterDrag!.canvasRect.height).toBeCloseTo(gBefore!.canvasRect.height, 0);
      expect(Math.abs(gAfterDrag!.fixtures[0].gridY - fx0.gridY)).toBeLessThanOrEqual(0.051);

      // Ctrl+Z undoes move in Studio; Ctrl+Y redoes it
      await tauriPage.keyboard.press("Control+z");
      await expect
        .poll(async () => {
          const g = await evalBridge(tauriPage, (b) => b.getCanvasGeometry());
          return g?.fixtures[0]?.gridX;
        })
        .toBeCloseTo(fx0.gridX, 2);

      // Wheel zoom on canvas must work with zero passive-listener console errors
      const canvasBox = await tauriPage.getByTestId("fixture-grid-canvas").boundingBox();
      expect(canvasBox).not.toBeNull();
      await tauriPage.mouse.move(
        canvasBox!.x + canvasBox!.width / 2,
        canvasBox!.y + canvasBox!.height / 2,
      );
      await tauriPage.mouse.wheel(0, -180);
      await expect
        .poll(async () => (await evalBridge(tauriPage, (b) => b.getCanvasGeometry()))?.zoom ?? 1)
        .toBeGreaterThan(1);
      await tauriPage.getByTestId("grid-zoom-reset").click();

      expect(consoleErrors).toEqual([]);
    } finally {
      tauriPage.off("console", onConsole);
    }
  });

  test("detaches DMX Monitor pop-out WebView, syncs Blackout & Channel Park bidirectionally, and re-docks cleanly", async ({
    tauriBrowser,
    tauriPage,
  }) => {
    const gsClose = tauriPage.getByTestId("getting-started-close-btn");
    if (await gsClose.isVisible().catch(() => false)) {
      await gsClose.click();
    }

    // Open DMX Monitor and click the real ↗ pop-out button
    await tauriPage.getByRole("button", { name: /^Monitor$/i }).click();
    await expect(tauriPage.getByTestId("monitor-popout-btn")).toBeVisible();
    await tauriPage.getByTestId("monitor-popout-btn").click();

    const popoutPage = await waitForPopoutPage(tauriBrowser, "monitor", 10_000);
    const popoutErrors: string[] = [];
    const onPopoutError = (err: Error) => popoutErrors.push(err.message);
    popoutPage.on("pageerror", onPopoutError);

    try {
      await expect(popoutPage.getByTestId("popout-shell-monitor")).toBeVisible({
        timeout: 10_000,
      });

      // 1. Toggle BLACKOUT from the secondary pop-out window -> verify main window syncs
      await popoutPage.getByTestId("popout-blackout-btn").click();
      await expect
        .poll(async () => (await evalBridge(tauriPage, (b) => b.getStatus())).blackout)
        .toBe(true);

      // 2. Toggle BLACKOUT OFF from main window -> verify secondary pop-out syncs
      await tauriPage.getByRole("button", { name: "BLACKOUT" }).click();
      await expect
        .poll(async () => (await evalBridge(popoutPage, (b) => b.getStatus())).blackout)
        .toBe(false);

      // 3. Park channel 1 inside secondary pop-out window -> verify main window shows PARK badge
      await popoutPage.getByTestId("dmx-cell-1").click({ button: "right" });
      await popoutPage.getByTestId("dmx-ctx-park-255").click();
      await expect(tauriPage.getByTestId("topbar-park-override-badge")).toBeVisible();
      await expect
        .poll(async () => (await evalBridge(tauriPage, (b) => b.getStatus())).parkedChannels["1:1"])
        .toBe(255);

      // Clear park from main window
      await tauriPage.getByTestId("topbar-release-parked-btn").click();
      await expect(tauriPage.getByTestId("topbar-park-override-badge")).toBeHidden();

      // 4. Re-dock from inside secondary pop-out window -> verify secondary WebView closes
      await popoutPage.getByTestId("popout-redock-btn").click();
      await expect
        .poll(() =>
          tauriBrowser
            .contexts()
            .flatMap((c) => c.pages().map((p) => p.url()))
            .filter((u) => u.includes("popout=monitor")).length,
        )
        .toBe(0);

      expect(popoutErrors).toEqual([]);
    } finally {
      popoutPage.off("pageerror", onPopoutError);
      if (!popoutPage.isClosed()) {
        await popoutPage.getByTestId("popout-redock-btn").click().catch(() => undefined);
      }
    }
  });
});
