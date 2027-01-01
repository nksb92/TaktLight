import { beforeEach, describe, expect, it } from "vitest";
import { createInitialShowState } from "../../store/storage";
import {
  evaluateGettingStartedProgress,
  GETTING_STARTED_DISMISSED_KEY,
  loadGettingStartedDismissed,
  saveGettingStartedDismissed,
} from "../gettingStartedLogic";
import {
  applyCalibrationCaptureToBounds,
  applyStageBounds,
  DEFAULT_STAGE_BOUNDS,
} from "../movingHeadLogic";

describe("gettingStartedLogic (#100)", () => {
  beforeEach(() => {
    window.localStorage.removeItem(GETTING_STARTED_DISMISSED_KEY);
  });

  it("persists and loads dismissed state in localStorage", () => {
    expect(loadGettingStartedDismissed()).toBe(false);
    saveGettingStartedDismissed(true);
    expect(loadGettingStartedDismissed()).toBe(true);
    saveGettingStartedDismissed(false);
    expect(loadGettingStartedDismissed()).toBe(false);
  });

  it("evaluates 5-step onboarding progress from show state, visited tabs, and manual checks", () => {
    const emptyShow = createInitialShowState();
    const res0 = evaluateGettingStartedProgress({
      showState: emptyShow,
      activeScenes: [],
      visitedTabs: new Set(["patch"]),
      manualCompleted: new Set(),
    });
    expect(res0.completedCount).toBe(0);
    expect(res0.totalCount).toBe(5);
    expect(res0.nextStepId).toBe("fixtures");

    // Visiting fixtures completes step 1
    const res1 = evaluateGettingStartedProgress({
      showState: emptyShow,
      activeScenes: [],
      visitedTabs: new Set(["fixtures"]),
      manualCompleted: new Set(),
    });
    expect(res1.completed.fixtures).toBe(true);
    expect(res1.nextStepId).toBe("patch");

    // Patching + arranging + authoring scene FX + performing completes all 5
    const richShow = createInitialShowState();
    richShow.patch.push({
      id: "fx_1",
      name: "Wash 1",
      profile: "standard/generic_rgb_3ch.json",
      mode: "3ch RGB",
      universe: 1,
      address: 1,
      channel_count: 3,
      grid_pos: { x: 1.5, y: 0.5, rotation: 0, scale_x: 1, scale_y: 1 },
      calibration: {
        gamma: 2.2,
        white_mode: "replace",
        min_dimmer_dmx: 0,
        max_dimmer_dmx: 255,
        white_gain: 1,
      },
    });
    richShow.scenes[0].block_refs = ["blk_cyber_wave"];

    const resFull = evaluateGettingStartedProgress({
      showState: richShow,
      activeScenes: [
        {
          scene_id: richShow.scenes[0].id,
          bank: "Bank 1",
          trigger_t_sec: 0,
          trigger_beat: 0,
          trigger_order: 1,
          fade_in_sec: 0,
          fade_out_sec: 0,
          release_t_sec: null,
          release_start_alpha: 1,
        },
      ],
      visitedTabs: new Set(["live"]),
      manualCompleted: new Set(),
    });
    expect(resFull.completedCount).toBe(5);
    expect(resFull.nextStepId).toBeNull();
  });
});

describe("applyCalibrationCaptureToBounds (#99)", () => {
  it("captures primary and symmetrically mirrored pan/tilt bounds accurately", () => {
    // Primary head: capture left edge 0.20, right edge 0.75, tilt 0.15..0.85
    let primary = DEFAULT_STAGE_BOUNDS;
    primary = applyCalibrationCaptureToBounds(primary, "pan_min", 0.2, 0.5, false);
    primary = applyCalibrationCaptureToBounds(primary, "pan_max", 0.75, 0.5, false);
    primary = applyCalibrationCaptureToBounds(primary, "tilt_min", 0.5, 0.15, false);
    primary = applyCalibrationCaptureToBounds(primary, "tilt_max", 0.5, 0.85, false);
    expect(primary.pan_min).toBeCloseTo(0.2, 4);
    expect(primary.pan_max).toBeCloseTo(0.75, 4);
    expect(primary.tilt_min).toBeCloseTo(0.15, 4);
    expect(primary.tilt_max).toBeCloseTo(0.85, 4);
    expect(primary.pan_invert).toBe(false);

    // Mirrored opposing truss head: captures symmetric pan [0.25, 0.80] with pan_invert=true
    let mirrored = DEFAULT_STAGE_BOUNDS;
    mirrored = applyCalibrationCaptureToBounds(mirrored, "pan_min", 0.2, 0.5, true);
    mirrored = applyCalibrationCaptureToBounds(mirrored, "pan_max", 0.75, 0.5, true);
    mirrored = applyCalibrationCaptureToBounds(mirrored, "tilt_min", 0.5, 0.15, true);
    mirrored = applyCalibrationCaptureToBounds(mirrored, "tilt_max", 0.5, 0.85, true);
    expect(mirrored.pan_invert).toBe(true);
    expect(mirrored.pan_min).toBeCloseTo(0.25, 4);
    expect(mirrored.pan_max).toBeCloseTo(0.8, 4);

    // Verify logical pan=0 outputs 0.20 on primary and symmetric 0.80 (1-0.20) on mirrored!
    const [pLeft] = applyStageBounds(primary, 0, 0.5);
    const [mLeft] = applyStageBounds(mirrored, 0, 0.5);
    expect(pLeft).toBeCloseTo(0.2, 4);
    expect(mLeft).toBeCloseTo(0.8, 4);

    // Verify logical pan=1 outputs 0.75 on primary and symmetric 0.25 (1-0.75) on mirrored!
    const [pRight] = applyStageBounds(primary, 1, 0.5);
    const [mRight] = applyStageBounds(mirrored, 1, 0.5);
    expect(pRight).toBeCloseTo(0.75, 4);
    expect(mRight).toBeCloseTo(0.25, 4);
  });
});
