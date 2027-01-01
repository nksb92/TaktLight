import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { PalettesAndControls } from "../PalettesAndControls";
import { SceneAndFxManager } from "../SceneAndFxManager";
import { useTaktStore } from "../../store/useTaktStore";
import { seedTestFixturesInStore } from "../../test/testFixtures";

describe("Drop 11.5 Phase 1 — Studio FX Pack UI & Static Shutter Dock", () => {
  beforeEach(async () => {
    await act(async () => {
      await useTaktStore.getState().newProject();
    });
  });

  it("auto-hides hardware SHUTTER strip when no fixture has ShutterStrobe and limits it to Open/Closed", async () => {
    await act(async () => {
      await useTaktStore.getState().createQuickSceneInBank("Bank 1");
    });
    const { rerender } = render(<PalettesAndControls />);
    expect(screen.queryByTestId("trait-tab-beam")).not.toBeInTheDocument();
    // Hidden by default when no patched fixture exposes a shutter_strobe channel
    expect(screen.queryByTestId("scene-shutter-strip")).not.toBeInTheDocument();

    // Patch a real test fixture that has a hardware shutter_strobe channel
    await act(async () => {
      seedTestFixturesInStore();
      await useTaktStore.getState().loadFixtures();
      const summary = useTaktStore.getState().fixtureSummaries[0]!;
      await useTaktStore
        .getState()
        .patchFixtures(summary.id, summary.modes[0].name, "Spot", 1, 1, 1);
    });
    rerender(<PalettesAndControls />);

    expect(screen.getByTestId("scene-shutter-strip")).toBeInTheDocument();
    expect(screen.getByTestId("scene-shutter-mode-open")).toBeInTheDocument();
    expect(screen.getByTestId("scene-shutter-mode-closed")).toBeInTheDocument();
    expect(screen.queryByTestId("scene-shutter-mode-strobe_hz")).not.toBeInTheDocument();
    expect(screen.queryByTestId("scene-shutter-mode-random_strobe")).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId("scene-shutter-mode-closed"));
    });

    await waitFor(() => {
      const st = useTaktStore.getState();
      const selScene = st.showState.scenes.find((s) => s.id === st.selectedSceneId);
      const blk = st.showState.fx_library.find(
        (b) => b.id === selScene?.block_refs[0],
      );
      const shutterEl = blk?.elements.find(
        (e) => e.kind === "static_trait" && e.trait === "shutter",
      );
      expect(shutterEl).toBeDefined();
      expect(shutterEl?.kind === "static_trait" ? shutterEl.shutter_mode : null).toBe(
        "closed",
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId("toggle-scene-controls-shutter"));
    });
    await waitFor(() => {
      const st = useTaktStore.getState();
      const selScene = st.showState.scenes.find((s) => s.id === st.selectedSceneId);
      const blkAfter = st.showState.fx_library.find(
        (b) => b.id === selScene?.block_refs[0],
      );
      expect(
        blkAfter?.elements.some(
          (e) => e.kind === "static_trait" && e.trait === "shutter",
        ),
      ).toBe(false);
    });

    // Toggling shutter back ON defaults to "open"
    await act(async () => {
      fireEvent.click(screen.getByTestId("toggle-scene-controls-shutter"));
    });
    await waitFor(() => {
      const st = useTaktStore.getState();
      const selScene = st.showState.scenes.find((s) => s.id === st.selectedSceneId);
      const blkOpen = st.showState.fx_library.find(
        (b) => b.id === selScene?.block_refs[0],
      );
      const shutterOpen = blkOpen?.elements.find(
        (e) => e.kind === "static_trait" && e.trait === "shutter",
      );
      expect(shutterOpen?.kind === "static_trait" ? shutterOpen.shutter_mode : null).toBe(
        "open",
      );
    });
  });

  it("removes FX layer and clears FX modulated badge when clicking the X remove button", async () => {
    render(
      <>
        <SceneAndFxManager />
        <PalettesAndControls />
      </>,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("quick-add-scene-Bank 1"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-strobe"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("fx-modulated-badge-dimmer")).toBeInTheDocument();

    fireEvent.contextMenu(screen.getByTestId("fx-stack-tab-0"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("toggle-fx-picker-btn"));
      await Promise.resolve();
    });

    expect(screen.queryByTestId("fx-modulated-badge-dimmer")).not.toBeInTheDocument();
    const st = useTaktStore.getState();
    const selScene = st.showState.scenes.find((s) => s.id === st.selectedSceneId);
    const blk = st.showState.fx_library.find(
      (b) => b.id === selScene?.block_refs[0],
    );
    expect(blk?.elements.some((e) => e.kind === "strobe")).toBe(false);
  });

  it("creates and edits Strobe FX, StepChase Multi-Color/Random/Comet, and Curve1D ExpDecay", async () => {
    render(<SceneAndFxManager />);

    await act(async () => {
      fireEvent.click(screen.getByTestId("quick-add-scene-Bank 1"));
      await Promise.resolve();
    });

    // Pick STROBE tile from FX Picker
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-strobe"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("strobe-fx-inspector")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId("strobe-mode-async_random"));
      fireEvent.change(screen.getByLabelText("Strobe Rate Hz"), {
        target: { value: "15" },
      });
      await Promise.resolve();
    });
    expect(screen.getByTestId("strobe-snapped-hz-hint")).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByLabelText("Strobe Duty Pct"), {
        target: { value: "40" },
      });
      fireEvent.change(screen.getByLabelText("Strobe Amplitude Pct"), {
        target: { value: "80" },
      });
      fireEvent.click(screen.getByTestId("strobe-hardware-toggle"));
      fireEvent.change(screen.getByTestId("strobe-flash-color-input"), {
        target: { value: "#00ffff" },
      });
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("strobe-clear-flash-color-btn"));
      await Promise.resolve();
    });

    const st = useTaktStore.getState();
    const selScene = st.showState.scenes.find((s) => s.id === st.selectedSceneId);
    const blk = st.showState.fx_library.find(
      (b) => b.id === selScene?.block_refs[0],
    );
    expect(blk?.elements.some((e) => e.kind === "strobe")).toBe(true);

    // Create another scene for StepChase Multi-Color + Random + Comet
    await act(async () => {
      fireEvent.click(screen.getByTestId("quick-add-scene-Bank 1"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-chaser_fx"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("step-chase-color-mode-toggle"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("step-chase-add-color-btn"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("step-chase-color-mode-select")).toBeInTheDocument();
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Chase Color 1"), {
        target: { value: "#ff00ff" },
      });
      fireEvent.change(screen.getByTestId("step-chase-color-mode-select"), {
        target: { value: "random_fixture" },
      });
      fireEvent.click(screen.getByLabelText("Remove Chase Color 1"));
      fireEvent.change(screen.getByLabelText("Effect Run Order"), {
        target: { value: "random" },
      });
      await Promise.resolve();
    });

    // Create a Curve1D scene and test ExpDecay waveform + Decay slider
    await act(async () => {
      fireEvent.click(screen.getByTestId("quick-add-scene-Bank 1"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-mappings"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-mode-1d-btn"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText("FX Waveform"), {
        target: { value: "exp_decay" },
      });
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Curve Exp Decay Steepness Pct"), {
        target: { value: "40" },
      });
      await Promise.resolve();
    });
  });
});
