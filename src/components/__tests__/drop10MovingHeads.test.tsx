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

  it("renders dynamic OFL gobo wheel slots (#104), hides gobos on wash heads, and supports Pan/Tilt Fan, Highlight stepper, per-fixture overrides, and 1-click Update (#106)", async () => {
    const spotJson = JSON.stringify({
      name: "ClubSpot 9G",
      categories: ["Moving Head"],
      meta: { authors: ["Test"], createDate: "2026-01-01", lastModifyDate: "2026-01-01" },
      wheels: {
        "Gobo 1": {
          slots: [
            { type: "Open" },
            { type: "Gobo", name: "Stars" },
            { type: "Gobo", name: "Breakup" },
            { type: "Gobo", name: "Dots" },
            { type: "Gobo", name: "Cone" },
            { type: "Gobo", name: "Rings" },
            { type: "Gobo", name: "Bars" },
            { type: "Gobo", name: "Pinwheel" },
            { type: "Gobo", name: "Spiral" },
          ],
        },
      },
      availableChannels: {
        Pan: { capability: { type: "Pan" } },
        Tilt: { capability: { type: "Tilt" } },
        Dimmer: { capability: { type: "Intensity" } },
        Gobo: {
          capabilities: Array.from({ length: 9 }, (_, i) => ({
            dmxRange: [i * 12, i * 12 + 11],
            type: "WheelSlot",
            wheel: "Gobo 1",
            slotNumber: i + 1,
          })),
        },
      },
      modes: [{ name: "4ch", channels: ["Pan", "Tilt", "Dimmer", "Gobo"] }],
    });
    const washJson = JSON.stringify({
      name: "LED Wash MH",
      categories: ["Moving Head"],
      meta: { authors: ["Test"], createDate: "2026-01-01", lastModifyDate: "2026-01-01" },
      availableChannels: {
        Pan: { capability: { type: "Pan" } },
        Tilt: { capability: { type: "Tilt" } },
        Dimmer: { capability: { type: "Intensity" } },
        Zoom: { capability: { type: "Zoom" } },
      },
      modes: [{ name: "4ch", channels: ["Pan", "Tilt", "Dimmer", "Zoom"] }],
    });
    await useTaktStore.getState().saveUserFixture("spot_9g", spotJson);
    await useTaktStore.getState().saveUserFixture("wash_mh", washJson);

    useTaktStore.setState((s) => ({
      showState: {
        ...s.showState,
        patch: [
          {
            id: "spot_1",
            name: "Spot 1",
            profile: "user/spot_9g.json",
            mode: "4ch",
            universe: 1,
            address: 1,
            channel_count: 4,
            grid_pos: { x: 0.2, y: 0.5, rotation: 0, scale_x: 1, scale_y: 1 },
            calibration: { gamma: 1, min_dimmer_dmx: 0, max_dimmer_dmx: 255, white_mode: "replace", white_gain: 1 },
          },
          {
            id: "spot_2",
            name: "Spot 2",
            profile: "user/spot_9g.json",
            mode: "4ch",
            universe: 1,
            address: 5,
            channel_count: 4,
            grid_pos: { x: 0.8, y: 0.5, rotation: 0, scale_x: 1, scale_y: 1 },
            calibration: { gamma: 1, min_dimmer_dmx: 0, max_dimmer_dmx: 255, white_mode: "replace", white_gain: 1 },
          },
          {
            id: "wash_1",
            name: "Wash 1",
            profile: "user/wash_mh.json",
            mode: "4ch",
            universe: 1,
            address: 9,
            channel_count: 4,
            grid_pos: { x: 0.5, y: 0.5, rotation: 0, scale_x: 1, scale_y: 1 },
            calibration: { gamma: 1, min_dimmer_dmx: 0, max_dimmer_dmx: 255, white_mode: "replace", white_gain: 1 },
          },
        ],
        groups: [
          {
            id: "grp_spots",
            name: "Truss Spots",
            order: "linear",
            targets: ["spot_1", "spot_2"],
          },
        ],
      },
    }));

    const { unmount } = render(<MovingHeadControlPanel />);

    // Select Wash 1 -> Gobo Wheel section must hide!
    fireEvent.change(screen.getByLabelText("Moving Head Target"), {
      target: { value: "wash_1" },
    });
    expect(screen.queryByTestId("mh-gobo-wheel-section")).toBeNull();

    // Select Truss Spots group -> all 9 OFL slots (0..8, including 8: Spiral) render!
    fireEvent.change(screen.getByLabelText("Moving Head Target"), {
      target: { value: "grp_spots" },
    });
    expect(screen.getByTestId("mh-gobo-wheel-section")).toBeInTheDocument();
    expect(screen.getByTestId("mh-gobo-slot-0")).toHaveTextContent("Open");
    expect(screen.getByTestId("mh-gobo-slot-1")).toHaveTextContent("1: Stars");
    expect(screen.getByTestId("mh-gobo-slot-8")).toHaveTextContent("8: Spiral");

    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-gobo-slot-8"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().liveBeamOverrides.grp_spots.gobo_slot).toBe(8);

    // Adjust Pan Fan & Tilt Fan
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Pan Fan"), { target: { value: "0.4" } });
      fireEvent.change(screen.getByLabelText("Tilt Fan"), { target: { value: "-0.2" } });
      await Promise.resolve();
    });
    expect(useTaktStore.getState().livePositionOverrides.grp_spots.pan_fan).toBeCloseTo(0.4);
    expect(useTaktStore.getState().livePositionOverrides.grp_spots.tilt_fan).toBeCloseTo(-0.2);

    // Enable Highlight, step to Spot 2 via →, aim Spot 2 on XY Pad
    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-highlight-switch"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().aimHighlight?.focused_fixture_id).toBe("spot_1");

    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-highlight-next-btn"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().aimHighlight?.focused_fixture_id).toBe("spot_2");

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
      fireEvent.pointerDown(pad, { clientX: 40, clientY: 60, pointerId: 1 });
      fireEvent.pointerUp(pad, { pointerId: 1 });
      await Promise.resolve();
    });
    expect(
      useTaktStore.getState().livePositionOverrides.grp_spots.fixture_overrides?.spot_2,
    ).toEqual({ pan: 0.2, tilt: 0.7 });

    // Step backward via ←
    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-highlight-prev-btn"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().aimHighlight?.focused_fixture_id).toBe("spot_1");

    // Save Position & Beam Palettes, tweak values, and click 1-click Update!
    fireEvent.click(screen.getByTestId("mh-setup-toggle-btn"));
    fireEvent.change(screen.getByLabelText("Position Palette Name"), {
      target: { value: "DJ Converge" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-save-pos-palette-btn"));
      fireEvent.click(screen.getByTestId("mh-save-beam-palette-btn"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.position_palettes).toHaveLength(1);
    expect(
      useTaktStore.getState().showState.position_palettes![0].fixture_overrides?.spot_2,
    ).toEqual({ pan: 0.2, tilt: 0.7 });

    // Toggle Highlight OFF -> clears runtime highlight, then adjust Pan Fan & click 1-click Update
    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-highlight-switch"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().aimHighlight).toBeNull();

    await act(async () => {
      fireEvent.change(screen.getByLabelText("Pan Fan"), { target: { value: "-0.5" } });
      fireEvent.change(screen.getByLabelText("Zoom"), { target: { value: "0.85" } });
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-update-pos-palette-btn"));
      fireEvent.click(screen.getByTestId("mh-update-beam-palette-btn"));
      await Promise.resolve();
    });
    expect(
      useTaktStore.getState().showState.position_palettes![0].pan_fan,
    ).toBeCloseTo(-0.5);
    expect(
      useTaktStore.getState().showState.beam_palettes![0].zoom,
    ).toBeCloseTo(0.85);

    // Clear individual fixture trims via Trim (1) × button
    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-reset-fixture-overrides-btn"));
      await Promise.resolve();
    });
    expect(
      useTaktStore.getState().livePositionOverrides.grp_spots.fixture_overrides,
    ).toBeUndefined();

    // Unmount clears any active highlight
    unmount();
    expect(useTaktStore.getState().aimHighlight).toBeNull();
  });
});
