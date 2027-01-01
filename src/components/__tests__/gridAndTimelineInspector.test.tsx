import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import App from "../../App";
import { computeTargetGizmoBounds } from "../../lib/mixerLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { seedTestFixturesInStore, TEST_TUBE_8SEG_ID } from "../../test/testFixtures";

describe("2D Grid, Timeline Inspector & TopStatusBar Normal Usage", () => {
  beforeEach(() => {
    useTaktStore.getState().resetForTest();
    seedTestFixturesInStore();
  });

  it("toggles 2D shader gizmo, accepts negative GridPos, and resets rotation/scale", async () => {
    await useTaktStore
      .getState()
      .patchFixtures(
        TEST_TUBE_8SEG_ID,
        "34ch Pixel Mode",
        "Tube Grid",
        1,
        1,
        1,
      );
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Studio$/i }));

    // Add a 2D spatial shader so the gizmo toggle is active
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-color_mappings"));
      await Promise.resolve();
    });

    const gizmoBtn = screen.getByTestId("toggle-2d-shader-gizmo");
    // Auto-activated when color_mappings is selected; manual toggle hides and shows it
    expect(gizmoBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(gizmoBtn);
    expect(gizmoBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(gizmoBtn);
    expect(gizmoBtn).toHaveAttribute("aria-pressed", "true");

    // Negative Grid X & Y accepted without clamping to 0
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Grid X"), { target: { value: "-0.3" } });
      fireEvent.blur(screen.getByLabelText("Grid X"));
      fireEvent.change(screen.getByLabelText("Grid Y"), { target: { value: "-0.15" } });
      fireEvent.blur(screen.getByLabelText("Grid Y"));
      await Promise.resolve();
    });
    const gp = useTaktStore.getState().showState.patch[0].grid_pos;
    expect(gp.x).toBeCloseTo(-0.3, 2);
    expect(gp.y).toBeCloseTo(-0.15, 2);

    // Rotate and reset
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Grid Rotation"), { target: { value: "60" } });
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.patch[0].grid_pos.rotation).toBeCloseTo(60, 1);
    fireEvent.contextMenu(screen.getByTestId("fixture-grid-canvas"));
    fireEvent.click(screen.getByTestId("reset-rotation-scale-btn"));
    expect(useTaktStore.getState().showState.patch[0].grid_pos.rotation).toBe(0);
  });

  it("updates TimelineRightInspector settings (tempo, grid offset, align to playhead, transient toggles, stretch factor)", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Studio$/i }));
    fireEvent.click(screen.getByTestId("scene-play-zone-sc_tl_cyber_intro"));

    // Clip tab: select first clip, then update stretch factor & reset
    fireEvent.pointerDown(screen.getByTestId("clip-body-trk_1-0"), { clientX: 50, button: 0 });
    fireEvent.pointerUp(window);
    expect(screen.getByTestId("selected-clip-inspector")).toBeInTheDocument();
    await act(async () => {
      const stretchInput = screen.getByTestId("clip-stretch-factor-input");
      fireEvent.change(stretchInput, { target: { value: "1.5" } });
      fireEvent.blur(stretchInput);
      await Promise.resolve();
    });
    const clipAfterStretch =
      useTaktStore.getState().showState.timelines[0].tracks[0].clips[0];
    expect(clipAfterStretch.time_stretch).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByTestId("reset-clip-stretch-btn"));
      await Promise.resolve();
    });
    expect(
      useTaktStore.getState().showState.timelines[0].tracks[0].clips[0].time_stretch,
    ).toBe(false);

    // Settings tab: seek playhead to 1.25s, click Align Grid to Playhead, toggle transients
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Timeline Playhead Sec"), {
        target: { value: "1.25" },
      });
      await Promise.resolve();
    });
    fireEvent.click(screen.getByTestId("timeline-inspector-tab-settings"));
    expect(screen.getByTestId("timeline-settings-inspector")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId("align-grid-to-playhead-btn"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.timelines[0].grid_offset_sec).toBeCloseTo(
      1.25,
      2,
    );

    fireEvent.click(screen.getByTestId("timeline-tools-popover-btn"));
    const showTransBtn = screen.getByTestId("toggle-show-transients");
    expect(showTransBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(showTransBtn);
    expect(showTransBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("timeline-tools-popover-btn"));
  });

  it("switches network adapter offline/auto, tracks dirty state dot, and triggers scene via keyboard binding", async () => {
    await useTaktStore
      .getState()
      .patchFixtures(
        TEST_TUBE_8SEG_ID,
        "34ch Pixel Mode",
        "Tube Keys",
        1,
        1,
        1,
      );
    render(<App />);

    // Switch network adapter to offline and back to auto
    const adapterSelect = screen.getByLabelText("Network Output Adapter");
    await act(async () => {
      fireEvent.change(adapterSelect, { target: { value: "offline" } });
      await Promise.resolve();
    });
    expect(useTaktStore.getState().isOffline).toBe(true);
    await act(async () => {
      fireEvent.change(adapterSelect, { target: { value: "auto" } });
      await Promise.resolve();
    });
    expect(useTaktStore.getState().isOffline).toBe(false);

    // Unsaved dirty dot appears after mutation and clears on markShowSaved
    expect(screen.getByTestId("topbar-unsaved-dot")).toBeInTheDocument();
    act(() => {
      useTaktStore.getState().markShowSaved();
    });
    expect(screen.queryByTestId("topbar-unsaved-dot")).not.toBeInTheDocument();

    // Assign key binding 'M' to sc_new_1 via Scene Properties -> Learn Key
    fireEvent.click(screen.getByRole("button", { name: /^Studio$/i }));
    fireEvent.click(screen.getByTitle("Scene Properties"));
    fireEvent.click(screen.getByTestId("inspector-learn-key-btn"));
    fireEvent.click(screen.getByTestId("scene-play-zone-sc_new_1"));
    fireEvent.keyDown(window, { key: "m" });
    expect(useTaktStore.getState().keyBindings["sc_new_1"]).toBe("M");
    fireEvent.click(screen.getByTestId("exit-mapping-overlay-btn"));
    fireEvent.click(screen.getByTitle("FX Rack"));

    await act(async () => {
      fireEvent.keyDown(window, { key: "m" });
      await Promise.resolve();
    });
    expect(
      useTaktStore
        .getState()
        .activeScenes.some((s) => s.scene_id === "sc_new_1" && s.release_t_sec === null),
    ).toBe(true);
  });

  it("handles 2D Grid wheel zoom, Space-drag pan, global Ctrl+Z/Ctrl+Y in Studio, and hides 2D gizmo Fit on 1D Color Wave", async () => {
    await useTaktStore
      .getState()
      .patchFixtures(
        TEST_TUBE_8SEG_ID,
        "34ch Pixel Mode",
        "Tube Bar",
        2,
        1,
        1,
      );
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Studio$/i }));

    // Fixed bottom status bar always mounted for zero canvas layout shift
    expect(screen.getByTestId("grid-bottom-status-bar")).toBeInTheDocument();

    // Native wheel zoom on canvas updates zoom percentage cleanly
    const canvas = screen.getByTestId("fixture-grid-canvas");
    expect(screen.getByTestId("grid-zoom-value")).toHaveTextContent("100%");
    await act(async () => {
      canvas.dispatchEvent(
        new WheelEvent("wheel", { deltaY: -120, bubbles: true, cancelable: true }),
      );
      await Promise.resolve();
    });
    expect(screen.getByTestId("grid-zoom-value")).toHaveTextContent("115%");

    // Space-drag pan on canvas
    await act(async () => {
      fireEvent.keyDown(window, { code: "Space", key: " " });
      fireEvent.pointerDown(canvas, { button: 0, clientX: 200, clientY: 200 });
      fireEvent.pointerMove(canvas, { clientX: 240, clientY: 220 });
      fireEvent.pointerUp(canvas);
      fireEvent.keyUp(window, { code: "Space", key: " " });
      fireEvent.blur(window);
      await Promise.resolve();
    });

    // 1D COLOR WAVE must NOT show 2D-only "Fit Gizmo to Targets" button
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-color_mappings"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-mode-1d-btn"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("fx-submenu-header-color_fx")).toBeInTheDocument();
    expect(screen.queryByTestId("inspector-gizmo-fit-btn")).not.toBeInTheDocument();

    // 2D COLOR MAP keeps Fit/Auto gizmo controls strictly in the 2D Stage Grid (never duplicated in FX Inspector)
    await act(async () => {
      fireEvent.click(screen.getByTestId("quick-add-scene-Bank 1"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-color_mappings"));
      await Promise.resolve();
    });
    expect(screen.queryByTestId("inspector-gizmo-fit-btn")).not.toBeInTheDocument();
    expect(screen.getByTestId("gizmo-autofit-toggle")).toBeInTheDocument();

    const st = useTaktStore.getState();
    const boundsAll = computeTargetGizmoBounds({
      compiledCells: st.compiledCells,
      patch: st.showState.patch,
      groups: st.showState.groups,
      targetGroup: "all",
      fallbackFixtureIds: [st.showState.patch[0].id],
    });
    const boundsSingle = computeTargetGizmoBounds({
      compiledCells: st.compiledCells,
      patch: st.showState.patch,
      groups: st.showState.groups,
      targetGroup: st.showState.patch[0].id,
      fallbackFixtureIds: [st.showState.patch[0].id],
    });
    expect(boundsAll.boxHalfY).toBeGreaterThan(boundsSingle.boxHalfY);

    // Global Ctrl+Z / Ctrl+Y works directly in Studio (reverts and reapplies revision)
    const revBeforeUndo = useTaktStore.getState().showRevision;
    expect(useTaktStore.getState().canUndo).toBe(true);
    await act(async () => {
      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showRevision).not.toBe(revBeforeUndo);
    expect(useTaktStore.getState().canRedo).toBe(true);
    await act(async () => {
      fireEvent.keyDown(window, { key: "y", ctrlKey: true });
      await Promise.resolve();
    });
    expect(useTaktStore.getState().canRedo).toBe(false);
  });

  it("keeps Auto Timeline inspector scrollable both standalone and embedded without flex/overflow-hidden traps", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Studio$/i }));
    fireEvent.click(screen.getByTestId("scene-play-zone-sc_tl_cyber_intro"));

    // Docked timeline container must be a flex column so TimelineEditor height stays bounded
    const dock = screen.getByTestId("daslight-timeline-dock");
    expect(dock.className).toContain("flex");
    expect(dock.className).toContain("flex-col");

    // 1. Embedded Auto Timeline inside TimelineRightInspector uses outer ScrollArea without nested overflow-hidden
    fireEvent.click(screen.getByTestId("timeline-inspector-tab-auto"));
    const embeddedPanel = screen.getByTestId("auto-timeline-panel");
    expect(embeddedPanel.className).not.toContain("overflow-hidden");
    expect(screen.getByTestId("auto-timeline-body")).toBeInTheDocument();

    // 2. Standalone Auto Timeline sidebar (opened via timeline toolbar button) has bounded flex-1 min-h-0 ScrollArea
    fireEvent.click(screen.getByTestId("timeline-auto-panel-toggle"));
    const scrollContainers = screen.getAllByTestId("auto-timeline-scroll");
    expect(scrollContainers.length).toBeGreaterThanOrEqual(1);
    expect(scrollContainers[0].className).toContain("overflow-y-auto");
    expect(scrollContainers[0].className).toContain("min-h-0");
  });
});
