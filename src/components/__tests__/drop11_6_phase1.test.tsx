import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { computeTargetGizmoBounds, evaluateSimulationLayersToDmx } from "../../lib/mixerLogic";
import { seedTestFixturesInStore, TEST_TUBE_8SEG_ID } from "../../test/testFixtures";
import { useTaktStore } from "../../store/useTaktStore";
import { SaveLookModal } from "../SaveLookModal";
import { StudioWorkspace } from "../StudioWorkspace";

describe("Drop 11.6 Phase 1: Save Look & SceneStack (#96) + 2D Selection Default Target (#98)", () => {
  beforeEach(async () => {
    useTaktStore.getState().resetForTest();
    seedTestFixturesInStore();
    await useTaktStore
      .getState()
      .patchFixtures(TEST_TUBE_8SEG_ID, "34ch Pixel Mode", "Tube", 2, 1, 1);
  });

  it("#96 resets SaveLookModal state on reopen, preserves target_group on update, and stores per-group scale overrides", async () => {
    const store = useTaktStore.getState();
    const patch = store.showState.patch;
    expect(patch.length).toBeGreaterThanOrEqual(2);
    const fxA = patch[0]!.id;
    const fxB = patch[1]!.id;

    // Create a group for fixture A and a base scene driving all fixtures
    await useTaktStore.getState().upsertFxBlock({
      id: "blk_base_red",
      name: "Full Red",
      target_group: "all",
      duration_beats: 4,
      duration_sec: null,
      loop_block: true,
      elements: [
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
          value_end: 1,
          hex_start: "#FF0000",
          hex_end: "#FF0000",
          order: null,
        },
      ],
    });
    await useTaktStore.getState().upsertScene({
      id: "sc_base_red",
      name: "Base Red",
      bank: "Bank 1",
      target_group: "all",
      priority: 10,
      fade_in_sec: 0,
      fade_out_sec: 0,
      duration_value: 4,
      duration_unit: "beats",
      block_refs: ["blk_base_red"],
    });
    useTaktStore.setState((s) => ({
      showState: {
        ...s.showState,
        groups: [
          ...s.showState.groups,
          { id: "grp_a", name: "Group A", order: "linear", targets: [fxA] },
        ],
      },
    }));

    await useTaktStore.getState().triggerScene("sc_base_red");
    await useTaktStore.getState().setGroupDimmerOverride("grp_a", 0.45);

    const onClose = () => {};
    const { rerender } = render(<SaveLookModal open={true} onClose={onClose} />);

    // Customize name and toggle Save & Switch OFF, then close and reopen -> must reset cleanly
    const nameInput = screen.getByTestId("save-look-name-input") as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: "Stale Name" } });
    fireEvent.click(screen.getByTestId("save-look-switch-toggle"));

    rerender(<SaveLookModal open={false} onClose={onClose} />);
    rerender(<SaveLookModal open={true} onClose={onClose} />);

    const resetNameInput = screen.getByTestId("save-look-name-input") as HTMLInputElement;
    expect(resetNameInput.value).not.toBe("Stale Name");
    expect(
      screen.getByTestId("save-look-switch-toggle").getAttribute("aria-checked"),
    ).toBe("true");

    // Confirm Save Look & Switch
    fireEvent.change(resetNameInput, { target: { value: "Scaled Look" } });
    fireEvent.click(screen.getByTestId("save-look-confirm-btn"));

    await waitFor(() => {
      const sc = useTaktStore
        .getState()
        .showState.scenes.find((s) => s.name === "Scaled Look");
      expect(sc).toBeDefined();
    });

    const st = useTaktStore.getState();
    const savedScene = st.showState.scenes.find((s) => s.name === "Scaled Look")!;
    const savedBlk = st.showState.fx_library.find(
      (b) => b.id === savedScene.block_refs[0],
    )!;
    const stackEl = savedBlk.elements.find((e) => e.kind === "scene_stack");
    expect(stackEl?.kind).toBe("scene_stack");
    if (stackEl?.kind === "scene_stack") {
      const scaleOv = stackEl.inline_overrides?.find(
        (ov) => ov.kind === "static_trait" && ov.op === "scale",
      );
      expect(scaleOv?.kind).toBe("static_trait");
      if (scaleOv?.kind === "static_trait") {
        expect(scaleOv.target_group).toBe("grp_a");
        expect(scaleOv.value_start).toBeCloseTo(0.45, 3);
      }
    }

    // Evaluate live frame in TS mixerLogic: Group A scaled to ~0.45 while Fixture B stays unscaled (1.0)
    const activeTriggerT = Math.max(
      0,
      ...st.activeScenes.map((a) => a.trigger_t_sec),
    );
    const frame = evaluateSimulationLayersToDmx({
      show: st.showState,
      universes: st.showState.network_outputs.universes,
      fixtureDetailsCache: st.fixtureDetailsCache,
      liveLayers: [],
      activeScenes: st.activeScenes,
      grandMaster: 1,
      blackout: false,
      tSec: activeTriggerT + 1,
    });
    const dmx = frame.dmxByUniverse[0]!;
    const patchA = st.showState.patch.find((p) => p.id === fxA)!;
    const patchB = st.showState.patch.find((p) => p.id === fxB)!;
    // Channel 0 is Master Dimmer (255), Channel 1 is Strobe, Channel 2 is Red 1!
    const redA = dmx[patchA.address - 1 + 2]!;
    const redB = dmx[patchB.address - 1 + 2]!;
    // Scaled fixture A must have non-zero output and lower Red DMX than unscaled fixture B
    expect(redA).toBeGreaterThan(20);
    expect(redB).toBeGreaterThan(200);
    expect(redA).toBeLessThan(redB);

    // Verify update mode preserves an existing non-null target_group on the block
    act(() => {
      useTaktStore.setState((s) => ({
        showState: {
          ...s.showState,
          fx_library: s.showState.fx_library.map((b) =>
            b.id === savedBlk.id ? { ...b, target_group: "grp_a" } : b,
          ),
        },
      }));
    });
    rerender(<SaveLookModal open={false} onClose={onClose} />);
    rerender(<SaveLookModal open={true} onClose={onClose} />);
    fireEvent.click(screen.getByTestId("save-look-mode-update"));
    fireEvent.click(screen.getByTestId("save-look-confirm-btn"));

    await waitFor(() => {
      const updatedBlk = useTaktStore
        .getState()
        .showState.fx_library.find((b) => b.id === savedBlk.id);
      expect(updatedBlk?.target_group).toBe("grp_a");
    });
  });

  it("#98 defaults newly created scenes to active 2D selection, falls back to group or All, and exposes Apply Current Selection inside dropdown", async () => {
    const patch = useTaktStore.getState().showState.patch;
    const fxIds = patch.slice(0, 2).map((f) => f.id);
    expect(fxIds.length).toBeGreaterThanOrEqual(2);

    // 1. With 2D fixture selection active, new scene defaults target_group to those fixtures
    useTaktStore.setState({ selectedFixtureIds: fxIds, activeGroupFilterId: undefined });
    const scFromSel = await useTaktStore
      .getState()
      .createQuickSceneInBank("Bank 1");
    expect(scFromSel.target_group).toBe(fxIds.join(","));

    // 2. With no fixture selection but active group filter, new scene defaults to that group
    useTaktStore.setState((s) => ({
      selectedFixtureIds: [],
      selectedCellIndices: [],
      showState: {
        ...s.showState,
        groups: [
          ...s.showState.groups,
          { id: "grp_wash", name: "Washes", order: "linear", targets: [fxIds[0]!] },
        ],
      },
      activeGroupFilterId: "grp_wash",
    }));
    const scFromGrp = await useTaktStore
      .getState()
      .createQuickSceneInBank("Bank 1");
    expect(scFromGrp.target_group).toBe("grp_wash");

    // 3. With nothing selected, new scene falls back to null ("all")
    useTaktStore.setState({
      selectedFixtureIds: [],
      selectedCellIndices: [],
      activeGroupFilterId: undefined,
    });
    const scAll = await useTaktStore.getState().createQuickSceneInBank("Bank 1");
    expect(scAll.target_group).toBeNull();

    // 4. Studio Target dropdown shows "Apply Current Selection (...)" and omits separate Use Selection button
    act(() => {
      useTaktStore.setState({
        selectedSceneId: scAll.id,
        selectedFixtureIds: fxIds,
      });
    });
    render(<StudioWorkspace />);
    expect(
      screen.queryByTestId("scene-target-use-selection-btn"),
    ).not.toBeInTheDocument();
    const select = screen.getByTestId("scene-target-select") as HTMLSelectElement;
    const applyOpt = Array.from(select.options).find(
      (o) => o.value === fxIds.join(","),
    );
    expect(applyOpt?.textContent).toMatch(/^Apply Current Selection \(/);
  });

  it("#98 computeTargetGizmoBounds fits comma-separated multi-fixture target_group strings accurately", () => {
    const store = useTaktStore.getState();
    const patch = store.showState.patch;
    const fxA = patch[0]!;
    const fxB = patch[1]!;
    const bounds = computeTargetGizmoBounds({
      compiledCells: [
        { fixture_id: fxA.id, fixture_index: 0, cell_index: 0, pixel_key: "1", canvas_xy: [0.2, 0.1] },
        { fixture_id: fxB.id, fixture_index: 1, cell_index: 0, pixel_key: "1", canvas_xy: [0.2, 0.3] },
        { fixture_id: "fx_other", fixture_index: 2, cell_index: 0, pixel_key: "1", canvas_xy: [0.9, 0.9] },
      ],
      patch: [fxA, fxB],
      groups: [],
      targetGroup: `${fxA.id},${fxB.id}`,
    });
    expect(bounds.centerX).toBeCloseTo(0.2, 3);
    expect(bounds.centerY).toBeCloseTo(0.2, 3);
    expect(bounds.boxHalfY).toBeGreaterThanOrEqual(0.1);
  });
});
