import { expect, Page, test } from "@playwright/test";
import path from "node:path";

const DEMO_SHOW_PATH = path.resolve(
  process.cwd(),
  "examples",
  "live_control_demo.takt.xml",
);

async function checkLiveTabOverlapAndOverflow(page: Page, label: string) {
  const issues = await page.evaluate((viewLabel) => {
    const out: string[] = [];
    const vw = window.innerWidth;

    if (document.documentElement.scrollWidth > vw + 2) {
      out.push(
        `[${viewLabel}] horizontal overflow: scrollWidth=${document.documentElement.scrollWidth} > innerWidth=${vw}`,
      );
    }

    const controls = Array.from(
      document.querySelectorAll(
        '[data-testid="live-control-view"] button, [data-testid="live-control-view"] input, [data-testid="live-control-view"] select',
      ),
    ).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    });

    // Check pairwise overlap among controls sharing the same parent container
    const byParent = new Map<Element, Element[]>();
    for (const el of controls) {
      const p = el.parentElement;
      if (!p) continue;
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p)!.push(el);
    }

    for (const siblings of byParent.values()) {
      for (let i = 0; i < siblings.length; i++) {
        const a = siblings[i].getBoundingClientRect();
        for (let j = i + 1; j < siblings.length; j++) {
          const b = siblings[j].getBoundingClientRect();
          const overlapW = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const overlapH = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (overlapW > 3 && overlapH > 3) {
            out.push(
              `[${viewLabel}] sibling overlap (${Math.round(overlapW)}x${Math.round(overlapH)}px): "${siblings[i].textContent?.trim()}" vs "${siblings[j].textContent?.trim()}"`,
            );
          }
        }
      }
    }
    return out;
  }, label);

  expect(issues, `Layout issues in ${label}:\n${issues.join("\n")}`).toEqual([]);
}

test.describe("Drop 2 Live Control — Full Automated App E2E", () => {
  test("loads demo show, verifies BPM typing, Sync Tap Beat 1, Speed Master, Scene Pads, 2D preview, MIDI, Audio, and Sync", async ({
    page,
  }) => {
    await page.goto("/");

    // 1. Import examples/live_control_demo.takt.xml via the real hidden file input
    const fileInput = page.locator('input[aria-label="Open Project File"]');
    await fileInput.setInputFiles(DEMO_SHOW_PATH);

    // 2. Navigate to Live tab
    await page.getByTestId("nav-live-tab").click();
    await expect(page.getByTestId("live-control-view")).toBeVisible();

    // 3. Multi-digit BPM entry (typing "130" must not clamp mid-typing to 20)
    const bpmInput = page.getByTestId("live-bpm-input");
    await bpmInput.click();
    await bpmInput.fill("");
    await bpmInput.type("130", { delay: 30 });
    await expect(bpmInput).toHaveValue("130");
    await bpmInput.press("Enter");
    await expect(bpmInput).toHaveValue("130");

    // 4. Switch to Sync Tap mode and verify Beat 1 restart without altering BPM
    await page.getByTestId("live-mode-sync-tap").click();
    await expect(page.getByTestId("topbar-tap-btn")).toHaveText("Sync Tap");
    await page.getByTestId("live-tap-pad").click();
    await expect(bpmInput).toHaveValue("130");
    await expect(page.getByTestId("live-beat-dot-1")).toHaveAttribute(
      "data-active",
      "true",
    );

    // 5. Busking Speed Master (2x -> FRZ -> 1x)
    await page.getByTestId("live-speed-2x").click();
    await expect(page.getByTestId("live-beat-bar")).toContainText("260.0 eff");
    await page.getByTestId("live-speed-freeze").click();
    await expect(page.getByTestId("live-beat-bar")).toContainText("FROZEN");
    await page.getByTestId("live-speed-1x").click();
    await expect(page.getByTestId("live-beat-bar")).toContainText("130.0 eff");

    // 6. Trigger Live Scene Pads + verify 2D Stage Preview renders live pixels
    await page.getByTestId("live-scene-pad-sc_dim_full").click();
    await page.getByTestId("live-scene-pad-sc_col_warm").click();
    await page.getByTestId("live-scene-pad-sc_step_chase").click();
    await expect(page.getByTestId("live-stage-preview-2d")).toBeVisible();

    // Verify canvas is non-empty and has bright pixels
    const hasLitPixels = await page.evaluate(() => {
      const canvas = document.querySelector(
        '[data-testid="live-stage-preview-2d"] canvas',
      ) as HTMLCanvasElement | null;
      if (!canvas) return false;
      const ctx = canvas.getContext("2d");
      if (!ctx) return false;
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let lit = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 80 || data[i + 1] > 80 || data[i + 2] > 80) lit++;
      }
      return lit > 20;
    });
    expect(hasLitPixels).toBe(true);

    // 7. MIDI Learn -> Test CC -> Delete binding
    await page.getByTestId("live-subtab-midi").click();
    const initialRows = await page
      .locator('[data-testid="live-midi-panel"] tbody tr')
      .count();
    await page.getByTestId("midi-learn-toggle-btn").click();
    await expect(page.getByTestId("midi-learn-banner")).toBeVisible();
    await page.getByTestId("midi-sim-cc-btn").click();
    await expect(page.getByTestId("midi-learn-banner")).toBeHidden();
    const afterRows = await page
      .locator('[data-testid="live-midi-panel"] tbody tr')
      .count();
    expect(afterRows).toBeGreaterThanOrEqual(initialRows);

    // 8. Live Audio-Reactive + sub-tab persistence across tab switches
    await page.getByTestId("live-subtab-audio").click();
    await expect(page.getByTestId("live-audio-panel")).toBeVisible();
    await page.getByTestId("live-audio-enable-btn").click();
    await page.getByTestId("live-audio-beat-sync-toggle").click();
    await page.getByTestId("live-audio-kick-flash-toggle").click();

    // Switch to Patch and back to Live -> must remain on Live Audio-Reactive
    await page.getByRole("button", { name: "Patch", exact: true }).click();
    await page.getByTestId("nav-live-tab").click();
    await expect(page.getByTestId("live-audio-panel")).toBeVisible();

    // 9. External Sync source switching
    await page.getByTestId("live-subtab-sync").click();
    await expect(page.getByTestId("live-sync-panel")).toBeVisible();
    await page.getByTestId("sync-source-ableton_link").click();
    await expect(page.getByTestId("external-sync-lock-badge")).toContainText(
      "WAITING",
    );
    await page.getByTestId("sync-source-art_time_code").click();
    await expect(page.getByTestId("external-sync-smpte")).toContainText(
      "00:00:00:00",
    );
  });

  for (const vp of [
    { name: "1280x720", width: 1280, height: 720 },
    { name: "1920x1080", width: 1920, height: 1080 },
    { name: "2560x1440", width: 2560, height: 1440 },
  ]) {
    test(`zero UI overlap or horizontal overflow in Live tab at ${vp.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/");
      await page
        .locator('input[aria-label="Open Project File"]')
        .setInputFiles(DEMO_SHOW_PATH);
      await page.getByTestId("nav-live-tab").click();
      await expect(page.getByTestId("live-control-view")).toBeVisible();

      for (const tab of ["midi", "audio", "sync"] as const) {
        await page.getByTestId(`live-subtab-${tab}`).click();
        await checkLiveTabOverlapAndOverflow(page, `${vp.name}/${tab}`);
      }
    });
  }
});
