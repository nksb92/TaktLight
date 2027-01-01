import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { planModeSwitchLocally } from "../../lib/patchLogic";
import { useTaktStore } from "../../store/useTaktStore";
import {
  seedTestFixturesInStore,
  TEST_TUBE_8SEG_ID,
} from "../../test/testFixtures";
import { FixtureBuilder } from "../FixtureBuilder";
import { PatchView } from "../PatchView";

describe("Drop 11.1 — Fixtures & Patch Clean Separation", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useTaktStore.getState().resetForTest();
  });

  it("renders Fixtures as a pure 2-column library browser & creator without Project Fixtures or Patch handoff", async () => {
    // Add test tube fixture alongside shipped standard fixtures
    const standardSummaries = useTaktStore.getState().fixtureSummaries;
    const standardCache = useTaktStore.getState().fixtureDetailsCache;
    seedTestFixturesInStore();
    useTaktStore.setState((s) => ({
      fixtureSummaries: [...standardSummaries, ...s.fixtureSummaries],
      fixtureDetailsCache: { ...standardCache, ...s.fixtureDetailsCache },
    }));

    render(<FixtureBuilder />);

    expect(screen.queryByTestId("project-fixtures-column")).not.toBeInTheDocument();
    expect(screen.queryByTestId("fixture-detail-patch-btn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("fixture-detail-alias-input")).not.toBeInTheDocument();
    expect(screen.queryByTestId("fixture-detail-group-input")).not.toBeInTheDocument();

    expect(screen.getByTestId("unified-fixture-db-column")).toBeInTheDocument();
    expect(screen.getByTestId("fixture-details-column")).toBeInTheDocument();

    // Filter pills: All | Custom | Standard | OFL | QLC+ | Favorites
    fireEvent.click(screen.getByTestId("fixture-source-filter-custom"));
    const customItem = await screen.findByTestId(
      `catalog-item-${TEST_TUBE_8SEG_ID}`,
    );
    fireEvent.click(customItem);
    fireEvent.contextMenu(customItem);

    await waitFor(() => {
      expect(screen.getByTestId("fixture-detail-edit-template-btn")).toHaveTextContent(
        /Edit Fixture/i,
      );
      expect(screen.getByTestId("fixture-detail-delete-btn")).toBeInTheDocument();
    });

    // Confirmed delete on Custom profile removes it from user library
    fireEvent.click(screen.getByTestId("fixture-detail-delete-btn"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Delete Fixture$/i }));
      await Promise.resolve();
    });
    expect(
      useTaktStore
        .getState()
        .fixtureSummaries.some((s) => s.id === TEST_TUBE_8SEG_ID),
    ).toBe(false);

    // Standard profile shows Edit as Template and hides Delete in right-click menu
    fireEvent.click(screen.getByTestId("fixture-source-filter-standard"));
    const stdItem = await screen.findByTestId("catalog-item-standard/rlcv3.json");
    fireEvent.click(stdItem);
    fireEvent.contextMenu(stdItem);
    await waitFor(() => {
      expect(screen.getByTestId("fixture-detail-edit-template-btn")).toHaveTextContent(
        /Edit as Template/i,
      );
      expect(screen.queryByTestId("fixture-detail-delete-btn")).not.toBeInTheDocument();
    });
  });

  it("supports Patch 3-pane console: RDM modal, Picker drag-to-grid, In Show filter, Direct Address Move, and Inspect in Fixtures jump", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Patch$/i }));

    // Full-viewport 3-pane shell
    expect(screen.getByTestId("patch-workspace")).toBeInTheDocument();
    expect(screen.getByTestId("patch-picker-pane")).toBeInTheDocument();
    expect(screen.getByTestId("patch-center-pane")).toBeInTheDocument();
    expect(screen.getByTestId("patch-inspector-pane")).toBeInTheDocument();

    // Open & close Art-Net RDM Modal via header button + Escape / Close button
    fireEvent.click(screen.getByTestId("patch-rdm-btn"));
    expect(screen.getByTestId("artnet-rdm-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("artnet-rdm-modal-close"));
    expect(screen.queryByTestId("artnet-rdm-modal")).not.toBeInTheDocument();

    // Drag a profile from the Left Picker directly onto 512-channel grid cell U1.010
    const pickerItem = await screen.findByTestId(
      "patch-picker-item-standard/generic_rgb_3ch.json",
    );
    const targetCell = screen.getByTestId("patch-u1-ch10");
    const origElemFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn(() => targetCell);
    try {
      fireEvent(
        pickerItem,
        new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 20, clientY: 20 }),
      );
      fireEvent(
        window,
        new MouseEvent("pointermove", { bubbles: true, clientX: 300, clientY: 120 }),
      );
      fireEvent(
        window,
        new MouseEvent("pointerup", { bubbles: true, clientX: 300, clientY: 120 }),
      );
    } finally {
      document.elementFromPoint = origElemFromPoint;
    }

    await waitFor(() => {
      expect(useTaktStore.getState().showState.patch).toHaveLength(1);
    });
    expect(useTaktStore.getState().showState.patch[0].address).toBe(10);

    // "In Show" quick filter shows only patched profile(s)
    fireEvent.click(screen.getByTestId("patch-picker-filter-in_show"));
    await waitFor(() => {
      expect(
        screen.getByTestId("patch-picker-item-standard/generic_rgb_3ch.json"),
      ).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("patch-picker-filter-favorites"));
    fireEvent.click(screen.getByTestId("patch-picker-filter-all"));

    // Direct numeric Universe + Address move in Right Inspector
    fireEvent.change(screen.getByTestId("inspector-universe-input"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByTestId("inspector-address-input"), {
      target: { value: "25" },
    });
    fireEvent.click(screen.getByTestId("inspector-move-apply-btn"));
    await waitFor(() => {
      const moved = useTaktStore.getState().showState.patch[0];
      expect(moved.universe).toBe(2);
      expect(moved.address).toBe(25);
    });

    // Switch Rig Table scope to All Universes and click Inspect / Edit Profile in Fixtures
    fireEvent.click(screen.getByTestId("patch-table-scope-all"));
    expect(screen.getByTestId("patch-block-fx_001")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("inspector-open-in-fixtures-btn"));
    expect(useTaktStore.getState().activeTab).toBe("fixtures");
    expect(useTaktStore.getState().selectedFixtureId).toBe(
      "standard/generic_rgb_3ch.json",
    );
  });

  it("switches DMX mode in place with inline collision resolution (Shift Following & Move to Next Free) and atomic Undo", async () => {
    seedTestFixturesInStore();
    const store = useTaktStore.getState();
    // Patch two 8-seg test tubes back-to-back in 6ch Basic Mode at U1.001 and U1.007
    await store.patchFixtures(
      TEST_TUBE_8SEG_ID,
      "6ch Basic Mode",
      "Tube",
      2,
      1,
      1,
    );
    const fx1 = useTaktStore.getState().showState.patch[0];
    const fx2 = useTaktStore.getState().showState.patch[1];
    expect(fx1.address).toBe(1);
    expect(fx2.address).toBe(7);

    useTaktStore.getState().selectFixtureInstance(fx1.id);
    render(<PatchView />);

    // Widening Tube 1 from 6ch -> 34ch collides with Tube 2 at U1.007 -> shows Conflict Card
    const modeSelect = await screen.findByTestId("inspector-dmx-mode-select");
    fireEvent.change(modeSelect, { target: { value: "34ch Pixel Mode" } });
    const conflictCard = await screen.findByTestId("mode-switch-conflict-card");
    expect(conflictCard).toHaveTextContent(/Tube 2/i);

    // Test Cancel dismisses card without mutating patch
    fireEvent.click(screen.getByTestId("mode-switch-cancel-btn"));
    expect(screen.queryByTestId("mode-switch-conflict-card")).not.toBeInTheDocument();

    // Re-trigger and resolve with Shift Following Fixtures -> Tube 1 stays at 1 (34ch), Tube 2 shifts to 35
    fireEvent.change(modeSelect, { target: { value: "34ch Pixel Mode" } });
    fireEvent.click(await screen.findByTestId("mode-switch-shift-btn"));
    await waitFor(() => {
      const p = useTaktStore.getState().showState.patch;
      expect(p[0].mode).toBe("34ch Pixel Mode");
      expect(p[0].channel_count).toBe(34);
      expect(p[0].address).toBe(1);
      expect(p[1].address).toBe(35);
    });

    // Single Undo restores both Tube 1's 6ch mode and Tube 2's U1.007 address atomically
    await act(async () => {
      await useTaktStore.getState().undoShow();
    });
    expect(useTaktStore.getState().showState.patch[0].mode).toBe("6ch Basic Mode");
    expect(useTaktStore.getState().showState.patch[1].address).toBe(7);

    // Re-trigger and resolve with Move to Next Free Spot -> Tube 2 stays at 7, Tube 1 moves to 13
    fireEvent.change(modeSelect, { target: { value: "34ch Pixel Mode" } });
    fireEvent.click(await screen.findByTestId("mode-switch-move-btn"));
    await waitFor(() => {
      const p = useTaktStore.getState().showState.patch;
      expect(p[0].mode).toBe("34ch Pixel Mode");
      expect(p[0].address).toBe(13);
      expect(p[1].address).toBe(7);
    });

    // Shrinking back to 6ch fits immediately without conflict card
    fireEvent.change(modeSelect, { target: { value: "6ch Basic Mode" } });
    await waitFor(() => {
      expect(useTaktStore.getState().showState.patch[0].channel_count).toBe(6);
    });
  });

  it("supports Ctrl/Shift multi-select in Patched Rig Table for batch Category, Calibration, and atomic Unpatch", async () => {
    const store = useTaktStore.getState();
    await store.patchFixtures(
      "standard/generic_rgb_3ch.json",
      "3ch RGB",
      "Par",
      3,
      1,
      1,
    );
    const [f1, f2, f3] = useTaktStore.getState().showState.patch;
    render(<PatchView />);

    // Click row 1, then Shift+Click row 3 to select all 3 fixtures
    fireEvent.click(screen.getByTestId(`patch-block-${f1.id}`));
    fireEvent.click(screen.getByTestId(`patch-block-${f3.id}`), {
      shiftKey: true,
    });
    expect(screen.getByTestId("patch-multiselect-badge")).toHaveTextContent(
      "3 selected",
    );
    expect(screen.getByTestId("patch-batch-inspector")).toBeInTheDocument();

    // Ctrl+Click row 2 toggles it off -> 2 selected
    fireEvent.click(screen.getByTestId(`patch-block-${f2.id}`), {
      ctrlKey: true,
    });
    expect(screen.getByTestId("patch-multiselect-badge")).toHaveTextContent(
      "2 selected",
    );

    // Batch update Auto-Pilot Category on the 2 selected fixtures
    fireEvent.change(screen.getByTestId("batch-role-select"), {
      target: { value: "wash" },
    });
    await waitFor(() => {
      const p = useTaktStore.getState().showState.patch;
      expect(p.find((x) => x.id === f1.id)?.role).toBe("wash");
      expect(p.find((x) => x.id === f2.id)?.role).toBeUndefined();
      expect(p.find((x) => x.id === f3.id)?.role).toBe("wash");
    });

    // Batch apply calibration
    fireEvent.click(screen.getByTestId("batch-apply-calibration-btn"));
    // Batch unpatch removes both selected in 1 atomic undo step
    fireEvent.click(screen.getByTestId("batch-unpatch-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.patch).toHaveLength(1);
      expect(useTaktStore.getState().showState.patch[0].id).toBe(f2.id);
    });

    await act(async () => {
      await useTaktStore.getState().undoShow();
    });
    expect(useTaktStore.getState().showState.patch).toHaveLength(3);
  });

  it("planModeSwitchLocally handles boundary overflow under Rollover OFF vs ON", () => {
    const patch = [
      {
        id: "fx_end",
        profile: TEST_TUBE_8SEG_ID,
        mode: "6ch Basic Mode",
        name: "End Bar",
        universe: 1,
        address: 505,
        channel_count: 6,
        grid_pos: { x: 0.5, y: 0.5, rotation: 0, scale_x: 0.2, scale_y: 0.05 },
        calibration: {
          gamma: 2.2,
          min_dimmer_dmx: 0,
          max_dimmer_dmx: 255,
          white_mode: "replace" as const,
          white_gain: 1,
        },
      },
    ];
    const universes = [
      useTaktStore.getState().showState.network_outputs.universes[0],
    ];

    const overflow = planModeSwitchLocally(
      patch,
      universes,
      "fx_end",
      34,
      "shift_following",
      false,
    );
    expect(overflow?.kind).toBe("conflict");
    if (overflow?.kind === "conflict") {
      expect(overflow.conflict.overflowsUniverseBoundary).toBe(true);
    }

    const withRollover = planModeSwitchLocally(
      patch,
      universes,
      "fx_end",
      34,
      "strict",
      true,
    );
    expect(withRollover?.kind).toBe("ready");
    if (withRollover?.kind === "ready") {
      expect(withRollover.plan.targetUniverse).toBe(1);
      expect(withRollover.plan.targetAddress).toBe(505);
      expect(withRollover.plan.autoCreateUniverses.some((u) => u.id === 2)).toBe(
        true,
      );
    }
  });

  it("keeps + Universe stationary on the left outside the scrollable tab strip and renders a zero-shift move pill in the Patch header", async () => {
    const store = useTaktStore.getState();
    await store.patchFixtures(
      "standard/generic_rgb_3ch.json",
      "3ch RGB",
      "Par",
      1,
      1,
      1,
    );
    render(<PatchView />);

    const addUniBtn = screen.getByTestId("patch-add-universe-btn");
    const tabStrip = screen.getByTestId("patch-universe-tab-strip");
    // + Universe is stationary to the left, outside the scrollable strip
    expect(tabStrip.contains(addUniBtn)).toBe(false);
    expect(
      addUniBtn.compareDocumentPosition(tabStrip) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Vertical mouse wheel scrolls universe strip horizontally
    tabStrip.scrollLeft = 0;
    fireEvent.wheel(tabStrip, { deltaY: 80, deltaX: 0 });
    expect(tabStrip.scrollLeft).toBe(80);

    // Pick Address on Grid renders zero-shift move pill inside the Patch header bar
    fireEvent.click(screen.getByTestId("inspector-pick-grid-btn"));
    const movePill = screen.getByTestId("patch-moving-indicator");
    expect(movePill).toHaveTextContent(/Moving Par/i);

    // Hovering a cell updates the live destination readout inside the pill
    fireEvent.mouseEnter(screen.getByTestId("patch-u1-ch42"));
    expect(movePill).toHaveTextContent(/U1\.042/);

    fireEvent.click(within(movePill).getByRole("button", { name: /^Cancel$/i }));
    expect(
      screen.queryByTestId("patch-moving-indicator"),
    ).not.toBeInTheDocument();
  });

  it("omits global AUTO button from TopStatusBar and enforces mutually exclusive Fixtures filter strip with pinned Favorites", async () => {
    render(<App />);
    // Global AUTO pill belongs strictly inside Live, never in TopStatusBar
    expect(
      screen.queryByTestId("topbar-autopilot-toggle"),
    ).not.toBeInTheDocument();

    // Switch to Fixtures workspace
    fireEvent.click(screen.getByRole("button", { name: /^Fixtures$/i }));
    const favTargetId = "qlcplus/eurolite/led_bar_8_qcl";
    const euroliteRow = await screen.findByTestId(`catalog-item-${favTargetId}`);
    const starBtn = euroliteRow.querySelector("button");
    expect(starBtn).not.toBeNull();
    fireEvent.click(starBtn!);

    // Pinning: starred fixture moves to index 0 under All
    await waitFor(() => {
      const items = screen.getAllByTestId(/^catalog-item-/);
      expect(items[0]).toHaveAttribute("data-testid", `catalog-item-${favTargetId}`);
    });

    // Combinable Favorites toggle: filtering ★ Favorites shows starred items across source filters, toggling off restores full list
    fireEvent.click(screen.getByTestId("fixture-favorites-filter-btn"));
    await waitFor(() => {
      expect(screen.getAllByTestId(/^catalog-item-/)).toHaveLength(1);
    });
    fireEvent.click(screen.getByTestId("fixture-source-filter-qlcplus"));
    await waitFor(() => {
      expect(screen.getAllByTestId(/^catalog-item-/)).toHaveLength(1);
    });
    fireEvent.click(screen.getByTestId("fixture-source-filter-all"));
    fireEvent.click(screen.getByTestId("fixture-favorites-filter-btn"));
    await waitFor(() => {
      expect(screen.getAllByTestId(/^catalog-item-/).length).toBeGreaterThan(1);
    });
  });
});
