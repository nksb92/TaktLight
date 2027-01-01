import { lazy } from "react";

export const DmxMonitor = lazy(() =>
  import("./DmxMonitor").then((m) => ({ default: m.DmxMonitor })),
);

export const FixtureBuilder = lazy(() =>
  import("./FixtureBuilder").then((m) => ({ default: m.FixtureBuilder })),
);

export const LiveControlView = lazy(() =>
  import("./LiveControlView").then((m) => ({ default: m.LiveControlView })),
);

export const PatchView = lazy(() =>
  import("./PatchView").then((m) => ({ default: m.PatchView })),
);

export const StudioWorkspace = lazy(() =>
  import("./StudioWorkspace").then((m) => ({ default: m.StudioWorkspace })),
);

