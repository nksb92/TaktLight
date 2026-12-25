import { invoke } from "@tauri-apps/api/core";
import { isTauriEnvironment } from "../store/useTaktStore";

export const DOCS_BASE_URL = "https://nksb92.github.io/TaktLight";

export type HelpTopicId =
  | "home"
  | "quickstart"
  | "workspaces"
  | "patch"
  | "studio"
  | "liveControl"
  | "energyAutoPilot"
  | "timeline"
  | "autoTimeline"
  | "fixtures"
  | "monitor"
  | "hardwareNetwork"
  | "showProgramming"
  | "apiMcp"
  | "troubleshooting"
  | "starterShows"
  | "midiPresets"
  | "hazerSafety"
  | "usbDmx"
  | "movingHeads"
  | "artnetRdm";

export interface HelpTopicDef {
  id: HelpTopicId;
  title: string;
  summary: string;
  /** Relative markdown path inside `docs/` (verified by unit tests). */
  docFile: string;
  /** Optional heading anchor inside `docFile` (verified by unit tests). */
  anchor?: string;
}

export const HELP_TOPICS: Record<HelpTopicId, HelpTopicDef> = {
  home: {
    id: "home",
    title: "Documentation Home",
    summary: "Browse the TaktLight user manual, How-To guides, API/MCP docs, and FAQ.",
    docFile: "index.md",
  },
  quickstart: {
    id: "quickstart",
    title: "Quickstart Guide",
    summary: "First-launch walkthrough: Art-Net/sACN setup, patching, 2D grid, and first live look.",
    docFile: "guide/quickstart.md",
  },
  workspaces: {
    id: "workspaces",
    title: "Workspace Reference",
    summary: "Reference for every TaktLight view, toolbar control, and keyboard shortcut.",
    docFile: "guide/workspaces.md",
  },
  patch: {
    id: "patch",
    title: "Patch & Universes Guide",
    summary: "Configure Art-Net/sACN universes, 512-ch addressing, Locate, gamma calibration, and fixture roles.",
    docFile: "guide/workspaces.md",
    anchor: "patch",
  },
  studio: {
    id: "studio",
    title: "Studio & 2D Stage Grid Guide",
    summary: "Arrange fixtures on the 2D stage grid, build OKLAB palettes, scenes, FX blocks, and 2D shader gizmos.",
    docFile: "guide/workspaces.md",
    anchor: "studio",
  },
  liveControl: {
    id: "liveControl",
    title: "Live Control & Busking Guide",
    summary: "Tempo Tap vs Sync Tap, Speed Master, MIDI Learn, live audio input, and external clock sync.",
    docFile: "guide/workspaces.md",
    anchor: "live-control",
  },
  energyAutoPilot: {
    id: "energyAutoPilot",
    title: "Energy Auto-Pilot Guide",
    summary: "Tune 4-tier music energy detection, Studio Bank role tags, Mood Profiles, and soft manual override.",
    docFile: "howto/show-programming.md",
    anchor: "energy-auto-pilot",
  },
  timeline: {
    id: "timeline",
    title: "Multi-Track Timeline Guide",
    summary: "Audio sync, Speed & Dimmer keyframe automation curves, A/B loops, markers, and transient detection.",
    docFile: "guide/workspaces.md",
    anchor: "timeline",
  },
  autoTimeline: {
    id: "autoTimeline",
    title: "Auto Timeline Workflow",
    summary: "Analyze whole-track energy, verify downbeats, edit structural zones, and generate/re-roll lightshows.",
    docFile: "howto/show-programming.md",
    anchor: "auto-timeline-workflow",
  },
  fixtures: {
    id: "fixtures",
    title: "Custom OFL Fixture Authoring",
    summary: "Create, validate, and import Open Fixture Library (.json) profiles including 16-bit dimmers and pixel matrices.",
    docFile: "howto/show-programming.md",
    anchor: "custom-ofl-fixtures",
  },
  monitor: {
    id: "monitor",
    title: "DMX Monitor & Diagnostics",
    summary: "Inspect 512-ch DEC/HEX/PCT values, Channel Park overrides, 44 Hz jitter histogram, and ArtPoll nodes.",
    docFile: "guide/workspaces.md",
    anchor: "monitor",
  },
  hardwareNetwork: {
    id: "hardwareNetwork",
    title: "Hardware & Network Recipes",
    summary: "Art-Net/sACN setup, static IPs (Windows & Linux), DMX nodes, USB-MIDI, and audio loopback routing.",
    docFile: "howto/hardware-and-network.md",
  },
  showProgramming: {
    id: "showProgramming",
    title: "Show Programming Workflows",
    summary: "OKLAB palettes, procedural 1D/2D FX, Scene Sequences, Energy Auto-Pilot, Auto Timeline, and OFL authoring.",
    docFile: "howto/show-programming.md",
  },
  apiMcp: {
    id: "apiMcp",
    title: "API, MCP & Automation Guides",
    summary: "Localhost HTTP/WebSocket API, Python/curl/Companion examples, 18 MCP tools, and localhost security.",
    docFile: "howto/api-and-mcp.md",
  },
  troubleshooting: {
    id: "troubleshooting",
    title: "Troubleshooting & FAQ",
    summary: "Checklists for no DMX output, firewalls (UDP 6454/5568), 0-based vs 1-based universes, beat grids, and audio.",
    docFile: "howto/troubleshooting.md",
  },
  starterShows: {
    id: "starterShows",
    title: "Starter Show Examples",
    summary: "Ready-to-run .takt.xml demo shows in examples/ for washes, pixel bars, Auto-Pilot, and timelines.",
    docFile: "guide/starter-shows.md",
  },
  midiPresets: {
    id: "midiPresets",
    title: "MIDI Presets, Banking & Soft-Takeover",
    summary: "Apply APC Mini mk2, Launchpad, or X-Touch Mini templates, switch Banks 1–8, and use fader pickup.",
    docFile: "howto/hardware-and-network.md",
    anchor: "midi-presets-banking-and-soft-takeover",
  },
  hazerSafety: {
    id: "hazerSafety",
    title: "Hazer & Fogger Safety Lanes",
    summary: "Configure arming interlocks, max-burst timers, and Blackout/GM/Auto-Pilot immunity for atmospheric units.",
    docFile: "howto/hardware-and-network.md",
    anchor: "hazer-and-fogger-safety-lanes",
  },
  usbDmx: {
    id: "usbDmx",
    title: "USB-DMX Output (ENTTEC Pro & Open DMX)",
    summary: "Configure ENTTEC DMX USB Pro / Mk2 and Open DMX / FTDI interfaces alongside Art-Net and sACN.",
    docFile: "howto/hardware-and-network.md",
    anchor: "usb-dmx-output-enttec-pro-and-open-dmx",
  },
  movingHeads: {
    id: "movingHeads",
    title: "Moving Heads (Pan/Tilt, Beam & Motion FX)",
    summary: "Control 16-bit Pan/Tilt via the XY Pad, recall Position & Beam Palettes, build Motion FX, and set StageBounds.",
    docFile: "howto/show-programming.md",
    anchor: "moving-heads",
  },
  artnetRdm: {
    id: "artnetRdm",
    title: "Art-Net RDM Discovery & Remote Setup",
    summary: "Discover RDM fixtures via ArtTodRequest and remotely change DMX addresses, modes, and Identify via ArtRdm.",
    docFile: "howto/hardware-and-network.md",
    anchor: "art-net-rdm",
  },
};

