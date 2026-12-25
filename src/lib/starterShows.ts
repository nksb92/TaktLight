import autopilotClubXml from "../../examples/autopilot_club_rig.takt.xml?raw";
import liveControlDemoXml from "../../examples/live_control_demo.takt.xml?raw";
import pixelBarFxXml from "../../examples/pixel_bar_fx_showcase.takt.xml?raw";
import starterWashXml from "../../examples/starter_wash_rig.takt.xml?raw";
import timelineAutomationXml from "../../examples/timeline_automation_demo.takt.xml?raw";

export interface StarterShowEntry {
  id: string;
  name: string;
  summary: string;
  xml: string;
}

export const STARTER_SHOWS: StarterShowEntry[] = [
  {
    id: "starter_wash_rig",
    name: "Starter Wash Rig",
    summary: "Compact RGB wash rig with ready-to-busk palettes & looks",
    xml: starterWashXml,
  },
  {
    id: "autopilot_club_rig",
    name: "Auto-Pilot Club Rig",
    summary: "Multi-role club rig wired for zero-touch Energy Auto-Pilot",
    xml: autopilotClubXml,
  },
  {
    id: "pixel_bar_fx_showcase",
    name: "Pixel Bar FX Showcase",
    summary: "Multi-cell LED bars demonstrating 2D shaders & step chases",
    xml: pixelBarFxXml,
  },
  {
    id: "live_control_demo",
    name: "Live Control Demo",
    summary: "Multi-bank busking pad layout with groups & speed masters",
    xml: liveControlDemoXml,
  },
  {
    id: "timeline_automation_demo",
    name: "Timeline Automation Demo",
    summary: "Beat-synced multi-track lightshow with automation curves",
    xml: timelineAutomationXml,
  },
];
