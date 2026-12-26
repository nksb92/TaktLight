import { act, fireEvent, render, screen } from "@testing-library/react";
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

  it("drives the 2D XY Pad via pointer & keyboard, saves/recalls/deletes Position & Beam Palettes, and creates Motion FX scenes", async () => {
    render(<MovingHeadControlPanel />);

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

    // Save Position Palette, Center, Recall, Delete (authoring drawer open by default in Studio)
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

    await act(async () => {
      fireEvent.click(screen.getAllByLabelText(/Delete position palette/i)[0]);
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

    await act(async () => {
      fireEvent.click(screen.getByLabelText(/Delete beam palette/i));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.beam_palettes?.length).toBe(0);

    // Motion FX Generator: switch to Lissajous (exposes Ratio X & Ratio Y) & create motion scene
    fireEvent.click(screen.getByTestId("mh-shape-lissajous"));
    fireEvent.change(screen.getByLabelText("Ratio X"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Ratio Y"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("Motion Scene Name"), {
      target: { value: "Lissajous Sweep" },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("mh-create-motion-scene-btn"));
      await Promise.resolve();
    });

    const createdScene = useTaktStore
      .getState()
      .showState.scenes.find((s) => s.name === "Lissajous Sweep");
    expect(createdScene).toBeDefined();
    expect(
      useTaktStore.getState().activeScenes.some((a) => a.scene_id === createdScene!.id),
    ).toBe(true);

    // Target selector
    fireEvent.change(screen.getByLabelText("Moving Head Target"), {
      target: { value: "all" },
    });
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
      fireEvent.click(screen.getByLabelText("New Builder Draft"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Next: Channels/i }));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByLabelText(/\+ Amber/i));
      fireEvent.click(screen.getByLabelText(/\+ Lime/i));
      fireEvent.click(screen.getByLabelText(/\+ UV/i));
      fireEvent.click(screen.getByRole("button", { name: /CMY Subtractive/i }));
      fireEvent.click(screen.getByLabelText("Include Pan Tilt"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByLabelText("16 Bit Pan Tilt"));
      fireEvent.click(screen.getByLabelText("Zoom"));
      fireEvent.click(screen.getByLabelText("Focus"));
      fireEvent.click(screen.getByLabelText("Iris"));
      fireEvent.click(screen.getByLabelText(/Gobo Wheel/i));
      fireEvent.click(screen.getByLabelText(/Prism/i));
      fireEvent.click(screen.getByLabelText("Frost"));
      await Promise.resolve();
    });
    // Inspect channel table so describeRole exercises all moving-head/optics roles
    await act(async () => {
      fireEvent.click(screen.getByTestId("fixture-tab-modes"));
      await Promise.resolve();
    });
    expect((await screen.findAllByText("Pan")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText("Tilt")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText(/Gobo Wheel/i)).length).toBeGreaterThan(0);
  });
});
