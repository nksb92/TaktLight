import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../../App";
import { StudioWorkspace } from "../StudioWorkspace";
import { useTaktStore } from "../../store/useTaktStore";

describe("Drop 9.5 Phase 3 — 4-Tile FX, StepChase Color, Blind/Dark Hint, Group Clarity & Momentary Locate", () => {
  beforeEach(async () => {
    useTaktStore.getState().resetForTest();
    useTaktStore.setState({
      activeTab: "studio",
      outputEnabled: false,
      studioBlindMode: false,
      activeGroupFilterId: "all",
      identifiedFixtureId: null,
      activeScenes: [],
    });
    await useTaktStore.getState().loadFixtures();
    await useTaktStore.getState().loadShowSnapshot();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders unified 4-tile FX picker, toggles 2D Stage / 1D Order, configures StepChase Color mode & renders FX badges (#37, #38.1)", async () => {
    const store = useTaktStore.getState();
    await store.patchFixtures(
      "standard/rlcv3.json",
      "8 Segments (RGB + Dimmer)",
      "Bar",
      2,
      1,
      1,
    );

    render(<StudioWorkspace />);

    // 4-Tile FX Picker: COLOR FX (2D default + 1D sub-pill), DIMMER WAVE, STEP CHASER, DIMMER STEP
    expect(screen.getByTestId("fx-picker-tile-color_mappings")).toHaveTextContent("COLOR FX");
    expect(screen.getByTestId("fx-picker-tile-mappings")).toHaveTextContent("DIMMER WAVE");
    expect(screen.getByTestId("fx-picker-tile-chaser_fx")).toHaveTextContent("STEP CHASER");
    expect(screen.getByTestId("fx-picker-tile-value_fx")).toHaveTextContent("DIMMER STEP");

    // Enter COLOR FX (2D Stage) and switch to 1D Order inside submenu
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-color_mappings"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("fx-dimension-switcher")).toBeInTheDocument();
    expect(screen.getByTestId("fx-mode-2d-btn")).toHaveAttribute("aria-pressed", "true");
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-mode-1d-btn"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("fx-submenu-header-color_fx")).toBeInTheDocument();

    // Check COLOR strip shows FX pill badge in PalettesAndControls
    fireEvent.click(screen.getByRole("button", { name: /^COLOR$/i }));
    expect(screen.getByTestId("fx-modulated-badge-color")).toHaveTextContent("FX");

    // Switch back to picker via FX tab right-click and pick STEP CHASER -> enable Trait-Space Color Mode
    fireEvent.contextMenu(screen.getByTestId("fx-stack-tab-0"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("toggle-fx-picker-btn"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-chaser_fx"));
      await Promise.resolve();
    });
    const colorToggle = screen.getByTestId("step-chase-color-mode-toggle");
    expect(colorToggle).toHaveAttribute("aria-pressed", "false");
    await act(async () => {
      fireEvent.click(colorToggle);
      await Promise.resolve();
    });
    expect(colorToggle).toHaveAttribute("aria-pressed", "true");
    await act(async () => {
      fireEvent.change(screen.getByTestId("step-chase-fg-color"), {
        target: { value: "#00ffaa" },
      });
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.change(screen.getByTestId("step-chase-bg-color"), {
        target: { value: "#110033" },
      });
      await Promise.resolve();
    });
    const getChase = () => {
      const st = useTaktStore.getState();
      const sc = st.showState.scenes.find((s) => s.id === st.selectedSceneId) ?? st.showState.scenes[0];
      const blk = st.showState.fx_library.find((b) => b.id === sc.block_refs[0]);
      return blk?.elements.find((e) => e.kind === "step_chase");
    };
    const chase = getChase();
    expect(chase && chase.kind === "step_chase" && chase.chase_color_hex).toBe("#00FFAA");
    expect(chase && chase.kind === "step_chase" && chase.bg_color_hex).toBe("#110033");

    // Clear background color & toggle Color mode back OFF
    await act(async () => {
      fireEvent.click(screen.getByTestId("step-chase-clear-bg-btn"));
      await Promise.resolve();
    });
    const chase2 = getChase();
    expect(chase2 && chase2.kind === "step_chase" && chase2.bg_color_hex).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByTestId("step-chase-color-mode-toggle"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("step-chase-color-mode-toggle")).toHaveAttribute("aria-pressed", "false");

    // Also test DIMMER WAVE 2D <-> 1D switcher & COLOR FX 2D return
    fireEvent.contextMenu(screen.getByTestId("fx-stack-tab-0"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("toggle-fx-picker-btn"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-mappings"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-mode-1d-btn"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("fx-submenu-header-curve_fx")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-mode-2d-btn"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("fx-submenu-header-mappings")).toBeInTheDocument();
  });

  it("hides SEGMENT strip on 1-cell targets (#30) and shows Studio BLIND + honest Dark-Output Hint (#40, #41)", async () => {
    const store = useTaktStore.getState();
    await store.patchFixtures(
      "standard/rlcv3.json",
      "1 Segment (RGB + Dimmer)",
      "Par",
      1,
      1,
      1,
    );

    render(<StudioWorkspace />);
    // 1-cell fixture with master dimmer must NOT render redundant SEGMENT strip
    expect(screen.getByTestId("scene-master-dimmer-strip")).toBeInTheDocument();
    expect(screen.queryByTestId("scene-segment-dimmer-strip")).not.toBeInTheDocument();

    // Toggle Studio BLIND mode
    const blindBtn = screen.getByTestId("studio-blind-mode-btn");
    expect(blindBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(blindBtn);
    expect(blindBtn).toHaveAttribute("aria-pressed", "true");

    // Triggering the scene via its left edge strip (or Shift+Click) plays it and shows honest Dark-Output Hint
    const firstScene = useTaktStore.getState().showState.scenes[0];
    await act(async () => {
      fireEvent.click(screen.getByTestId(`trigger-scene-${firstScene.id}`));
      await Promise.resolve();
    });
    expect(screen.getByTestId("studio-dark-output-hint")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId("dark-hint-set-white-btn"));
      await Promise.resolve();
    });
    // Fixture has hardware Master Dimmer still unset -> hint remains with [+ Set Dimmer 100%]
    await waitFor(() => {
      expect(screen.getByTestId("dark-hint-set-dimmer-btn")).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("dark-hint-set-dimmer-btn"));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByTestId("studio-dark-output-hint")).not.toBeInTheDocument();
    });

    // Explicitly set dimmer back to 0% to test updating existing static dimmer element
    const updatedScene = useTaktStore.getState().showState.scenes.find((s) => s.id === firstScene.id)!;
    const blkId = updatedScene.block_refs[0];
    const blk = useTaktStore.getState().showState.fx_library.find((b) => b.id === blkId)!;
    await useTaktStore.getState().upsertFxBlock({
      ...blk,
      elements: [
        ...blk.elements.filter((e) => !(e.kind === "static_trait" && (e.trait === "dimmer" || e.trait === "master_dimmer"))),
        { kind: "static_trait", trait: "master_dimmer", op: "htp", value_start: 0, value_end: 0, palette_ref: null, order: null },
      ],
    });
    await waitFor(() => {
      expect(screen.getByTestId("dark-hint-set-dimmer-btn")).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("dark-hint-set-dimmer-btn"));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByTestId("studio-dark-output-hint")).not.toBeInTheDocument();
    });
  });

  it("shows 2D Group badge & Groups in Select sidebar (#38.2), Patch Rename with Undo & Momentary/Latched Locate (#42.2-3)", async () => {
    const store = useTaktStore.getState();
    await store.patchFixtures(
      "standard/rlcv3.json",
      "8 Segments (RGB + Dimmer)",
      "Tube",
      2,
      1,
      1,
    );
    const fx0 = useTaktStore.getState().showState.patch[0];
    await store.upsertGroup({
      id: "grp_stage_left",
      name: "Stage Left",
      order: "linear",
      targets: [fx0.id],
    });
    useTaktStore.setState({ activeGroupFilterId: "grp_stage_left" });

    const { unmount } = render(<StudioWorkspace />);
    expect(screen.getByTestId("grid-active-group-badge")).toHaveTextContent(
      "GROUP: Stage Left (1 / 2)",
    );
    fireEvent.click(screen.getByTestId("studio-group-pill-grp_stage_left"), {
      shiftKey: true,
    });
    expect(useTaktStore.getState().selectedFixtureIds).toEqual([fx0.id]);

    // Test FixtureGrid2D Momentary Locate (pointerDown/Up/Leave/Cancel + Shift+Click latch & unlatch)
    const gridLocate = screen.getByTestId("grid-locate-fixture-btn");
    fireEvent.pointerDown(gridLocate);
    expect(useTaktStore.getState().identifiedFixtureId).toBe(fx0.id);
    fireEvent.pointerUp(gridLocate);
    expect(useTaktStore.getState().identifiedFixtureId).toBeNull();
    fireEvent.click(gridLocate);
    fireEvent.pointerDown(gridLocate);
    fireEvent.pointerLeave(gridLocate);
    expect(useTaktStore.getState().identifiedFixtureId).toBeNull();
    fireEvent.pointerDown(gridLocate);
    fireEvent.pointerCancel(gridLocate);
    expect(useTaktStore.getState().identifiedFixtureId).toBeNull();
    fireEvent.click(gridLocate, { shiftKey: true });
    expect(useTaktStore.getState().identifiedFixtureId).toBe(fx0.id);
    fireEvent.click(gridLocate, { shiftKey: true });
    expect(useTaktStore.getState().identifiedFixtureId).toBeNull();
    unmount();

    // Patch Rename (via canonical Right Fixture Inspector) + Undo + Momentary vs Latched Locate with TopBar LOCATE badge
    useTaktStore.setState({ activeTab: "patch" });
    render(<App />);

    const nameInput = screen.getByTestId("inspector-fixture-name-input");
    fireEvent.change(nameInput, { target: { value: "Temp Cancel" } });
    fireEvent.keyDown(nameInput, { key: "Escape" });
    expect((nameInput as HTMLInputElement).value).toBe(fx0.name);

    fireEvent.change(nameInput, { target: { value: "SL Uplight" } });
    fireEvent.keyDown(nameInput, { key: "Enter" });
    expect(useTaktStore.getState().showState.patch[0].name).toBe("SL Uplight");

    await act(async () => {
      await useTaktStore.getState().undoShow();
    });
    expect(useTaktStore.getState().showState.patch[0].name).toBe(fx0.name);

    // Momentary Locate: pointerDown -> active, pointerUp/Leave/Cancel -> released
    const locateBtn = screen.getByTestId(`locate-fixture-${fx0.id}`);
    fireEvent.pointerDown(locateBtn);
    expect(useTaktStore.getState().identifiedFixtureId).toBe(fx0.id);
    fireEvent.pointerUp(locateBtn);
    expect(useTaktStore.getState().identifiedFixtureId).toBeNull();
    fireEvent.pointerDown(locateBtn);
    fireEvent.pointerLeave(locateBtn);
    expect(useTaktStore.getState().identifiedFixtureId).toBeNull();
    fireEvent.pointerDown(locateBtn);
    fireEvent.pointerCancel(locateBtn);
    expect(useTaktStore.getState().identifiedFixtureId).toBeNull();

    // Shift+Click latches Locate and displays TopBar LOCATE badge
    fireEvent.click(locateBtn, { shiftKey: true });
    expect(useTaktStore.getState().identifiedFixtureId).toBe(fx0.id);
    const badge = screen.getByTestId("topbar-locate-badge");
    expect(badge).toHaveTextContent(/LOCATE:/i);
    fireEvent.click(badge);
    expect(useTaktStore.getState().identifiedFixtureId).toBeNull();
  });

  it("omits redundant + Timeline header button and supports TIMELINE FX picker & Sequence defaults, Random & Random Next-Scene", async () => {
    render(<StudioWorkspace />);
    expect(screen.queryByTestId("studio-quick-timeline-btn")).not.toBeInTheDocument();
    const beforeTlCount = useTaktStore.getState().showState.timelines.length;
    fireEvent.click(screen.getByTestId("fx-picker-tile-timeline"));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.timelines.length).toBeGreaterThan(
        beforeTlCount,
      );
    });

    // Create a fresh regular scene, select it, open SCENE SEQUENCE and test Random + One-Shot Random Next-Scene
    const regularScene = await useTaktStore
      .getState()
      .createQuickSceneInBank("Bank 1");
    useTaktStore.setState({
      activeTab: "studio",
      selectedSceneId: regularScene.id,
    });
    cleanup();
    render(<StudioWorkspace />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-scene_sequence"));
      await Promise.resolve();
    });
    const modeSel = screen.getByTestId("seq-playback-mode-select");
    await act(async () => {
      fireEvent.change(modeSel, { target: { value: "random" } });
      await Promise.resolve();
    });
    let seqEl = useTaktStore
      .getState()
      .showState.fx_library.flatMap((b) => b.elements)
      .find((e) => e.kind === "scene_sequence");
    expect(seqEl && seqEl.kind === "scene_sequence" && seqEl.playback_mode).toBe("random");

    await act(async () => {
      fireEvent.change(modeSel, { target: { value: "one_shot" } });
      await Promise.resolve();
    });
    const nextToggle = screen.getByTestId("seq-random-next-scene-toggle");
    await act(async () => {
      fireEvent.click(nextToggle);
      await Promise.resolve();
    });
    seqEl = useTaktStore
      .getState()
      .showState.fx_library.flatMap((b) => b.elements)
      .find((e) => e.kind === "scene_sequence");
    expect(seqEl && seqEl.kind === "scene_sequence" && seqEl.random_next_scene).toBe(true);

    // Exercise Sequence defaults bar (Seconds/Beats, Dur, Fade, Apply All)
    fireEvent.click(screen.getByTestId("seq-unit-seconds-btn"));
    fireEvent.click(screen.getByTestId("seq-unit-beats-btn"));
    fireEvent.change(screen.getByLabelText("Default Step Duration"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("Default Step Fade"), { target: { value: "0.5" } });
    // Add another scene so we can add a step and click Apply All
    await act(async () => {
      fireEvent.click(screen.getByTestId("quick-add-scene-Bank 1"));
      await Promise.resolve();
    });
    const extraSc = useTaktStore.getState().showState.scenes.find((s) => !s.timeline_ref && s.id !== regularScene.id);
    if (extraSc) {
      await act(async () => {
        fireEvent.click(screen.getByTestId(`scene-play-zone-${regularScene.id}`));
        await Promise.resolve();
      });
      const addStepBtn = screen.queryByTestId("seq-add-step-btn");
      if (addStepBtn) {
        await act(async () => {
          fireEvent.click(addStepBtn);
          await Promise.resolve();
        });
        const applyBtn = screen.queryByTestId("seq-apply-defaults-btn");
        if (applyBtn) {
          await act(async () => {
            fireEvent.click(applyBtn);
            await Promise.resolve();
          });
        }
      }
    }

    // Exercise Drag-Song-to-Studio audio drop handler
    const bankPanel = screen.getByTestId("daslight-scene-banks");
    const mockFile = new File([new Uint8Array(64)], "club_track.wav", { type: "audio/wav" });
    fireEvent.dragOver(bankPanel, {
      dataTransfer: { types: ["Files"], files: [mockFile] },
    });
    fireEvent.dragLeave(bankPanel);
    await act(async () => {
      fireEvent.drop(bankPanel, {
        dataTransfer: { types: ["Files"], files: [mockFile], getData: () => "" },
      });
      await Promise.resolve();
    });
  });
});
