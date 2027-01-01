import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { evaluateSimulationLayersToDmx } from "../../lib/mixerLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { seedTestFixturesInStore, TEST_TUBE_8SEG_ID } from "../../test/testFixtures";
import { SaveLookModal } from "../SaveLookModal";
import { StudioWorkspace } from "../StudioWorkspace";

describe("Scene & FX Bug-Hunt Regressions", () => {
  beforeEach(async () => {
    useTaktStore.getState().resetForTest();
    seedTestFixturesInStore();
    await useTaktStore
      .getState()
      .patchFixtures(TEST_TUBE_8SEG_ID, "34ch Pixel Mode", "Tube", 2, 1, 1);
  });

  it("Bug 2: AudioMeter Color Mode = Palette preserves palette_ref when edited in SceneAndFxManager", async () => {
    render(<StudioWorkspace />);

    await act(async () => {
      fireEvent.click(screen.getByTestId("quick-add-scene-Bank 1"));
      await Promise.resolve();
    });
    const scenes = useTaktStore.getState().showState.scenes;
    const sc = scenes[scenes.length - 1]!;
    fireEvent.click(screen.getByTestId(`scene-play-zone-${sc.id}`));

    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-audio_meter"));
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent.change(screen.getByTestId("audio-meter-color-mode-select"), {
        target: { value: "palette" },
      });
      await Promise.resolve();
    });

    const palSelect = screen.getByLabelText("Audio Meter Palette") as HTMLSelectElement;
    const targetPalId = useTaktStore.getState().showState.color_palettes[1]!.id;
    await act(async () => {
      fireEvent.change(palSelect, { target: { value: targetPalId } });
      await Promise.resolve();
    });

    const updatedScene = useTaktStore.getState().showState.scenes.find((s) => s.id === sc.id)!;
    const blk = useTaktStore
      .getState()
      .showState.fx_library.find((b) => b.id === updatedScene.block_refs[0])!;
    const audioEl = blk.elements.find((e) => e.kind === "audio_meter");
    expect(audioEl?.kind).toBe("audio_meter");
    if (audioEl?.kind === "audio_meter") {
      expect(audioEl.color_mode).toBe("palette");
      expect(audioEl.palette_ref).toBe(targetPalId);
    }
  });

  it("Bug 3: Web Simulation exportShowXml / importShowXml round-trips StaticTrait hex_start, hex_end, shutter_mode, and target_group", async () => {
    const fxA = useTaktStore.getState().showState.patch[0]!.id;
    await useTaktStore.getState().upsertGroup({
      id: "grp_front",
      name: "Front",
      order: "linear",
      targets: [fxA],
    });
    await useTaktStore.getState().upsertFxBlock({
      id: "blk_static_look",
      name: "Static Look",
      target_group: "all",
      duration_beats: 4,
      loop_block: true,
      elements: [
        {
          kind: "static_trait",
          trait: "color",
          op: "ltp",
          target_group: "grp_front",
          palette_ref: null,
          value_start: 0,
          value_end: 0,
          hex_start: "#FF00AA",
          hex_end: "#00EEFF",
          order: null,
        },
        {
          kind: "static_trait",
          trait: "shutter",
          op: "ltp",
          palette_ref: null,
          value_start: null,
          value_end: null,
          shutter_mode: "closed",
          order: null,
        },
      ],
    });
    await useTaktStore.getState().upsertScene({
      id: "sc_static_look",
      name: "Static Look",
      bank: "Bank 1",
      target_group: "all",
      priority: 10,
      fade_in_sec: 0,
      fade_out_sec: 0,
      block_refs: ["blk_static_look"],
    });

    const xml = await useTaktStore.getState().exportShowXml();
    await useTaktStore.getState().importShowXml(xml);

    const reimportedBlk = useTaktStore
      .getState()
      .showState.fx_library.find((b) => b.id === "blk_static_look")!;
    const colorEl = reimportedBlk.elements[0]!;
    const shutterEl = reimportedBlk.elements[1]!;
    expect(colorEl.kind).toBe("static_trait");
    if (colorEl.kind === "static_trait") {
      expect(colorEl.hex_start).toBe("#FF00AA");
      expect(colorEl.hex_end).toBe("#00EEFF");
      expect(colorEl.target_group).toBe("grp_front");
    }
    if (shutterEl.kind === "static_trait") {
      expect(shutterEl.shutter_mode).toBe("closed");
    }
  });

  it("Bug 7: Clicking Studio BLIND button previews selected scene locally on 2D grid without changing live DMX", async () => {
    await useTaktStore.getState().upsertFxBlock({
      id: "blk_blind_green",
      name: "Blind Green",
      target_group: "all",
      duration_beats: 4,
      loop_block: true,
      elements: [
        {
          kind: "static_trait",
          trait: "master_dimmer",
          op: "ltp",
          palette_ref: null,
          value_start: 1,
          value_end: 1,
          order: null,
        },
        {
          kind: "static_trait",
          trait: "dimmer",
          op: "htp",
          palette_ref: null,
          value_start: 1,
          value_end: 1,
          order: null,
        },
        {
          kind: "static_trait",
          trait: "color",
          op: "ltp",
          palette_ref: null,
          value_start: 0,
          value_end: 0,
          hex_start: "#00FF00",
          hex_end: "#00FF00",
          order: null,
        },
      ],
    });
    await useTaktStore.getState().upsertScene({
      id: "sc_blind_green",
      name: "Blind Green",
      bank: "Bank 1",
      target_group: "all",
      priority: 10,
      fade_in_sec: 0,
      fade_out_sec: 0,
      block_refs: ["blk_blind_green"],
    });

    render(<StudioWorkspace />);
    fireEvent.click(screen.getByTestId("studio-blind-mode-btn"));
    expect(screen.getByTestId("grid-blind-preview-banner")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("scene-play-zone-sc_blind_green"));

    const st = useTaktStore.getState();
    expect(st.dmxByUniverse[1]![0]).toBe(0);
    expect(st.cellPreviewRgbd[1]).toBeGreaterThan(200);
  });

  it("Bug 8a: SaveLookModal captures Gobo/Prism/Iris/Frost beam overrides instead of dropping and wiping them on Save & Switch", async () => {
    await useTaktStore.getState().setLiveBeamOverride("all", {
      gobo_slot: 3,
      prism: 1.0,
      iris: 0.4,
      frost: 0.75,
    });

    render(<SaveLookModal open={true} onClose={() => {}} />);
    const confirmBtn = screen.getByTestId("save-look-confirm-btn");
    expect(confirmBtn).not.toBeDisabled();
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(
        useTaktStore.getState().showState.scenes.some((s) => s.id.startsWith("sc_stack_")),
      ).toBe(true);
    });

    const st = useTaktStore.getState();
    const stackScene = st.showState.scenes.find((s) => s.id.startsWith("sc_stack_"))!;
    const stackBlk = st.showState.fx_library.find((b) => b.id === stackScene.block_refs[0])!;
    const stackEl = stackBlk.elements.find((e) => e.kind === "scene_stack")!;
    expect(stackEl.kind).toBe("scene_stack");
    if (stackEl.kind === "scene_stack") {
      const traits = (stackEl.inline_overrides ?? []).map((o) =>
        "trait" in o ? o.trait : o.kind,
      );
      expect(traits).toEqual(expect.arrayContaining(["gobo_slot", "prism", "iris", "frost"]));
    }
  });

  it("Bug 8b: Web Simulation evaluateSimulationLayersToDmx evaluates StaticTrait position/zoom/focus as Pan/Tilt/Beam rather than cell dimmer", () => {
    const st = useTaktStore.getState();
    const show = {
      ...st.showState,
      fx_library: [
        ...st.showState.fx_library,
        {
          id: "blk_pos_only",
          name: "Pos Only",
          target_group: "all",
          duration_beats: 4,
          loop_block: true,
          elements: [
            {
              kind: "static_trait" as const,
              trait: "position",
              op: "ltp" as const,
              palette_ref: null,
              value_start: 0.8,
              value_end: 0.8,
              order: null,
            },
            {
              kind: "static_trait" as const,
              trait: "color",
              op: "ltp" as const,
              palette_ref: null,
              value_start: 0,
              value_end: 0,
              hex_start: "#FF0000",
              hex_end: "#FF0000",
              order: null,
            },
          ],
        },
      ],
      scenes: [
        ...st.showState.scenes,
        {
          id: "sc_pos_only",
          name: "Pos Only",
          bank: "Bank 1",
          target_group: "all",
          priority: 10,
          fade_in_sec: 0,
          fade_out_sec: 0,
          block_refs: ["blk_pos_only"],
        },
      ],
    };
    const out = evaluateSimulationLayersToDmx({
      show,
      universes: show.network_outputs.universes,
      fixtureDetailsCache: st.fixtureDetailsCache,
      liveLayers: [],
      activeScenes: [
        {
          scene_id: "sc_pos_only",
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
      grandMaster: 1,
      blackout: false,
      tSec: 0.5,
    });
    expect(out.dmxByUniverse[0]![0]).toBe(0);
    expect(out.dmxByUniverse[0]![2]).toBe(0);
  });

  it("Bug 9: Deleting a running Timeline Super-Scene stops timelinePlaying and removes it from activeScenes", async () => {
    const tlScene = await useTaktStore
      .getState()
      .createTimelineSceneInBank("Bank 1", "My Song");
    await useTaktStore.getState().triggerScene(tlScene.id, 0);
    expect(useTaktStore.getState().timelinePlaying).toBe(true);
    expect(useTaktStore.getState().activeTimelineId).toBe(tlScene.timeline_ref);

    await useTaktStore.getState().deleteScene(tlScene.id);

    expect(useTaktStore.getState().activeScenes.some((a) => a.scene_id === tlScene.id)).toBe(
      false,
    );
    expect(useTaktStore.getState().timelinePlaying).toBe(false);
  });

  it("Bug 10: captureLiveSnapshotToScene preserves inline Color layer hex_start/hex_end, target_group, and shutter layers", async () => {
    const fxA = useTaktStore.getState().showState.patch[0]!.id;
    await useTaktStore.getState().setLiveLayers([
      {
        id: "l_col",
        name: "Inline Red",
        enabled: true,
        priority: 1,
        trigger_order: 1,
        alpha: 1,
        target: fxA,
        order_override: null,
        trait_spec: {
          trait_kind: "color",
          op: "ltp",
          palette_ref: null,
          hex_start: "#FF0000",
          hex_end: "#FF5500",
        },
      },
      {
        id: "l_shut",
        name: "Closed Shutter",
        enabled: true,
        priority: 2,
        trigger_order: 2,
        alpha: 1,
        target: fxA,
        order_override: null,
        trait_spec: {
          trait_kind: "shutter",
          state: { kind: "closed" },
        },
      },
    ]);

    const snapScene = await useTaktStore
      .getState()
      .captureLiveSnapshotToScene("Captured Red", "Bank 1");
    const blk = useTaktStore
      .getState()
      .showState.fx_library.find((b) => b.id === snapScene.block_refs[0])!;
    const colEl = blk.elements.find((e) => e.kind === "static_trait" && e.trait === "color");
    expect(colEl?.kind).toBe("static_trait");
    if (colEl?.kind === "static_trait") {
      expect(colEl.hex_start).toBe("#FF0000");
      expect(colEl.hex_end).toBe("#FF5500");
      expect(colEl.target_group).toBe(fxA);
    }
    const shutEl = blk.elements.find((e) => e.kind === "static_trait" && e.trait === "shutter");
    expect(shutEl?.kind).toBe("static_trait");
    if (shutEl?.kind === "static_trait") {
      expect(shutEl.shutter_mode).toBe("closed");
      expect(shutEl.target_group).toBe(fxA);
    }
  });

  it("Bug 11: SceneAndFxManager does not misclassify static_trait position/zoom elements as procedural WAVE CURVE / DIMMER tabs", async () => {
    await useTaktStore.getState().upsertFxBlock({
      id: "blk_static_pos",
      name: "Static Position",
      target_group: "all",
      duration_beats: 4,
      loop_block: true,
      elements: [
        {
          kind: "static_trait",
          trait: "position",
          op: "ltp",
          palette_ref: null,
          value_start: 0.25,
          value_end: 0.75,
          order: null,
        },
      ],
    });
    await useTaktStore.getState().upsertScene({
      id: "sc_static_pos",
      name: "Static Position",
      bank: "Bank 1",
      target_group: "all",
      priority: 10,
      fade_in_sec: 0,
      fade_out_sec: 0,
      block_refs: ["blk_static_pos"],
    });

    render(<StudioWorkspace />);
    fireEvent.click(screen.getByTestId("scene-play-zone-sc_static_pos"));

    expect(screen.queryByTestId("fx-submenu-header-curve_fx")).not.toBeInTheDocument();
  });
});
