import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GETTING_STARTED_DISMISSED_KEY } from "../../lib/gettingStartedLogic";
import { DEFAULT_STAGE_BOUNDS } from "../../lib/movingHeadLogic";
import type { FixtureInstance } from "../../lib/patchLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { GettingStartedTour } from "../GettingStartedTour";
import { MovingHeadControlPanel } from "../MovingHeadControlPanel";
import { StageBoundsInspector } from "../RdmAndStageBoundsPanel";
import { SceneAndFxManager } from "../SceneAndFxManager";
import { TopStatusBar } from "../TopStatusBar";

function makeMovingHeadFixture(id: string, name: string, addr: number): FixtureInstance {
  return {
    id,
    name,
    profile: "standard/generic_rgb_3ch.json",
    mode: "3ch RGB",
    universe: 1,
    address: addr,
    channel_count: 3,
    grid_pos: { x: addr * 0.2, y: 0, rotation: 0, scale_x: 1, scale_y: 1 },
    calibration: {
      gamma: 2.2,
      white_mode: "replace",
      min_dimmer_dmx: 0,
      max_dimmer_dmx: 255,
      white_gain: 1,
    },
    stage_bounds: { ...DEFAULT_STAGE_BOUNDS },
  };
}

describe("Drop 11.7 Features (#97, #99, #100)", () => {
  beforeEach(() => {
    window.localStorage.removeItem(GETTING_STARTED_DISMISSED_KEY);
    useTaktStore.getState().resetForTest();
  });

  afterEach(() => {
    cleanup();
  });

  it("#97 renders live animated previews across all 6 Studio FX inspectors and fixes Step Chaser Order sizing", async () => {
    await useTaktStore
      .getState()
      .patchFixtures("standard/generic_rgb_3ch.json", "3ch RGB", "Par", 4, 1, 1);

    const sc = useTaktStore.getState().showState.scenes[0];
    useTaktStore.setState({
      selectedSceneId: sc.id,
      studioBlindMode: true,
    });

    const { unmount } = render(<SceneAndFxManager showInspector />);

    // 1. Step Chaser
    fireEvent.click(screen.getByTestId("fx-picker-tile-chaser_fx"));
    await waitFor(() => {
      expect(screen.getByTestId("step-chase-preview-bar")).toBeTruthy();
    });
    expect(screen.getByTestId("step-chase-live-badge").textContent).toBe("BLIND");
    expect(screen.getByTestId("step-chase-order-select").className).toContain("h-7");

    // 2. Step Phaser
    fireEvent.change(screen.getByTestId("fx-type-switcher"), {
      target: { value: "step_phaser" },
    });
    await waitFor(() => {
      expect(screen.getByTestId("step-phaser-live-preview")).toBeTruthy();
    });
    expect(screen.getByTestId("step-phaser-live-step-label").textContent).toMatch(/^S[1-9]/);

    // 3. AudioMeter
    fireEvent.change(screen.getByTestId("fx-type-switcher"), {
      target: { value: "audio_meter" },
    });
    await waitFor(() => {
      expect(screen.getByTestId("audio-meter-live-preview")).toBeTruthy();
    });
    expect(screen.getByTestId("audio-meter-live-badge").textContent).toBe("BEAT SIM");

    // 4. Strobe
    fireEvent.change(screen.getByTestId("fx-type-switcher"), {
      target: { value: "strobe" },
    });
    await waitFor(() => {
      expect(screen.getByTestId("strobe-live-preview")).toBeTruthy();
    });
    expect(screen.getByTestId("strobe-live-badge").textContent).toBe("BLIND");

    // 5a. Curve 1D (curve_fx)
    fireEvent.change(screen.getByTestId("fx-type-switcher"), {
      target: { value: "curve_fx" },
    });
    await waitFor(() => {
      expect(screen.getByTestId("curve-1d-live-playhead")).toBeTruthy();
    });
    expect(
      screen.getByTestId("curve-1d-live-playhead").getAttribute("data-live"),
    ).toBe("true");

    // 5b. Value FX (value_fx)
    fireEvent.change(screen.getByTestId("fx-type-switcher"), {
      target: { value: "value_fx" },
    });
    await waitFor(() => {
      expect(screen.getByTestId("value-fx-live-playhead")).toBeTruthy();
    });

    // 6. Motion 2D
    fireEvent.change(screen.getByTestId("fx-type-switcher"), {
      target: { value: "motion_2d" },
    });
    await waitFor(() => {
      expect(screen.getByTestId("motion-2d-live-preview")).toBeTruthy();
    });
    expect(
      screen.getByTestId("motion-2d-live-cursor").getAttribute("data-live"),
    ).toBe("true");

    unmount();
  });

  it("#99 renders visual safe-zone box, draggable handles, and live Jog & Capture calibration in Patch StageBoundsInspector", async () => {
    const fx1 = makeMovingHeadFixture("mh_1", "Spot Left", 1);
    const fx2 = makeMovingHeadFixture("mh_2", "Spot Right", 10);
    useTaktStore.setState((s) => ({
      showState: {
        ...s.showState,
        patch: [fx1, fx2],
      },
    }));

    const { unmount } = render(
      <StageBoundsInspector fixture={fx1} fixtures={[fx1, fx2]} />,
    );

    expect(screen.getByTestId("stage-bounds-xy-pad")).toBeTruthy();
    expect(screen.getByTestId("stage-bounds-safe-zone-rect")).toBeTruthy();

    // Drag edge & corner handles
    for (const h of ["pan_min", "pan_max", "tilt_min", "tilt_max", "nw", "se"] as const) {
      const handle = screen.getByTestId(`stage-bounds-handle-${h}`);
      fireEvent.pointerDown(handle, { clientX: 25, clientY: 50, pointerId: 1 });
      fireEvent.pointerMove(handle, { clientX: 40, clientY: 40, pointerId: 1 });
      fireEvent.pointerUp(handle, { pointerId: 1 });
    }

    // Enter calibration mode
    fireEvent.click(screen.getByTestId("mh-calibrate-enter-btn"));
    expect(screen.getByTestId("mh-calibrating-banner")).toBeTruthy();
    expect(screen.getByTestId("stage-bounds-jog-crosshair")).toBeTruthy();
    expect(screen.getByTestId("mh-cal-mirror-chips")).toBeTruthy();

    await waitFor(() => {
      expect(useTaktStore.getState().calibrationPreview?.fixture_ids).toEqual([
        "mh_1",
        "mh_2",
      ]);
      expect(
        useTaktStore.getState().calibrationPreview?.mirrored_pan_fixture_ids,
      ).toEqual(["mh_2"]);
    });

    // Jog on XY Pad and capture Pan Min & Tilt Max
    const pad = screen.getByTestId("stage-bounds-xy-pad");
    fireEvent.pointerDown(pad, { clientX: 20, clientY: 20, pointerId: 2 });
    fireEvent.pointerMove(pad, { clientX: 20, clientY: 20, pointerId: 2 });
    fireEvent.pointerUp(pad, { pointerId: 2 });

    fireEvent.click(screen.getByTestId("mh-cal-set-pan-min"));
    fireEvent.click(screen.getByTestId("mh-cal-set-pan-max"));
    fireEvent.click(screen.getByTestId("mh-cal-set-tilt-min"));
    fireEvent.click(screen.getByTestId("mh-cal-set-tilt-max"));
    fireEvent.click(screen.getByTestId("mh-cal-center-btn"));

    // Toggle mirror chip
    fireEvent.click(screen.getByTestId("mh-cal-mirror-chip-mh_1"));
    // Exit via Escape clears calibrationPreview automatically
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("mh-calibrating-banner")).toBeNull();
      expect(useTaktStore.getState().calibrationPreview).toBeNull();
    });

    unmount();
  });

  it("#99 overlays StageBounds safe-zone & live calibration on MovingHeadControlPanel XY Pad", async () => {
    const fx1 = makeMovingHeadFixture("mh_1", "Spot 1", 1);
    fx1.stage_bounds = {
      ...DEFAULT_STAGE_BOUNDS,
      pan_min: 0.2,
      pan_max: 0.8,
      pan_invert: true,
      tilt_invert: true,
      pan_tilt_swap: true,
    };
    useTaktStore.setState((s) => ({
      showState: {
        ...s.showState,
        patch: [fx1],
      },
    }));

    const { unmount } = render(<MovingHeadControlPanel mode="live" />);
    expect(screen.getByTestId("stage-bounds-safe-zone-rect")).toBeTruthy();
    expect(screen.getByTestId("stage-bounds-flags-overlay")).toBeTruthy();

    fireEvent.click(screen.getByTestId("mh-calibrate-enter-btn"));
    expect(screen.getByTestId("mh-calibrating-banner")).toBeTruthy();

    // Unmount cleans up calibration preview safely
    unmount();
    expect(useTaktStore.getState().calibrationPreview).toBeNull();
  });

  it("#100 auto-shows GettingStartedTour on 0 fixtures, jumps across workspaces, loads starter show, and re-opens via Help menu", async () => {
    render(
      <>
        <TopStatusBar />
        <GettingStartedTour />
      </>,
    );

    // Auto-opens on first launch with 0 fixtures
    await waitFor(() => {
      expect(screen.getByTestId("getting-started-drawer")).toBeTruthy();
    });
    expect(screen.getByTestId("getting-started-progress-badge").textContent).toBe("0/5");

    // Go there jumps workspace
    fireEvent.click(screen.getByTestId("getting-started-go-fixtures"));
    expect(useTaktStore.getState().activeTab).toBe("fixtures");

    // Collapse & expand
    fireEvent.click(screen.getByTestId("getting-started-collapse-btn"));
    expect(screen.queryByTestId("getting-started-step-fixtures")).toBeNull();
    fireEvent.click(screen.getByTestId("getting-started-collapse-btn"));
    expect(screen.getByTestId("getting-started-step-fixtures")).toBeTruthy();

    // Manual step check toggle
    fireEvent.click(screen.getByTestId("getting-started-check-patch"));
    expect(
      screen.getByTestId("getting-started-step-patch").getAttribute("data-completed"),
    ).toBe("true");

    // Load Starter Show shortcut populates patch and jumps to Studio
    fireEvent.click(screen.getByTestId("getting-started-load-starter-btn"));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.patch.length).toBeGreaterThan(0);
    });
    expect(useTaktStore.getState().activeTab).toBe("studio");

    // Secondary Monitor button on step 5
    fireEvent.click(screen.getByTestId("getting-started-secondary-live_monitor"));
    expect(useTaktStore.getState().activeTab).toBe("monitor");

    // Dismiss with "Don't show again"
    fireEvent.click(screen.getByTestId("getting-started-dont-show-checkbox"));
    fireEvent.click(screen.getByTestId("getting-started-dismiss-btn"));
    expect(screen.queryByTestId("getting-started-drawer")).toBeNull();
    expect(window.localStorage.getItem(GETTING_STARTED_DISMISSED_KEY)).toBe("true");

    // Re-open via Help -> Getting Started
    fireEvent.click(screen.getByTestId("menu-help-btn"));
    fireEvent.click(screen.getByTestId("menu-help-getting-started"));
    expect(screen.getByTestId("getting-started-drawer")).toBeTruthy();

    // FOH Show Lock hides Getting Started safely
    useTaktStore.setState({ fohShowLock: true });
    await waitFor(() => {
      expect(screen.queryByTestId("getting-started-drawer")).toBeNull();
    });
    useTaktStore.setState({ fohShowLock: false });
    await waitFor(() => {
      expect(screen.getByTestId("getting-started-drawer")).toBeTruthy();
    });
  });
});