/**
 * Converts a `docs/` markdown path and optional heading anchor into the
 * published GitHub Pages URL (MkDocs directory-URL convention).
 */
export function getHelpTopicUrl(topicId: HelpTopicId): string {
  const topic = HELP_TOPICS[topicId];
  const normalizedPath = topic.docFile
    .replace(/^index\.md$/, "")
    .replace(/\.md$/, "/");
  const base = normalizedPath
    ? `${DOCS_BASE_URL}/${normalizedPath}`
    : `${DOCS_BASE_URL}/`;
  return topic.anchor ? `${base}#${topic.anchor}` : base;
}

/**
 * Opens a TaktLight documentation URL safely in the OS default browser (Tauri)
 * or a new browser tab (Web Simulation fallback).
 */
export async function openDocsUrl(url: string): Promise<boolean> {
  if (isTauriEnvironment()) {
    try {
      await invoke("open_docs_url", { url });
      return true;
    } catch {
      // Fall through to window.open if invoke fails in test/mock environments
    }
  }
  if (typeof window !== "undefined" && typeof window.open === "function") {
    window.open(url, "_blank", "noopener,noreferrer");
    return true;
  }
  return false;
}

export async function openHelpTopic(topicId: HelpTopicId): Promise<string> {
  const url = getHelpTopicUrl(topicId);
  await openDocsUrl(url);
  return url;
}
