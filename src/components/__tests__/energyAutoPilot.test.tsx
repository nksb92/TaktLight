import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_AUTOPILOT_STATUS } from "../../lib/liveControlLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { LiveControlView } from "../LiveControlView";

describe("Energy Auto-Pilot UI & Store Workflow", () => {
  beforeEach(() => {
    const state = useTaktStore.getState();
    useTaktStore.setState({
      liveIoSubTab: "autopilot",
      autopilotStatus: { ...DEFAULT_AUTOPILOT_STATUS },
      bankEnergyTiers: {},
      autopilotColorBanks: [],
      showState: {
        ...state.showState,
        bank_energy_tiers: {},
        autopilot_color_banks: [],
        energy_profiles: [],
        scenes: [
          {
            id: "sc_low_wash",
            name: "Low Wash",
            bank: "High FX",
            target_group: "grp_1",
            priority: 10,
            fade_in_sec: 1,
            fade_out_sec: 1,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: null,
          },
          {
            id: "sc_hi_strobe",
            name: "High Strobe Chase",
            bank: "High FX",
            target_group: "grp_1",
            priority: 10,
            fade_in_sec: 0.2,
            fade_out_sec: 0.2,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: null,
          },
          {
            id: "sc_col_ocean",
            name: "Ocean Ice",
            bank: "Colors",
            target_group: "grp_1",
            priority: 10,
            fade_in_sec: 0.3,
            fade_out_sec: 0.4,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: null,
          },
          {
            id: "sc_col_fire",
            name: "Fire & Ember",
            bank: "Colors",
            target_group: "grp_1",
            priority: 10,
            fade_in_sec: 0.3,
            fade_out_sec: 0.4,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
            timeline_ref: null,
          },
        ],
        color_palettes: [
          {
            id: "pal_cool",
            name: "Ocean Cool",
            hex_start: "#0044FF",
            hex_end: "#00CCFF",
            colors: ["#0044FF", "#00CCFF"],
          },
          {
            id: "pal_fire",
            name: "Ember Fire",
            hex_start: "#FF2200",
            hex_end: "#FFAA00",
            colors: ["#FF2200", "#FFAA00"],
          },
        ],
      },
    });
  });

  it("drives dual-layer FX and Color banks configured in Studio and cycles both independently", async () => {
    // 1. Tag Studio banks: "High FX" -> High FX tier, "Colors" -> Color Layer
    useTaktStore.getState().setBankAutoPilotRole("High FX", "high");
    useTaktStore.getState().setBankAutoPilotRole("Colors", "color");

    render(<LiveControlView />);

    expect(screen.getByTestId("live-autopilot-panel")).toBeInTheDocument();

    // 2. Verify tier tab & Color Banks summary reflect Studio roles (zero pool checklists needed)
    fireEvent.click(screen.getByTestId("autopilot-tier-tab-high"));
    expect(screen.getByTestId("autopilot-tier-banks-high")).toHaveTextContent(
      "High FX",
    );
    expect(screen.getByTestId("autopilot-color-banks-summary")).toHaveTextContent(
      "Colors (2)",
    );

    // 3. Force High tier and enable Auto-Pilot directly
    fireEvent.click(screen.getByTestId("autopilot-force-high"));
    fireEvent.click(screen.getByTestId("autopilot-enable-toggle"));

    const st1 = useTaktStore.getState().autopilotStatus;
    expect(st1.enabled).toBe(true);
    expect(st1.effective_tier).toBe("high");
    expect(st1.current_scene_id).toBe("sc_low_wash");
    expect(st1.current_color_scene_id).toBe("sc_col_ocean");

    // 4. Advance Next Scene & Next Color independently across the two Studio bank layers
    fireEvent.click(screen.getByTestId("autopilot-next-scene-btn"));
    expect(useTaktStore.getState().autopilotStatus.current_scene_id).toBe(
      "sc_hi_strobe",
    );
    expect(useTaktStore.getState().autopilotStatus.current_color_scene_id).toBe(
      "sc_col_ocean",
    );

    fireEvent.click(screen.getByTestId("autopilot-next-color-btn"));
    expect(useTaktStore.getState().autopilotStatus.current_color_scene_id).toBe(
      "sc_col_fire",
    );

    // 5. Toggle Tier Lock and Detector Tuning panel
    fireEvent.click(screen.getByTestId("autopilot-lock-tier-btn"));
    expect(useTaktStore.getState().autopilotStatus.tier_locked).toBe(true);

    fireEvent.click(screen.getByTestId("autopilot-tuning-toggle"));
    expect(screen.getByTestId("autopilot-tuning-panel")).toBeInTheDocument();
  });
});
