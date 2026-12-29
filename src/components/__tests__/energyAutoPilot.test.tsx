import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_AUTOPILOT_STATUS,
  DEFAULT_LIVE_AUDIO_CONFIG,
} from "../../lib/liveControlLogic";
import { defaultCalibration } from "../../lib/patchLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { AutoPilotPlayerDock } from "../AutoPilotPlayerDock";
import { EnergyAutoPilotPanel } from "../EnergyAutoPilotPanel";
import { TopStatusBar } from "../TopStatusBar";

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

    render(<EnergyAutoPilotPanel />);

    expect(screen.getByTestId("live-autopilot-panel")).toBeInTheDocument();

    // 2. Open collapsed-by-default Tier Rules drawer and verify Studio roles
    fireEvent.click(screen.getByTestId("autopilot-tier-rules-toggle"));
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

  it("keeps Auto-Pilot transport strictly in Live AutoPilotPlayerDock (omitted from TopStatusBar) with zero-config live audio auto-start and procedural fallback", () => {
    const state = useTaktStore.getState();
    useTaktStore.setState({
      liveAudioConfig: {
        ...DEFAULT_LIVE_AUDIO_CONFIG,
        enabled: false,
        beat_sync_enabled: false,
      },
      autopilotStatus: { ...DEFAULT_AUTOPILOT_STATUS },
      showState: {
        ...state.showState,
        bank_energy_tiers: {},
        autopilot_color_banks: [],
        energy_profiles: [],
        scenes: [],
        color_palettes: [],
        patch: [
          {
            id: "fx_wash_1",
            profile: "standard/rlcv3.json",
            mode: "1 Segment (RGB Only)",
            name: "Wash 1",
            universe: 1,
            address: 1,
            channel_count: 3,
            grid_pos: { x: 0.5, y: 0.5, rotation: 0, scale_x: 1, scale_y: 1 },
            calibration: defaultCalibration(),
          },
        ],
      },
    });

    render(
      <>
        <TopStatusBar />
        <AutoPilotPlayerDock />
      </>,
    );
    expect(
      screen.queryByTestId("topbar-autopilot-toggle"),
    ).not.toBeInTheDocument();

    const playBtn = screen.getByTestId("autopilot-player-play-btn");
    expect(playBtn).toHaveTextContent(/START/i);

    // 1-click enable Auto-Pilot with zero authored scenes -> auto-starts audio + beat sync + __auto_* procedural scene
    fireEvent.click(playBtn);

    const afterEnable = useTaktStore.getState();
    expect(afterEnable.autopilotStatus.enabled).toBe(true);
    expect(afterEnable.autopilotStatus.current_scene_id).toMatch(/^__auto_/);
    expect(afterEnable.liveAudioConfig.enabled).toBe(true);
    expect(afterEnable.liveAudioConfig.beat_sync_enabled).toBe(true);
    expect(afterEnable.liveAudioConfig.auto_gain).toBe(true);
    expect(playBtn).toHaveTextContent(/STOP/i);

    // 1-click disable cleanly stops Auto-Pilot
    fireEvent.click(playBtn);
    expect(useTaktStore.getState().autopilotStatus.enabled).toBe(false);
  });

  it("saves Rotation and Tier Modifiers across rapid edits, tier tab switches, undefined optionals, and XML round-trips", async () => {
    render(<EnergyAutoPilotPanel />);
    fireEvent.click(screen.getByTestId("autopilot-tier-rules-toggle"));
    fireEvent.click(screen.getByTestId("autopilot-tier-tab-high"));

    // New profiles default High tier to Auto rotation (numeric inputs hidden until Fixed is chosen)
    const effModeSelect = screen.getByTestId(
      "autopilot-effect-rotate-mode",
    ) as HTMLSelectElement;
    const colModeSelect = screen.getByTestId(
      "autopilot-color-rotate-mode",
    ) as HTMLSelectElement;
    expect(effModeSelect.value).toBe("auto");
    expect(colModeSelect.value).toBe("auto");
    expect(screen.queryByTestId("autopilot-effect-rotate-input")).toBeNull();
    expect(screen.queryByTestId("autopilot-color-rotate-input")).toBeNull();

    // Switch FX & Color Rotate to Fixed to reveal beat inputs
    fireEvent.change(effModeSelect, { target: { value: "custom" } });
    fireEvent.change(colModeSelect, { target: { value: "custom" } });

    const effInput = screen.getByTestId("autopilot-effect-rotate-input");
    const colInput = screen.getByTestId("autopilot-color-rotate-input");
    const spdSelect = screen.getByTestId("autopilot-speed-multiplier-select");
    const kfSelect = screen.getByTestId("autopilot-kick-flash-select");
    const fadeInput = screen.getByTestId("autopilot-fade-override-input");
    const ceilInput = screen.getByTestId("autopilot-dimmer-ceiling-input");

    // Rapid sequential edits without blurring between controls
    fireEvent.focus(effInput);
    fireEvent.change(effInput, { target: { value: "48" } });
    fireEvent.blur(effInput);

    fireEvent.focus(colInput);
    fireEvent.change(colInput, { target: { value: "96" } });
    fireEvent.blur(colInput);

    fireEvent.change(spdSelect, { target: { value: "2" } });
    fireEvent.change(kfSelect, { target: { value: "on_8" } });

    // Intermediate decimal typing ("0.") followed by "0.5"
    fireEvent.focus(fadeInput);
    fireEvent.change(fadeInput, { target: { value: "0." } });
    fireEvent.change(fadeInput, { target: { value: "0.5" } });
    fireEvent.blur(fadeInput);

    fireEvent.focus(ceilInput);
    fireEvent.change(ceilInput, { target: { value: "75" } });
    fireEvent.blur(ceilInput);

    const saved = useTaktStore.getState().showState.energy_profiles?.[0];
    expect(saved?.high.effect_rotate_auto).toBe(false);
    expect(saved?.high.color_rotate_auto).toBe(false);
    expect(saved?.high.effect_rotate_beats).toBe(48);
    expect(saved?.high.color_rotate_beats).toBe(96);
    expect(saved?.high.speed_multiplier).toBe(2);
    expect(saved?.high.kick_flash_enabled).toBe(true);
    expect(saved?.high.kick_flash_divider).toBe(8);
    expect(saved?.high.transition_fade_sec).toBeCloseTo(0.5);
    expect(saved?.high.dimmer_ceiling).toBeCloseTo(0.75);

    // Switch tier tab to Low (still Auto by default), Silence (Hold by default), and back to High
    fireEvent.click(screen.getByTestId("autopilot-tier-tab-low"));
    expect((screen.getByTestId("autopilot-speed-multiplier-select") as HTMLSelectElement).value).toBe("");
    expect((screen.getByTestId("autopilot-effect-rotate-mode") as HTMLSelectElement).value).toBe("auto");
    fireEvent.click(screen.getByTestId("autopilot-tier-tab-silence"));
    expect((screen.getByTestId("autopilot-effect-rotate-mode") as HTMLSelectElement).value).toBe("hold");
    // Toggle Hold -> Fixed -> Auto on Silence and verify Low retains Auto
    fireEvent.change(screen.getByTestId("autopilot-effect-rotate-mode"), { target: { value: "auto" } });
    fireEvent.change(screen.getByTestId("autopilot-effect-rotate-mode"), { target: { value: "hold" } });
    fireEvent.change(screen.getByTestId("autopilot-color-rotate-mode"), { target: { value: "auto" } });
    fireEvent.change(screen.getByTestId("autopilot-color-rotate-mode"), { target: { value: "hold" } });
    fireEvent.click(screen.getByTestId("autopilot-tier-tab-high"));

    expect((screen.getByTestId("autopilot-effect-rotate-input") as HTMLInputElement).value).toBe("48");
    expect((screen.getByTestId("autopilot-color-rotate-input") as HTMLInputElement).value).toBe("96");
    expect((screen.getByTestId("autopilot-fade-override-input") as HTMLInputElement).value).toBe("0.5");
    expect((screen.getByTestId("autopilot-dimmer-ceiling-input") as HTMLInputElement).value).toBe("75");

    // Round-trip through .takt.xml export & import
    const xml = await useTaktStore.getState().exportShowXml();
    expect(xml).toContain("<EnergyProfiles>");
    expect(xml).toContain('effect_rotate_auto="true"');
    expect(xml).toContain('color_rotate_auto="true"');
    await useTaktStore.getState().importShowXml(xml);
    const reimported = useTaktStore.getState().showState.energy_profiles?.[0];
    expect(reimported?.low.effect_rotate_auto).toBe(true);
    expect(reimported?.high.effect_rotate_auto).toBe(false);
    expect(reimported?.high.color_rotate_auto).toBe(false);
    expect(reimported?.high.effect_rotate_beats).toBe(48);
    expect(reimported?.high.color_rotate_beats).toBe(96);
    expect(reimported?.high.speed_multiplier).toBe(2);
    expect(reimported?.high.kick_flash_enabled).toBe(true);
    expect(reimported?.high.kick_flash_divider).toBe(8);
    expect(reimported?.high.transition_fade_sec).toBeCloseTo(0.5);
    expect(reimported?.high.dimmer_ceiling).toBeCloseTo(0.75);
  });

  it("displays audio BPM sync lock badge and one-click Beat Sync recovery when off", () => {
    useTaktStore.setState((s) => ({
      liveAudioConfig: {
        ...s.liveAudioConfig,
        enabled: true,
        beat_sync_enabled: false,
      },
      liveAudioMetrics: {
        ...s.liveAudioMetrics,
        estimated_bpm: 132.4,
        tempo_confidence: 0.72,
      },
    }));

    render(<EnergyAutoPilotPanel />);

    expect(screen.getByTestId("autopilot-bpm-sync-badge").textContent).toContain(
      "132.4 BPM",
    );
    expect(screen.getByTestId("autopilot-bpm-sync-badge").textContent).toContain(
      "LOCK 72%",
    );

    const enableSyncBtn = screen.getByTestId("autopilot-enable-beat-sync-btn");
    fireEvent.click(enableSyncBtn);
    expect(useTaktStore.getState().liveAudioConfig.beat_sync_enabled).toBe(true);
    expect(screen.getByTestId("autopilot-bpm-sync-badge").textContent).toContain(
      "SYNC 72%",
    );
  });
});
