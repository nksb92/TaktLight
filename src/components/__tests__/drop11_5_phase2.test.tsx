import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { SceneAndFxManager } from "../SceneAndFxManager";
import { useTaktStore } from "../../store/useTaktStore";

describe("Drop 11.5 Phase 2 — AudioMeter & Step Phaser Studio UI", () => {
  beforeEach(async () => {
    await act(async () => {
      await useTaktStore.getState().newProject();
    });
  });

  it("creates and configures AudioMeter FX across sources and color modes", async () => {
    render(<SceneAndFxManager />);

    await act(async () => {
      fireEvent.click(screen.getByTestId("quick-add-scene-Bank 1"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-audio_meter"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("audio-meter-fx-inspector")).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByTestId("audio-meter-source-select"), {
        target: { value: "spectrum" },
      });
      fireEvent.change(screen.getByTestId("audio-meter-color-mode-select"), {
        target: { value: "single_color" },
      });
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.change(screen.getByTestId("audio-meter-single-color-input"), {
        target: { value: "#ff0088" },
      });
      fireEvent.change(screen.getByTestId("audio-meter-color-mode-select"), {
        target: { value: "palette" },
      });
      fireEvent.change(screen.getByLabelText("Audio Meter Sensitivity"), {
        target: { value: "1.8" },
      });
      fireEvent.click(screen.getByTestId("audio-meter-peak-hold-toggle"));
      fireEvent.click(screen.getByTestId("audio-meter-studio-preview-toggle"));
      fireEvent.change(screen.getByTestId("audio-meter-order-select"), {
        target: { value: "mirror" },
      });
      await Promise.resolve();
    });

    const st = useTaktStore.getState();
    const selScene = st.showState.scenes.find((s) => s.id === st.selectedSceneId);
    const blk = st.showState.fx_library.find(
      (b) => b.id === selScene?.block_refs[0],
    );
    const el = blk?.elements.find((e) => e.kind === "audio_meter");
    expect(el).toBeDefined();
    expect(el?.kind === "audio_meter" ? el.source : null).toBe("spectrum");
    expect(el?.kind === "audio_meter" ? el.order : null).toBe("mirror");
  });

  it("creates and edits Multi-Attribute Step Phaser steps, attributes, and var:main/var:accent", async () => {
    render(<SceneAndFxManager />);

    await act(async () => {
      fireEvent.click(screen.getByTestId("quick-add-scene-Bank 1"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-step_phaser"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("step-phaser-fx-inspector")).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByLabelText("Step Phaser Rate Beats"), {
        target: { value: "8" },
      });
      fireEvent.change(screen.getByLabelText("Step Phaser Phase Spread"), {
        target: { value: "180" },
      });
      fireEvent.change(screen.getByTestId("step-phaser-order-select"), {
        target: { value: "center_out" },
      });
      fireEvent.click(screen.getByTestId("step-phaser-add-step-btn"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("step-phaser-tab-2")).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByTestId("step-phaser-transition-select"), {
        target: { value: "snap" },
      });
      fireEvent.change(screen.getByLabelText("Phaser Step Width"), {
        target: { value: "2" },
      });
      fireEvent.change(screen.getByLabelText("Phaser Step Hold Pct"), {
        target: { value: "25" },
      });
      fireEvent.click(screen.getByTestId("step-phaser-color-var-accent"));
      fireEvent.click(screen.getByTestId("step-phaser-pos-toggle"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Phaser Step Pan"), {
        target: { value: "75" },
      });
      fireEvent.change(screen.getByLabelText("Phaser Step Tilt"), {
        target: { value: "30" },
      });
      fireEvent.click(screen.getByTestId("step-phaser-remove-step-btn"));
      await Promise.resolve();
    });

    const st = useTaktStore.getState();
    const selScene = st.showState.scenes.find((s) => s.id === st.selectedSceneId);
    const blk = st.showState.fx_library.find(
      (b) => b.id === selScene?.block_refs[0],
    );
    const el = blk?.elements.find((e) => e.kind === "step_phaser");
    expect(el).toBeDefined();
    expect(el?.kind === "step_phaser" ? el.steps.length : 0).toBe(2);
  });
});
