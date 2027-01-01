import "@testing-library/jest-dom/vitest";
import { vi } from "vitest";

// Resolve lazy-loaded workspace components synchronously in jsdom tests while
// keeping real React.lazy() code-splitting in Vite/Tauri production builds.
vi.mock("../components/workspaces", async () => {
  const [
    { DmxMonitor },
    { FixtureBuilder },
    { LiveControlView },
    { PatchView },
    { StudioWorkspace },
  ] = await Promise.all([
    import("../components/DmxMonitor"),
    import("../components/FixtureBuilder"),
    import("../components/LiveControlView"),
    import("../components/PatchView"),
    import("../components/StudioWorkspace"),
  ]);
  return {
    DmxMonitor,
    FixtureBuilder,
    LiveControlView,
    PatchView,
    StudioWorkspace,
  };
});

const createMock2dContext = () => ({
  fillStyle: "#000000",
  strokeStyle: "#000000",
  lineWidth: 1,
  globalAlpha: 1,
  font: "10px monospace",
  textAlign: "left",
  textBaseline: "alphabetic",
  clearRect: () => {},
  fillRect: () => {},
  strokeRect: () => {},
  beginPath: () => {},
  closePath: () => {},
  moveTo: () => {},
  lineTo: () => {},
  arc: () => {},
  rect: () => {},
  stroke: () => {},
  fill: () => {},
  clip: () => {},
  save: () => {},
  restore: () => {},
  translate: () => {},
  rotate: () => {},
  scale: () => {},
  setTransform: () => {},
  setLineDash: () => {},
  fillText: () => {},
  strokeText: () => {},
  measureText: (text: string) => ({ width: text.length * 6 }),
  createLinearGradient: () => ({ addColorStop: () => {} }),
  createRadialGradient: () => ({ addColorStop: () => {} }),
  drawImage: () => {},
});

Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
  configurable: true,
  value: (type: string) => (type === "2d" ? createMock2dContext() : null),
});
