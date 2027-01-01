import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  applyMoveOrSwap,
  autoAppendSceneToLiveTabsSim,
  buildDefaultLivePage,
  canResizeTile,
  clampZoom,
  computeGridDimensions,
  createFaderTile,
  createLabelTile,
  createSceneTile,
  findNextFreeSlot,
  normalizeLiveTabToGrid,
  resolveDropPlacement,
} from "../../lib/liveGridLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { LiveControlView } from "../LiveControlView";
import { LIVE_PALETTE_DRAG_MIME } from "../live/LiveGridEditPalette";

describe("2D Live Grid Pages — logic, drag/swap, resize, labels, per-page faders & auto-append", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useTaktStore.setState((prev) => ({
      activeTab: "live",
      fohShowLock: false,
      activeScenes: [],
      liveFaderValues: {},
      mappingOverlayMode: "off",
      selectedMappingTarget: null,
      midiLearnTarget: null,
      showState: {
        ...prev.showState,
        live_tabs: [],
        live_faders: [],
        bank_colors: { Colors: "#2255AA", FX: "#FF5500" },
        scenes: [
          {
            id: "sc_red",
            name: "Wash Red",
            bank: "Colors",
            target_group: "all",
            priority: 5,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: null,
            flash_mode: false,
          },
          {
            id: "sc_blue",
            name: "Wash Blue",
            bank: "Colors",
            target_group: "all",
            priority: 5,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: null,
            flash_mode: false,
          },
          {
            id: "sc_strobe",
            name: "Strobe Hit",
            bank: "FX",
            target_group: "all",
            priority: 9,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: null,
            flash_mode: true,
          },
        ],
      },
    }));
  });

  it("pure grid logic handles placement, 1-for-1 swap, overlap rejection, resize, legacy migration, and auto-append", () => {
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(clampZoom(0.1)).toBe(0.6);
    expect(clampZoom(5)).toBe(1.6);

    const t1 = createSceneTile("sc_red", 0, 0, { id: "t1" });
    const t2 = createSceneTile("sc_blue", 3, 0, { id: "t2" });
    const lbl = createLabelTile("Header", 0, 2, { id: "l1", col_span: 6, row_span: 1 });
    const items = [t1, t2, lbl];

    // Valid empty place
    const placeRes = resolveDropPlacement(items, "t1", 6, 0, 3, 2);
    expect(placeRes.valid).toBe(true);
    expect(placeRes.mode).toBe("place");

    // 1-for-1 swap with matching size tile t2
    const swapRes = resolveDropPlacement(items, "t1", 3, 0, 3, 2);
    expect(swapRes.valid).toBe(true);
    expect(swapRes.mode).toBe("swap");
    expect(swapRes.swapWithId).toBe("t2");

    const swapped = applyMoveOrSwap(items, "t1", 3, 0);
    expect(swapped?.find((x) => x.id === "t1")?.col).toBe(3);
    expect(swapped?.find((x) => x.id === "t2")?.col).toBe(0);

    // Invalid overlap against non-matching size label
    const badRes = resolveDropPlacement(items, "t1", 0, 1, 3, 2);
    expect(badRes.valid).toBe(false);
    expect(badRes.mode).toBe("invalid");
    expect(applyMoveOrSwap(items, "t1", 0, 1)).toBeNull();

    // Resize checks
    expect(canResizeTile(items, "t1", 4, 2)).toBe(false); // collides with t2 at col 3
    expect(canResizeTile(items, "t2", 4, 2)).toBe(true);
    expect(canResizeTile(items, "t1", 0, 2)).toBe(false);

    // Next free slot & dynamic grid expansion
    const free = findNextFreeSlot(items, 3, 2);
    expect(free).toEqual({ col: 6, row: 0 });
    const dims = computeGridDimensions([createSceneTile("sc_red", 25, 16)]);
    expect(dims.cols).toBeGreaterThanOrEqual(29);
    expect(dims.rows).toBeGreaterThanOrEqual(20);

    // Legacy LiveTab sections migrate into Label tiles + positioned items
    const migrated = normalizeLiveTabToGrid({
      id: "legacy",
      name: "Legacy",
      color: null,
      auto_append_scenes: false,
      sections: [{ id: "sec_1", name: "Drops", color: "#FF5500" }],
      items: [
        {
          id: "it_unsec",
          kind: "scene",
          scene_id: "sc_red",
          label: null,
          color: null,
          trigger_mode: "inherit",
          hotkey: null,
          section_id: null,
        },
        {
          id: "it_sec",
          kind: "scene",
          scene_id: "sc_strobe",
          label: null,
          color: null,
          trigger_mode: "flash",
          hotkey: "S",
          section_id: "sec_1",
        },
      ],
    });
    expect(migrated.sections).toHaveLength(0);
    expect(migrated.items.some((i) => i.kind === "label" && i.label === "Drops")).toBe(true);
    expect(migrated.items.every((i) => i.col != null && i.row != null)).toBe(true);

    // Auto-seed Page 1 with Bank labels, scenes, and legacy faders
    const seeded = buildDefaultLivePage({
      scenes: useTaktStore.getState().showState.scenes,
      bank_colors: { Colors: "#2255AA", FX: "#FF5500" },
      live_faders: [
        {
          id: "fdr_legacy",
          name: "Haze",
          source: { kind: "raw_dmx", channels: [{ universe: 1, channel: 5 }], merge_mode: "htp" },
          priority: 5,
          color: null,
        },
      ],
      key_bindings: { sc_red: "R" },
    });
    expect(seeded.auto_append_scenes).toBe(true);
    expect(seeded.items.some((i) => i.kind === "label" && i.label === "Colors")).toBe(true);
    expect(seeded.items.some((i) => i.kind === "label" && i.label === "FX")).toBe(true);
    expect(seeded.items.find((i) => i.scene_id === "sc_red")?.hotkey).toBe("R");
    expect(seeded.items.some((i) => i.kind === "fader" && i.fader_id === "fdr_legacy")).toBe(true);

    // Auto-append only affects pages with auto_append_scenes=true
    const page2 = {
      id: "page_2",
      name: "Page 2",
      color: null,
      auto_append_scenes: false,
      sections: [],
      items: [],
    };
    const afterAppend = autoAppendSceneToLiveTabsSim([seeded, page2], "sc_new");
    expect(afterAppend[0].items.some((i) => i.scene_id === "sc_new")).toBe(true);
    expect(afterAppend[1].items.some((i) => i.scene_id === "sc_new")).toBe(false);
  });

  it("supports Edit Mode drag-to-move, resize, Label inline editing & styling, horizontal faders, palette drag-drop, auto-append on new Studio scenes, and FOH Lock", async () => {
    await useTaktStore.getState().upsertLiveFader({
      id: "fdr_hz",
      name: "House",
      source: {
        kind: "raw_dmx",
        channels: [{ universe: 1, channel: 12 }],
        merge_mode: "htp",
      },
      priority: 5,
      color: null,
    });
    await useTaktStore.getState().upsertLiveTab({
      id: "page_1",
      name: "Page 1",
      color: null,
      auto_append_scenes: true,
      sections: [],
      items: [
        createLabelTile("Main Wash", 0, 0, { id: "lbl_1", col_span: 6, row_span: 1 }),
        createSceneTile("sc_red", 0, 1, { id: "tile_red" }),
        createSceneTile("sc_blue", 3, 1, { id: "tile_blue" }),
        createFaderTile("fdr_hz", 7, 0, { id: "tile_fdr", col_span: 4, row_span: 1 }),
      ],
    });

    render(<LiveControlView />);

    // Horizontal fader renders when col_span > row_span
    const faderTrack = screen.getByTestId("live-fader-track-fdr_hz");
    expect(faderTrack).toHaveAttribute("aria-orientation", "horizontal");
    fireEvent.doubleClick(faderTrack);

    // Enter Edit mode via prominent Edit button
    fireEvent.click(screen.getByTestId("live-grid-edit-toggle-btn"));
    expect(screen.getByTestId("live-grid-edit-palette")).toBeInTheDocument();

    // Double-click Label tile to edit inline
    const lblTile = screen.getByTestId("live-grid-tile-lbl_1");
    fireEvent.doubleClick(lblTile);
    const inlineInput = screen.getByTestId("live-label-inline-input-lbl_1");
    fireEvent.change(inlineInput, { target: { value: "Front Stage" } });
    fireEvent.keyDown(inlineInput, { key: "Enter" });
    await waitFor(() => {
      expect(
        useTaktStore
          .getState()
          .showState.live_tabs?.[0].items.find((i) => i.id === "lbl_1")?.label,
      ).toBe("Front Stage");
    });

    // Update Label font size & align in Tile Inspector
    fireEvent.click(screen.getByTestId("live-inspector-font-lg"));
    fireEvent.click(screen.getByTestId("live-inspector-align-center"));
    await waitFor(() => {
      const updated = useTaktStore
        .getState()
        .showState.live_tabs?.[0].items.find((i) => i.id === "lbl_1");
      expect(updated?.font_size).toBe("lg");
      expect(updated?.align).toBe("center");
    });

    // Drag tile_red onto tile_blue (3 cells right -> 132px at 100% zoom) to trigger 1-for-1 swap
    const redPad = screen.getByTestId("live-scene-pad-sc_red");
    fireEvent(
      redPad,
      new MouseEvent("pointerdown", {
        button: 0,
        clientX: 20,
        clientY: 60,
        bubbles: true,
      }),
    );
    fireEvent(
      window,
      new MouseEvent("pointermove", {
        clientX: 152,
        clientY: 60,
        bubbles: true,
      }),
    );
    expect(screen.getByTestId("live-grid-drop-preview")).toBeInTheDocument();
    fireEvent(window, new MouseEvent("pointerup", { bubbles: true }));
    await waitFor(() => {
      const items = useTaktStore.getState().showState.live_tabs?.[0].items ?? [];
      expect(items.find((i) => i.id === "tile_red")?.col).toBe(3);
      expect(items.find((i) => i.id === "tile_blue")?.col).toBe(0);
    });

    // Resize tile_red from 3x2 to 4x2 via corner resize handle
    const resizeHandle = screen.getByTestId("live-tile-resize-tile_red");
    fireEvent(
      resizeHandle,
      new MouseEvent("pointerdown", {
        button: 0,
        clientX: 100,
        clientY: 100,
        bubbles: true,
      }),
    );
    fireEvent(
      window,
      new MouseEvent("pointermove", {
        clientX: 144,
        clientY: 100,
        bubbles: true,
      }),
    );
    expect(screen.getByTestId("live-grid-resize-preview")).toBeInTheDocument();
    fireEvent(window, new MouseEvent("pointerup", { bubbles: true }));
    await waitFor(() => {
      const items = useTaktStore.getState().showState.live_tabs?.[0].items ?? [];
      expect(items.find((i) => i.id === "tile_red")?.col_span).toBe(4);
    });

    // Search existing scenes & click "Place Unplaced" to add sc_strobe
    fireEvent.change(screen.getByTestId("live-palette-scene-search"), {
      target: { value: "Strobe" },
    });
    expect(screen.getByTestId("live-palette-scene-sc_strobe")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("live-palette-scene-search"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByTestId("live-palette-place-unplaced-btn"));
    await waitFor(() => {
      expect(
        useTaktStore
          .getState()
          .showState.live_tabs?.[0].items.some((i) => i.scene_id === "sc_strobe"),
      ).toBe(true);
    });

    // Drag a label from Edit Palette onto the canvas
    const canvas = screen.getByTestId("live-grid-canvas");
    fireEvent.drop(canvas, {
      clientX: 400,
      clientY: 200,
      dataTransfer: {
        types: [LIVE_PALETTE_DRAG_MIME],
        getData: () => JSON.stringify({ kind: "label" }),
      },
    });
    await waitFor(() => {
      const labels = (
        useTaktStore.getState().showState.live_tabs?.[0].items ?? []
      ).filter((i) => i.kind === "label");
      expect(labels.length).toBeGreaterThanOrEqual(2);
    });

    // Creating a new scene in Studio auto-appends onto Page 1 (auto_append_scenes=true)
    await act(async () => {
      await useTaktStore.getState().upsertScene({
        id: "sc_studio_new",
        name: "Blinder Burst",
        bank: "FX",
        target_group: "all",
        priority: 8,
        fade_in_sec: 0,
        fade_out_sec: 0,
        duration_value: 4,
        duration_unit: "beats",
        block_refs: [],
        timeline_ref: null,
        flash_mode: false,
      });
    });
    expect(
      useTaktStore
        .getState()
        .showState.live_tabs?.[0].items.some((i) => i.scene_id === "sc_studio_new"),
    ).toBe(true);

    // Delete key removes selected tile from Page without deleting the underlying Studio scene
    fireEvent.click(screen.getByTestId("live-scene-pad-sc_studio_new"));
    fireEvent.keyDown(window, { key: "Delete" });
    await waitFor(() => {
      expect(
        useTaktStore
          .getState()
          .showState.live_tabs?.[0].items.some((i) => i.scene_id === "sc_studio_new"),
      ).toBe(false);
    });
    expect(
      useTaktStore
        .getState()
        .showState.scenes.some((s) => s.id === "sc_studio_new"),
    ).toBe(true);

    // FOH Show Lock forces Edit mode OFF and disables Edit toggle
    act(() => {
      useTaktStore.setState({ fohShowLock: true });
    });
    await waitFor(() => {
      expect(screen.queryByTestId("live-grid-edit-palette")).toBeNull();
    });
    expect(screen.getByTestId("live-grid-edit-toggle-btn")).toBeDisabled();
  });
});
