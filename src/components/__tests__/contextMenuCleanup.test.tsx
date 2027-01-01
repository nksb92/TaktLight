import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import {
  seedTestFixturesInStore,
  TEST_TUBE_8SEG_ID,
} from "../../test/testFixtures";
import { useTaktStore } from "../../store/useTaktStore";
import { DmxMonitor } from "../DmxMonitor";
import { LiveControlView } from "../LiveControlView";
import { MovingHeadControlPanel } from "../MovingHeadControlPanel";
import { PalettesAndControls } from "../PalettesAndControls";
import { StudioWorkspace } from "../StudioWorkspace";
import {
  clampMenuCoords,
  ContextMenu,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  createTouchLongPressHandlers,
} from "../ui";

describe("Right-click context menu UI cleanup across workspaces", () => {
  beforeEach(() => {
    useTaktStore.getState().resetForTest();
    seedTestFixturesInStore();
  });

  it("ContextMenu primitive clamps viewport edges, dismisses on Escape / outside click, and supports touch long-press", () => {
    const clamped = clampMenuCoords(9999, 9999, 220, 260);
    expect(clamped.left).toBeGreaterThanOrEqual(8);
    expect(clamped.top).toBeGreaterThanOrEqual(8);

    const onClose = vi.fn();
    const onItem = vi.fn();
    render(
      <ContextMenu x={50} y={60} testId="unit-ctx-menu" onClose={onClose}>
        <ContextMenuLabel>Actions</ContextMenuLabel>
        <ContextMenuItem testId="unit-ctx-item" shortcut="Ctrl+D" onClick={onItem}>
          Duplicate
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem danger onClick={onItem}>
          Delete
        </ContextMenuItem>
      </ContextMenu>,
    );

    const menu = screen.getByTestId("unit-ctx-menu");
    fireEvent.contextMenu(menu);
    fireEvent.click(screen.getByTestId("unit-ctx-item"));
    expect(onItem).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(2);

    vi.useFakeTimers();
    const onLongPress = vi.fn();
    const lp = createTouchLongPressHandlers(onLongPress, 400);
    lp.onPointerDown({
      pointerType: "mouse",
      clientX: 10,
      clientY: 20,
    } as unknown as React.PointerEvent);
    vi.advanceTimersByTime(500);
    expect(onLongPress).not.toHaveBeenCalled();

    lp.onPointerDown({
      pointerType: "touch",
      clientX: 30,
      clientY: 40,
    } as unknown as React.PointerEvent);
    lp.onPointerMove({
      pointerType: "touch",
      clientX: 32,
      clientY: 42,
    } as unknown as React.PointerEvent);
    vi.advanceTimersByTime(420);
    expect(onLongPress).toHaveBeenCalledWith(30, 40);

    // Dragged touch cancels long-press
    lp.onPointerDown({
      pointerType: "touch",
      clientX: 10,
      clientY: 10,
    } as unknown as React.PointerEvent);
    lp.onPointerMove({
      pointerType: "touch",
      clientX: 50,
      clientY: 50,
    } as unknown as React.PointerEvent);
    vi.advanceTimersByTime(500);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    lp.onPointerCancel();
    vi.useRealTimers();
  });

  it("Live fader strip, view tab pills, and Color Mix right-click actions work without inline button clutter", async () => {
    const st = useTaktStore.getState();
    await st.upsertLiveFader({
      id: "fdr_1",
      name: "Front Blinder",
      source: {
        kind: "raw_dmx",
        channels: [{ universe: 1, channel: 1 }],
        merge_mode: "htp",
      },
      priority: 5,
      color: null,
    });
    await st.upsertLiveFader({
      id: "fdr_2",
      name: "Back Wash",
      source: {
        kind: "raw_dmx",
        channels: [{ universe: 1, channel: 2 }],
        merge_mode: "htp",
      },
      priority: 5,
      color: null,
    });
    await st.setLiveFader("fdr_1", 0.8);

    render(<LiveControlView />);

    // Fader tile right-click: Bind MIDI, Reset Level, Edit Fader
    fireEvent.contextMenu(screen.getByTestId("live-fader-strip-fdr_1"));
    fireEvent.click(screen.getByTestId("midi-bind-live-fader-fdr_1"));
    expect(useTaktStore.getState().midiLearnTarget).toEqual({
      type: "live_fader",
      fader_id: "fdr_1",
    });

    fireEvent.contextMenu(screen.getByTestId("live-fader-strip-fdr_1"));
    fireEvent.click(screen.getByTestId("reset-live-fader-fdr_1"));
    expect(useTaktStore.getState().liveFaderValues.fdr_1 ?? 0).toBe(0);

    fireEvent.contextMenu(screen.getByTestId("live-fader-strip-fdr_1"));
    fireEvent.click(screen.getByTestId("edit-live-fader-fdr_1"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });

    // Page tab pill right-click: Rename, Duplicate, Move Left, Delete
    fireEvent.click(screen.getByTestId("live-new-custom-tab-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.live_tabs).toHaveLength(2);
    });
    const customTab = useTaktStore.getState().showState.live_tabs![1];
    const tabBtn = screen.getByTestId(`live-view-tab-custom-${customTab.id}`);
    fireEvent.contextMenu(tabBtn);
    fireEvent.click(screen.getByTestId("live-tab-ctx-rename"));
    const nameInput = screen.getByLabelText("Live Page Name");
    fireEvent.change(nameInput, { target: { value: "Headline Set" } });
    fireEvent.click(screen.getByTestId("live-rename-tab-save-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.live_tabs![1].name).toBe(
        "Headline Set",
      );
    });

    fireEvent.contextMenu(
      screen.getByTestId(`live-view-tab-custom-${customTab.id}`),
    );
    fireEvent.click(screen.getByTestId("live-tab-ctx-duplicate"));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.live_tabs).toHaveLength(3);
    });

    const dupTab = useTaktStore.getState().showState.live_tabs![2];
    fireEvent.contextMenu(
      screen.getByTestId(`live-view-tab-custom-${dupTab.id}`),
    );
    fireEvent.click(screen.getByTestId("live-tab-ctx-delete"));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.live_tabs).toHaveLength(2);
    });

    // Color Mix swatch right-click: Bind Key Shortcut + Edit Colors
    fireEvent.click(screen.getByTestId("live-view-tab-color_mix"));
    fireEvent.contextMenu(screen.getByTestId("colormix-main-FF0000"));
    fireEvent.click(screen.getByTestId("color-mix-bind-key-btn"));
    expect(useTaktStore.getState().mappingOverlayMode).toBe("key");
    fireEvent.keyDown(window, { key: "Escape" });

    fireEvent.contextMenu(screen.getByTestId("color-mix-list-select"));
    fireEvent.click(screen.getByTestId("color-mix-edit-list-btn"));
    expect(screen.getByTestId("live-color-list-modal")).toBeInTheDocument();
  });

  it("DMX Monitor auto-hides Park Inspector until selected and parks/unparks/jumps via cell right-click", async () => {
    await useTaktStore
      .getState()
      .patchFixtures("standard/generic_rgb_3ch.json", "3ch RGB", "Front Par", 1, 1, 1);

    render(<DmxMonitor />);
    // Hidden by default so 512-ch grid spans full width
    expect(screen.queryByTestId("park-inspector")).not.toBeInTheDocument();

    // Right-click patched cell 1 -> Park at Full (255), Unpark, Inspect in Patch
    fireEvent.contextMenu(screen.getByTestId("dmx-cell-1"));
    fireEvent.click(screen.getByTestId("dmx-ctx-park-255"));
    expect(useTaktStore.getState().parkedChannels["1:1"]).toBe(255);
    expect(screen.queryByTestId("park-inspector")).not.toBeInTheDocument();

    fireEvent.contextMenu(screen.getByTestId("dmx-cell-1"));
    fireEvent.click(screen.getByTestId("dmx-ctx-park-0"));
    expect(useTaktStore.getState().parkedChannels["1:1"]).toBe(0);

    fireEvent.contextMenu(screen.getByTestId("dmx-cell-1"));
    fireEvent.click(screen.getByTestId("dmx-ctx-park-current"));

    fireEvent.contextMenu(screen.getByTestId("dmx-cell-1"));
    fireEvent.click(screen.getByTestId("dmx-ctx-unpark"));
    expect(useTaktStore.getState().parkedChannels["1:1"]).toBeUndefined();

    fireEvent.contextMenu(screen.getByTestId("dmx-cell-1"));
    fireEvent.click(screen.getByTestId("dmx-ctx-inspect-fixture"));
    expect(useTaktStore.getState().activeTab).toBe("patch");
  });

  it("Palettes (Color, Position, Beam) and Studio Groups support right-click update, order rules, and delete", async () => {
    await useTaktStore
      .getState()
      .patchFixtures("standard/generic_rgb_3ch.json", "3ch RGB", "Par", 2, 1, 1);
    await useTaktStore.getState().upsertGroup({
      id: "grp_pars",
      name: "Stage Pars",
      order: "linear",
      targets: ["fx_001"],
    });
    useTaktStore.setState({ selectedFixtureIds: ["fx_001", "fx_002"] });

    const { unmount } = render(<StudioWorkspace />);
    const grpPill = screen.getByTestId("studio-group-pill-grp_pars");
    fireEvent.contextMenu(grpPill);
    fireEvent.click(screen.getByTestId("group-menu-update-targets"));
    await waitFor(() => {
      expect(
        useTaktStore.getState().showState.groups.find((g) => g.id === "grp_pars")
          ?.targets,
      ).toEqual(["fx_001", "fx_002"]);
    });

    fireEvent.contextMenu(screen.getByTestId("studio-group-pill-grp_pars"));
    fireEvent.click(screen.getByTestId("group-menu-order-mirror"));
    await waitFor(() => {
      expect(
        useTaktStore.getState().showState.groups.find((g) => g.id === "grp_pars")
          ?.order,
      ).toBe("mirror");
    });
    unmount();

    // Color palette right-click edit & delete in PalettesAndControls
    await useTaktStore.getState().upsertColorPalette({
      id: "cp_custom_sunset",
      name: "Sunset",
      hex_start: "#FF5500",
      hex_end: "#8833AA",
    });
    const { unmount: unmountPal } = render(<PalettesAndControls />);
    fireEvent.click(screen.getByRole("button", { name: /^COLOR$/i }));
    fireEvent.contextMenu(screen.getByTestId("link-palette-cp_custom_sunset"));
    fireEvent.click(
      screen.getByRole("button", { name: /Delete color palette Sunset/i }),
    );
    await waitFor(() => {
      expect(
        useTaktStore
          .getState()
          .showState.color_palettes.some((p) => p.id === "cp_custom_sunset"),
      ).toBe(false);
    });
    unmountPal();

    // MovingHeadControlPanel Position & Beam palette right-click update from current
    await useTaktStore.getState().upsertPositionPalette({
      id: "pp_center",
      name: "Center",
      pan: 0.5,
      tilt: 0.5,
    });
    await useTaktStore.getState().upsertBeamPalette({
      id: "bp_open",
      name: "Open Beam",
      gobo_slot: 0,
      gobo_rotation: null,
      zoom: 0.5,
      focus: 0.5,
      iris: 1,
      prism: null,
      prism_rotation: null,
      frost: null,
    });
    await useTaktStore.getState().setLivePositionOverride("all", 0.25, 0.75);
    await useTaktStore.getState().setLiveBeamOverride("all", { gobo_slot: 2 });

    render(<MovingHeadControlPanel mode="live" />);
    fireEvent.contextMenu(screen.getByTestId("pos-palette-pp_center"));
    fireEvent.click(screen.getByTestId("update-pos-palette-pp_center"));
    await waitFor(() => {
      expect(
        useTaktStore.getState().showState.position_palettes?.[0]?.pan,
      ).toBeCloseTo(0.25);
    });

    fireEvent.contextMenu(screen.getByTestId("beam-palette-bp_open"));
    fireEvent.click(screen.getByTestId("update-beam-palette-bp_open"));
    await waitFor(() => {
      expect(
        useTaktStore.getState().showState.beam_palettes?.[0]?.gobo_slot,
      ).toBe(2);
    });
  });

  it("Patch row right-click Locate / Inspect Profile / Rig Check and Fixtures catalog row right-click Patch / Favorite work end-to-end", async () => {
    await useTaktStore
      .getState()
      .patchFixtures(TEST_TUBE_8SEG_ID, "34ch Pixel Mode", "Tube", 1, 1, 1);

    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Patch$/i }));
    const fxId = useTaktStore.getState().showState.patch[0].id;

    fireEvent.contextMenu(screen.getByTestId(`patch-block-${fxId}`));
    fireEvent.click(screen.getByTestId("patch-ctx-locate"));
    expect(useTaktStore.getState().identifiedFixtureId).toBe(fxId);

    fireEvent.contextMenu(screen.getByTestId(`patch-block-${fxId}`));
    fireEvent.click(screen.getByTestId("patch-ctx-rig-check"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });

    fireEvent.contextMenu(screen.getByTestId(`patch-block-${fxId}`));
    fireEvent.click(screen.getByTestId("patch-ctx-inspect-profile"));
    expect(useTaktStore.getState().activeTab).toBe("fixtures");

    // In Fixtures, right-click Profile Inspector -> Add to Favorites + Patch in Show
    const inspectorCol = await screen.findByTestId("fixture-details-column");
    await waitFor(() => {
      expect(inspectorCol).toHaveTextContent(/Test 8-Segment RGBW Tube/i);
    });
    fireEvent.contextMenu(inspectorCol);
    fireEvent.click(screen.getByTestId("fixture-ctx-favorite"));
    expect(useTaktStore.getState().favoriteFixtureIds).toContain(
      TEST_TUBE_8SEG_ID,
    );

    fireEvent.contextMenu(inspectorCol);
    fireEvent.click(screen.getByTestId("fixture-ctx-patch"));
    expect(useTaktStore.getState().activeTab).toBe("patch");
  });
});
