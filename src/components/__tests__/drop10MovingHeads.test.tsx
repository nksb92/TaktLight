import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { MovingHeadControlPanel } from "../MovingHeadControlPanel";
import { PalettesAndControls } from "../PalettesAndControls";
import { ArtNetRdmPanel, StageBoundsInspector } from "../RdmAndStageBoundsPanel";
import { LiveControlView } from "../LiveControlView";
import { FixtureBuilder } from "../FixtureBuilder";
import { useTaktStore } from "../../store/useTaktStore";
import { seedTestFixturesInStore, TEST_TUBE_8SEG_ID } from "../../test/testFixtures";

describe("Drop 10 — Moving Heads UI, Stage Bounds, RDM & Fixture Builder", () => {
  beforeEach(() => {
    if (typeof window.PointerEvent === "undefined") {
      (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent =
        MouseEvent;
    }
    const store = useTaktStore.getState();
    store.resetForTest();
    seedTestFixturesInStore();
  });

  it("drives the 2D XY Pad via pointer & keyboard, saves/recalls/deletes Position & Beam Palettes, and omits duplicate Motion FX Oscillator", async () => {
    render(<MovingHeadControlPanel />);

    // Duplicate Motion FX Oscillator must not be rendered; Preset Authoring starts collapsed
    expect(screen.queryByTestId("mh-shape-circle")).toBeNull();
    expect(screen.queryByTestId("mh-create-motion-scene-btn")).toBeNull();
    expect(screen.queryByTestId("mh-motion-preview-path")).toBeNull();
    expect(screen.getByTestId("mh-setup-toggle-btn")).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    const pad = screen.getByTestId("moving-head-xy-pad");
    Object.defineProperty(pad, "getBoundingClientRect", {
      value: () => ({
        left: 0,
        top: 0,
        width: 200,
        height: 200,
        right: 200,
        bottom: 200,
        x: 0,
        y: 0,
        toJSON: () => {},
      }),
    });

    await act(async () => {
      fireEvent.pointerDown(pad, { clientX: 150, clientY: 50, pointerId: 1 });
      fireEvent.pointerMove(pad, { clientX: 160, clientY: 40, pointerId: 1 });
      fireEvent.pointerUp(pad, { pointerId: 1 });
      await Promise.resolve();
    });

    expect(useTaktStore.getState().livePositionOverrides.all.pan).toBeCloseTo(0.8);
    expect(useTaktStore.getState().livePositionOverrides.all.tilt).toBeCloseTo(0.8);

    // Keyboard nudges (each in its own act so React updates activePos closure)
    await act(async () => {
      fireEvent.keyDown(pad, { key: "ArrowLeft", shiftKey: true });
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.keyDown(pad, { key: "ArrowRight" });
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.keyDown(pad, { key: "ArrowDown", shiftKey: true });
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.keyDown(pad, { key: "ArrowUp" });
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.keyDown(pad, { key: "Enter" }); // ignored
      await Promise.resolve();
    });
    expect(useTaktStore.getState().livePositionOverrides.all.pan).toBeCloseTo(0.76);
    expect(useTaktStore.getState().livePositionOverrides.all.tilt).toBeCloseTo(0.76);

    // Expand Preset Authoring drawer (collapsed by default) to save/manage Position & Beam Palettes
    fireEvent.click(screen.getByTestId("mh-setup-toggle-btn"));
    expect(screen.getByTestId("mh-setup-toggle-btn")).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    // Save Position Palette, Center, Recall, Delete
    fireEvent.change(screen.getByLabelText("Position Palette Name"), {
      target: { value: "Crowd Hit" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-save-pos-palette-btn"));
      await Promise.resolve();
    });
    expect(
      useTaktStore.getState().showState.position_palettes?.some((p) => p.name === "Crowd Hit"),
    ).toBe(true);

    // Save duplicate name to test slug collision suffix
    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-save-pos-palette-btn"));
      await Promise.resolve();
    });
    expect(
      useTaktStore.getState().showState.position_palettes?.length,
    ).toBe(2);

    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-center-btn"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().livePositionOverrides.all.pan).toBeCloseTo(0.5);

    const firstPosId = useTaktStore.getState().showState.position_palettes![0].id;
    await act(async () => {
      fireEvent.click(screen.getByTestId(`pos-palette-${firstPosId}`));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().livePositionOverrides.all.pan).toBeCloseTo(0.76);

    fireEvent.contextMenu(screen.getByTestId(`pos-palette-${firstPosId}`));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Delete position palette/i }));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.position_palettes?.length).toBe(1);

    // Release live position override
    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-release-pos-btn"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().livePositionOverrides.all).toBeUndefined();

    // Beam controls: Gobo slot, Zoom/Focus/Iris/Frost/Prism/Rot sliders, save/recall/delete/release
    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-gobo-slot-3"));
      fireEvent.change(screen.getByLabelText("Zoom"), { target: { value: "0.2" } });
      fireEvent.change(screen.getByLabelText("Focus"), { target: { value: "0.7" } });
      fireEvent.change(screen.getByLabelText("Iris"), { target: { value: "0.6" } });
      fireEvent.change(screen.getByLabelText("Frost"), { target: { value: "0.3" } });
      fireEvent.change(screen.getByLabelText("Prism"), { target: { value: "1" } });
      fireEvent.change(screen.getByLabelText("Prism Rot"), { target: { value: "0.5" } });
      fireEvent.change(screen.getByLabelText("Gobo Rot"), { target: { value: "-0.5" } });
      await Promise.resolve();
    });
    expect(useTaktStore.getState().liveBeamOverrides.all.gobo_slot).toBe(3);
    expect(useTaktStore.getState().liveBeamOverrides.all.zoom).toBeCloseTo(0.2);

    fireEvent.change(screen.getByLabelText("Beam Palette Name"), {
      target: { value: "Prism Star" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-save-beam-palette-btn"));
      await Promise.resolve();
    });
    const beamPal = useTaktStore.getState().showState.beam_palettes![0];
    expect(beamPal.name).toBe("Prism Star");

    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-release-beam-btn"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().liveBeamOverrides.all).toBeUndefined();

    await act(async () => {
      fireEvent.click(screen.getByTestId(`beam-palette-${beamPal.id}`));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().liveBeamOverrides.all.gobo_slot).toBe(3);

    fireEvent.contextMenu(screen.getByTestId(`beam-palette-${beamPal.id}`));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Delete beam palette/i }));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.beam_palettes?.length).toBe(0);

    // Target selector
    fireEvent.change(screen.getByLabelText("Moving Head Target"), {
      target: { value: "all" },
    });
  });

  it("syncs XY pad preview curve and Center Pan/Tilt with the selected scene's Motion 2D layer", async () => {
    await act(async () => {
      await useTaktStore.getState().upsertPositionPalette({
        id: "pos_stage_left",
        name: "Stage Left",
        pan: 0.25,
        tilt: 0.65,
      });
      await useTaktStore.getState().upsertFxBlock({
        id: "fx_m2d_sync",
        name: "Figure-8 Sweep",
        target_group: "all",
        duration_beats: 8,
        duration_sec: null,
        loop_block: true,
        elements: [
          {
            kind: "motion_2d",
            op: "ltp",
            shape: "figure8",
            center_pan: 0.4,
            center_tilt: 0.6,
            pan_amplitude: 0.25,
            tilt_amplitude: 0.2,
            rate_beats: 8,
            speed_hz: null,
            rate_cycles: null,
            phase_deg: 0,
            phase_spread_deg: 90,
            lissajous_ratio_x: 2,
            lissajous_ratio_y: 3,
            lissajous_phase_deg: 90,
            palette_ref: null,
            order: "linear",
          },
        ],
      });
      await useTaktStore.getState().upsertScene({
        id: "sc_m2d_sync",
        name: "Scene 51",
        bank: "Songs",
        target_group: "all",
        priority: 15,
        fade_in_sec: 0.4,
        fade_out_sec: 0.4,
        duration_value: 8,
        duration_unit: "beats",
        block_refs: ["fx_m2d_sync"],
        timeline_ref: null,
      });
      useTaktStore.setState({ selectedSceneId: "sc_m2d_sync" });
      await useTaktStore.getState().setLivePositionOverride("all", 0.9, 0.9);
    });

    render(<MovingHeadControlPanel />);

    // Curve preview is visible even while Preset Authoring drawer is collapsed
    expect(screen.getByTestId("mh-motion-center-badge")).toHaveTextContent(
      "MOTION 2D CENTER",
    );
    expect(screen.getByTestId("mh-jump-motion-2d-btn")).toHaveTextContent(
      "Edit Motion 2D FX",
    );
    const initialPath = screen
      .getByTestId("mh-motion-preview-path")
      .getAttribute("d");
    expect(initialPath).toBeTruthy();

    const pad = screen.getByTestId("moving-head-xy-pad");
    Object.defineProperty(pad, "getBoundingClientRect", {
      value: () => ({
        left: 0,
        top: 0,
        width: 200,
        height: 200,
        right: 200,
        bottom: 200,
        x: 0,
        y: 0,
        toJSON: () => {},
      }),
    });

    // Drag XY pad -> updates Motion 2D center_pan/center_tilt & clears stale live override
    await act(async () => {
      fireEvent.pointerDown(pad, { clientX: 120, clientY: 80, pointerId: 1 });
      fireEvent.pointerMove(pad, { clientX: 140, clientY: 60, pointerId: 1 });
      fireEvent.pointerUp(pad, { pointerId: 1 });
      await Promise.resolve();
    });

    const getMotionEl = () => {
      const blk = useTaktStore
        .getState()
        .showState.fx_library.find((b) => b.id === "fx_m2d_sync");
      return blk?.elements[0];
    };
    let el = getMotionEl();
    expect(el?.kind).toBe("motion_2d");
    if (el?.kind === "motion_2d") {
      expect(el.center_pan).toBeCloseTo(0.7);
      expect(el.center_tilt).toBeCloseTo(0.7);
    }
    expect(useTaktStore.getState().livePositionOverrides.all).toBeUndefined();

    // Position Palette click updates Motion 2D center
    await act(async () => {
      fireEvent.click(screen.getByTestId("pos-palette-pos_stage_left"));
      await Promise.resolve();
    });
    el = getMotionEl();
    if (el?.kind === "motion_2d") {
      expect(el.center_pan).toBeCloseTo(0.25);
      expect(el.center_tilt).toBeCloseTo(0.65);
    }

    // Center button resets Motion 2D center to 0.5 / 0.5
    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-center-btn"));
      await Promise.resolve();
    });
    el = getMotionEl();
    if (el?.kind === "motion_2d") {
      expect(el.center_pan).toBeCloseTo(0.5);
      expect(el.center_tilt).toBeCloseTo(0.5);
    }

    // Updating the Motion 2D shape in the store updates the XY pad preview path
    await act(async () => {
      const blk = useTaktStore
        .getState()
        .showState.fx_library.find((b) => b.id === "fx_m2d_sync")!;
      await useTaktStore.getState().upsertFxBlock({
        ...blk,
        elements: blk.elements.map((item) =>
          item.kind === "motion_2d" ? { ...item, shape: "lissajous" } : item,
        ),
      });
    });
    const updatedPath = screen
      .getByTestId("mh-motion-preview-path")
      .getAttribute("d");
    expect(updatedPath).not.toEqual(initialPath);
  });

  it("edits StageBounds and drives Art-Net RDM Discovery, Set Address, Personality & Identify", async () => {
    await act(async () => {
      await useTaktStore
        .getState()
        .patchFixtures(TEST_TUBE_8SEG_ID, "34ch Pixel Mode", "Stage Spot 1", 1, 1, 1);
    });

    function LiveBoundsWrapper() {
      const fx = useTaktStore((s) => s.showState.patch[0]);
      return (
        <div>
          <StageBoundsInspector fixture={fx} />
          <ArtNetRdmPanel />
        </div>
      );
    }

    render(<LiveBoundsWrapper />);

    // Stage Bounds checkboxes & min/max inputs
    for (const label of ["Pan Invert", "Tilt Invert", "Pan Tilt Swap"]) {
      await act(async () => {
        fireEvent.click(screen.getByLabelText(label));
        await Promise.resolve();
      });
    }
    for (const [label, val] of [
      ["Pan Min", "15"],
      ["Pan Max", "85"],
      ["Tilt Min", "20"],
      ["Tilt Max", "80"],
    ]) {
      await act(async () => {
        fireEvent.change(screen.getByLabelText(label), { target: { value: val } });
        await Promise.resolve();
      });
    }

    const updatedFx = useTaktStore.getState().showState.patch[0];
    expect(updatedFx.stage_bounds?.pan_invert).toBe(true);
    expect(updatedFx.stage_bounds?.pan_tilt_swap).toBe(true);
    expect(updatedFx.stage_bounds?.tilt_max).toBeCloseTo(0.8);

    await act(async () => {
      fireEvent.click(screen.getByTestId("stage-bounds-reset-btn"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.patch[0].stage_bounds?.pan_invert).toBe(false);

    // Art-Net RDM Discovery + Set Address + Personality + Identify
    await act(async () => {
      fireEvent.click(screen.getByTestId("rdm-discover-btn"));
      await Promise.resolve();
    });
    const devices = useTaktStore.getState().discoveredRdmDevices;
    expect(devices.length).toBeGreaterThan(0);
    const uid = devices[0].uid;

    fireEvent.change(screen.getByLabelText(`DMX Address for ${uid}`), {
      target: { value: "120" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId(`rdm-set-addr-${uid}`));
      await Promise.resolve();
    });
    expect(
      useTaktStore.getState().discoveredRdmDevices.find((d) => d.uid === uid)
        ?.dmx_start_address,
    ).toBe(120);

    await act(async () => {
      fireEvent.change(screen.getByLabelText(`Personality for ${uid}`), {
        target: { value: "2" },
      });
      await Promise.resolve();
    });
    expect(
      useTaktStore.getState().discoveredRdmDevices.find((d) => d.uid === uid)
        ?.current_personality,
    ).toBe(2);

    await act(async () => {
      fireEvent.click(screen.getByTestId(`rdm-identify-${uid}`));
      await Promise.resolve();
    });
    expect(
      useTaktStore.getState().discoveredRdmDevices.find((d) => d.uid === uid)
        ?.identify_active,
    ).toBe(true);
  });

  it("opens the Moving Heads POSITION tab in Studio PalettesAndControls (not Live) and toggles Moving Head optics in FixtureBuilder", async () => {
    const { unmount: unmountLive } = render(<LiveControlView />);
    expect(screen.queryByTestId("live-subtab-moving-heads")).toBeNull();
    unmountLive();

    const { unmount } = render(<PalettesAndControls daslightDock />);
    fireEvent.click(screen.getByTestId("trait-tab-position"));
    expect(screen.getByTestId("moving-head-control-panel")).toBeInTheDocument();
    unmount();

    await act(async () => {
      render(<FixtureBuilder />);
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("fixtures-create-custom-btn"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(await screen.findByTestId("creator-template-moving_head_spot"));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId("creator-validation-badge")).toHaveTextContent(
        /OFL VALID/i,
      );
    });
    expect((await screen.findAllByText("Pan")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText("Tilt")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText(/Color Wheel/i)).length).toBeGreaterThan(0);
  });
});
