import type { ActiveSceneInstance } from "./mixerLogic";
import type { ShowStateDto } from "./patchLogic";
import type { WorkspaceTab } from "../store/types";

export const GETTING_STARTED_DISMISSED_KEY =
  "taktlight.gettingStartedDismissed.v1";

export type GettingStartedStepId =
  | "fixtures"
  | "patch"
  | "stage_groups"
  | "studio_fx"
  | "live_monitor";

export interface GettingStartedStepDef {
  id: GettingStartedStepId;
  index: number;
  title: string;
  summary: string;
  targetTab: WorkspaceTab;
  spotlightSelectors: string[];
  secondaryTab?: WorkspaceTab;
  secondaryLabel?: string;
}

export const GETTING_STARTED_STEPS: readonly GettingStartedStepDef[] = [
  {
    id: "fixtures",
    index: 1,
    title: "Browse / Add Fixture",
    summary:
      "Search the offline fixture database or load a ready-made starter show to explore immediately.",
    targetTab: "fixtures",
    spotlightSelectors: [
      '[data-testid="fixture-db-search-input"]',
      '[data-testid="fixtures-create-custom-btn"]',
    ],
  },
  {
    id: "patch",
    index: 2,
    title: "Patch & Network Output",
    summary:
      "Assign fixtures to DMX addresses and choose Art-Net, sACN, or USB-DMX output.",
    targetTab: "patch",
    spotlightSelectors: [
      '[data-testid="patch-picker-pane"]',
      '[data-testid="patch-workspace"]',
    ],
  },
  {
    id: "stage_groups",
    index: 3,
    title: "Arrange 2D Stage & Groups",
    summary:
      "Position fixtures on the 2D canvas and group them for targeted looks and shaders.",
    targetTab: "studio",
    spotlightSelectors: [
      '[data-testid="fixture-grid-canvas"]',
      '[data-testid="selections-grouping-sidebar"]',
    ],
  },
  {
    id: "studio_fx",
    index: 4,
    title: "Build a Scene / FX in Studio",
    summary:
      "Create a scene tile and add Color, Chaser, Curve, Strobe, AudioMeter, or Motion FX.",
    targetTab: "studio",
    spotlightSelectors: ['[data-testid="daslight-scene-banks"]'],
  },
  {
    id: "live_monitor",
    index: 5,
    title: "Perform in Live & Monitor DMX",
    summary:
      "Trigger pads, sync BPM or Energy Auto-Pilot in Live, and verify 512-ch output in Monitor.",
    targetTab: "live",
    spotlightSelectors: [
      '[data-testid="nav-live-tab"]',
      '[data-testid="topbar-telemetry-pill"]',
    ],
    secondaryTab: "monitor",
    secondaryLabel: "DMX Monitor",
  },
] as const;

export function loadGettingStartedDismissed(): boolean {
  try {
    if (
      typeof window === "undefined" ||
      typeof window.localStorage === "undefined"
    ) {
      return false;
    }
    return window.localStorage.getItem(GETTING_STARTED_DISMISSED_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveGettingStartedDismissed(dismissed: boolean): void {
  try {
    if (
      typeof window === "undefined" ||
      typeof window.localStorage === "undefined"
    ) {
      return;
    }
    if (dismissed) {
      window.localStorage.setItem(GETTING_STARTED_DISMISSED_KEY, "true");
    } else {
      window.localStorage.removeItem(GETTING_STARTED_DISMISSED_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export interface GettingStartedProgressContext {
  showState: ShowStateDto;
  activeScenes: ReadonlyArray<ActiveSceneInstance>;
  visitedTabs: ReadonlySet<WorkspaceTab>;
  manualCompleted: ReadonlySet<GettingStartedStepId>;
}

export interface GettingStartedProgressResult {
  completed: Record<GettingStartedStepId, boolean>;
  completedCount: number;
  totalCount: number;
  nextStepId: GettingStartedStepId | null;
}

export function evaluateGettingStartedProgress(
  ctx: GettingStartedProgressContext,
): GettingStartedProgressResult {
  const hasPatched = ctx.showState.patch.length > 0;
  const hasArrangedOrGrouped =
    ctx.showState.groups.length > 0 ||
    ctx.showState.patch.some(
      (fx) =>
        Math.abs(fx.grid_pos.x) > 1e-4 ||
        Math.abs(fx.grid_pos.y) > 1e-4 ||
        Math.abs(fx.grid_pos.rotation) > 1e-4,
    );
  const hasAuthoredSceneFx =
    hasPatched &&
    ctx.showState.scenes.some((sc) =>
      sc.block_refs.some((bid) => {
        const blk = ctx.showState.fx_library.find((b) => b.id === bid);
        return Boolean(blk && blk.elements.length > 0);
      }),
    );
  const hasPerformedLive =
    hasPatched &&
    (ctx.activeScenes.length > 0 ||
      ctx.visitedTabs.has("live") ||
      ctx.visitedTabs.has("monitor"));

  const completed: Record<GettingStartedStepId, boolean> = {
    fixtures:
      ctx.manualCompleted.has("fixtures") ||
      hasPatched ||
      ctx.visitedTabs.has("fixtures"),
    patch: ctx.manualCompleted.has("patch") || hasPatched,
    stage_groups:
      ctx.manualCompleted.has("stage_groups") ||
      (hasPatched && hasArrangedOrGrouped),
    studio_fx: ctx.manualCompleted.has("studio_fx") || hasAuthoredSceneFx,
    live_monitor: ctx.manualCompleted.has("live_monitor") || hasPerformedLive,
  };

  let completedCount = 0;
  let nextStepId: GettingStartedStepId | null = null;
  for (const step of GETTING_STARTED_STEPS) {
    if (completed[step.id]) {
      completedCount += 1;
    } else if (nextStepId === null) {
      nextStepId = step.id;
    }
  }

  return {
    completed,
    completedCount,
    totalCount: GETTING_STARTED_STEPS.length,
    nextStepId,
  };
}
