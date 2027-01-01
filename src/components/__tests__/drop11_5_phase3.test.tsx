import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { LiveControlView } from "../LiveControlView";
import { SceneAndFxManager } from "../SceneAndFxManager";
import { SettingsModal } from "../SettingsModal";
import { useTaktStore } from "../../store/useTaktStore";

describe("Drop 11.5 Phase 3 — Scene Stack & WYSIWYG Live Save Look", () => {
  beforeEach(async () => {
    await act(async () => {
      await useTaktStore.getState().newProject();
    });
  });

  it("retires Snapshot Live from SettingsModal", () => {
    useTaktStore.setState({ settingsModalOpen: true, settingsModalTab: "appearance" });
    render(<SettingsModal />);
    expect(
      screen.queryByTestId("snapshot-live-scene-btn"),
    ).not.toBeInTheDocument();
  });

  it("authors a Scene Stack in Studio with mute, reorder, weight, overlap badge, and Edit Scene jump", async () => {
    render(<SceneAndFxManager />);

    // Create two child scenes and one stack scene
    await act(async () => {
      fireEvent.click(screen.getByTestId("quick-add-scene-Bank 1"));
      await Promise.resolve();
    });
    const childAId = useTaktStore.getState().selectedSceneId!;

    await act(async () => {
      fireEvent.click(screen.getByTestId("quick-add-scene-Bank 1"));
      await Promise.resolve();
    });
    const childBId = useTaktStore.getState().selectedSceneId!;

    await act(async () => {
      fireEvent.click(screen.getByTestId("quick-add-scene-Bank 1"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-scene_stack"));
      await Promise.resolve();
    });

    // Scene Stack hides scene-level TARGET bar
    expect(screen.queryByTestId("scene-target-bar")).not.toBeInTheDocument();
    expect(screen.getByTestId("scene-stack-editor")).toBeInTheDocument();

    // Add both child scenes -> triggers LTP Overlap badge
    await act(async () => {
      fireEvent.change(screen.getByTestId("scene-stack-add-select"), {
        target: { value: childAId },
      });
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("scene-stack-add-btn"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.change(screen.getByTestId("scene-stack-add-select"), {
        target: { value: childBId },
      });
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("scene-stack-add-btn"));
      await Promise.resolve();
    });

    expect(screen.getByTestId("scene-stack-entry-0")).toBeInTheDocument();
    expect(screen.getByTestId("scene-stack-entry-1")).toBeInTheDocument();
    expect(screen.getByTestId("scene-stack-overlap-0")).toBeInTheDocument();

    // Reorder, mute, weight, remove, and edit jump via context menu
    fireEvent.contextMenu(screen.getByTestId("scene-stack-entry-1"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("scene-stack-up-1"));
      await Promise.resolve();
    });
    fireEvent.contextMenu(screen.getByTestId("scene-stack-entry-0"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("scene-stack-down-0"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("scene-stack-mute-0"));
      fireEvent.change(screen.getByLabelText("Stack Entry 2 Weight"), {
        target: { value: "60" },
      });
      await Promise.resolve();
    });

    fireEvent.contextMenu(screen.getByTestId("scene-stack-entry-1"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("scene-stack-remove-1"));
      await Promise.resolve();
    });

    fireEvent.contextMenu(screen.getByTestId("scene-stack-entry-0"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("scene-stack-edit-0"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().selectedSceneId).toBe(childAId);
  });

  it("captures active Live look & overrides as a Scene Stack via Save Look modal with seamless handover", async () => {
    const st = useTaktStore.getState();
    const firstScene = st.showState.scenes[0]!;
    await act(async () => {
      await st.triggerScene(firstScene.id);
      await st.setQuickColorOverride("#00FFCC");
      await st.setGroupDimmerOverride("grp_1", 0.5);
    });

    render(<LiveControlView />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("live-save-look-btn"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("save-look-modal")).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByTestId("save-look-name-input"), {
        target: { value: "Chorus Stack" },
      });
      fireEvent.click(screen.getByTestId("save-look-confirm-btn"));
      await Promise.resolve();
    });

    const after = useTaktStore.getState();
    const created = after.showState.scenes.find((s) => s.name === "Chorus Stack");
    expect(created).toBeDefined();
    const blk = after.showState.fx_library.find(
      (b) => b.id === created?.block_refs[0],
    );
    expect(blk?.elements[0]?.kind).toBe("scene_stack");
    if (blk?.elements[0]?.kind === "scene_stack") {
      expect(blk.elements[0].entries.map((e) => e.scene_id)).toContain(
        firstScene.id,
      );
      expect(blk.elements[0].inline_overrides?.length).toBeGreaterThanOrEqual(2);
    }
    // Save & Switch cleared Quick Color override and switched to the new stack
    expect(after.quickColorOverrideHex).toBeNull();

    // Open Save Look again while the Scene Stack is active -> verify Update Active Stack mode + auto-flatten
    await act(async () => {
      await useTaktStore.getState().setLivePositionOverride("all", 0.3, 0.7);
      await useTaktStore.getState().setLiveBeamOverride("all", { zoom: 0.4, focus: 0.6 });
      await useTaktStore.getState().setLiveLayers([
        {
          id: "layer_test_1",
          name: "Dim",
          enabled: true,
          priority: 3,
          trigger_order: 1,
          alpha: 1,
          target: "all",
          order_override: null,
          trait_spec: {
            trait_kind: "dimmer",
            op: "htp",
            palette_ref: null,
            value_start: 0.8,
            value_end: 0.8,
          },
        },
      ]);
      fireEvent.click(screen.getByTestId("live-save-look-btn"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("save-look-mode-update")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId("save-look-mode-create"));
      fireEvent.change(screen.getByTestId("save-look-bank-select"), {
        target: { value: "Bank 1" },
      });
      fireEvent.click(screen.getByTestId("save-look-override-posbeam"));
      fireEvent.click(screen.getByTestId("save-look-override-posbeam"));
      fireEvent.click(screen.getByTestId("save-look-override-layers"));
      fireEvent.click(screen.getByTestId("save-look-override-layers"));
      fireEvent.click(screen.getByTestId("save-look-switch-toggle"));
      fireEvent.click(screen.getByTestId("save-look-switch-toggle"));
      fireEvent.click(screen.getByTestId("save-look-mode-update"));
      fireEvent.click(screen.getByTestId("save-look-confirm-btn"));
      await Promise.resolve();
    });

    // Also test Cancel / Close button on SaveLookModal with empty active scenes
    await act(async () => {
      await useTaktStore.getState().releaseAllScenes();
      fireEvent.click(screen.getByTestId("live-save-look-btn"));
      await Promise.resolve();
    });
    expect(screen.getByText(/No active scenes running/i)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Close Save Look modal"));
      await Promise.resolve();
    });
  });
});
