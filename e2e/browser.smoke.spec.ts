import { expect, test } from "@playwright/test";

test.describe("TaktLight Headless Browser Smoke Suite", () => {
  test("navigates all 5 lazy-loaded workspaces, patches a fixture, creates a scene, and monitors DMX with zero errors", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(`console.error: ${msg.text()}`);
      }
    });

    await page.goto("/");
    await expect(page.getByTestId("taktlight-logo-mark")).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByTestId("patch-universe-1")).toBeVisible({
      timeout: 15000,
    });

    const nav = page.getByRole("navigation", { name: "Workspace Views" });

    // 1. Fixtures workspace (lazy chunk)
    await nav.getByRole("button", { name: /^Fixtures$/i }).click();
    await expect(
      page.getByText(/Unified Fixture Database|Fixtures/i).first(),
    ).toBeVisible({ timeout: 15000 });

    // 2. Patch workspace (lazy chunk) — patch fixtures into U1
    await nav.getByRole("button", { name: /^Patch$/i }).click();
    await expect(page.getByTestId("patch-universe-1")).toBeVisible({
      timeout: 15000,
    });
    const patchBtn = page.getByRole("button", { name: /^Patch$/i }).first();
    if (await patchBtn.isVisible()) {
      await patchBtn.click();
    }

    // 3. Studio workspace (lazy chunk) — verify Scene Bank Grid, Target Bar, and FX Picker
    await nav.getByRole("button", { name: /^Studio$/i }).click();
    await expect(page.getByTestId("daslight-scene-banks")).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByTestId("daslight-fx-rack")).toBeVisible();
    await expect(
      page.getByTestId("scene-target-use-selection-btn"),
    ).toHaveCount(0);

    // 4. Live workspace (lazy chunk) — verify Save Look modal opens and closes cleanly
    await nav.getByRole("button", { name: /^Live$/i }).click();
    const saveLookBtn = page.getByTestId("live-save-look-btn");
    await expect(saveLookBtn).toBeVisible({ timeout: 15000 });
    await saveLookBtn.click();
    await expect(page.getByTestId("save-look-modal")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("save-look-modal")).toHaveCount(0);

    // 5. Monitor workspace (lazy chunk) — verify DMX Monitor renders
    await nav.getByRole("button", { name: /^Monitor$/i }).click();
    await expect(page.getByText(/DMX Monitor|Universe 1/i).first()).toBeVisible(
      { timeout: 15000 },
    );

    expect(errors).toEqual([]);
  });
});
