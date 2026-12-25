import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { HelpTooltip } from "../HelpTooltip";
import { JitterHistogram } from "../JitterHistogram";
import { LiveControlView } from "../LiveControlView";
import { PatchView } from "../PatchView";
import { StudioWorkspace } from "../StudioWorkspace";
import { useModalA11y } from "../../lib/useModalA11y";
import { useTaktStore } from "../../store/useTaktStore";

function TestModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useModalA11y(open, onClose);
  if (!open) return null;
  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label="Test Dialog">
      <button type="button">First Btn</button>
      <button type="button">Last Btn</button>
    </div>
  );
}

describe("Drop 9.5 Phase 1 Stabilization Regressions", () => {
  beforeEach(async () => {
    useTaktStore.setState({
      activeTab: "studio",
      patchToast: null,
      selectedFixtureIds: [],
      selectedCellIndices: [],
      mappingOverlayMode: "off",
    });
    await useTaktStore.getState().loadFixtures();
    await useTaktStore.getState().loadShowSnapshot();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders severity-aware info, warning, and error global toasts in App (#25)", () => {
    render(<App />);
    act(() => {
      useTaktStore.setState({ patchToast: "Saved show successfully" });
    });
    const infoToast = screen.getByTestId("global-toast");
    expect(infoToast).toHaveAttribute("data-severity", "info");
    expect(infoToast).toHaveAttribute("role", "status");

    act(() => {
      useTaktStore.setState({ patchToast: "Autosave warning: disk almost full" });
    });
    const warnToast = screen.getByTestId("global-toast");
    expect(warnToast).toHaveAttribute("data-severity", "warning");
    expect(warnToast).toHaveAttribute("role", "alert");

    act(() => {
      useTaktStore.setState({ patchToast: "Error: invalid DMX address" });
    });
    const errToast = screen.getByTestId("global-toast");
    expect(errToast).toHaveAttribute("data-severity", "error");
    fireEvent.click(screen.getByTestId("global-toast-dismiss"));
    expect(screen.queryByTestId("global-toast")).not.toBeInTheDocument();
  });

  it("strips duplicate native title attributes inside HelpTooltip wrappers (#33)", () => {
    render(
      <HelpTooltip text="Custom rich help">
        <button type="button" title="Native duplicate title">
          Info
        </button>
      </HelpTooltip>,
    );
    const btn = screen.getByRole("button", { name: "Info" });
    expect(btn.getAttribute("title")).toBeNull();
  });

  it("GROUPS + popover opens on click and closes on Escape, outside click, and Save Group (#42.1)", async () => {
    render(<StudioWorkspace />);
    const trigger = screen.getByTestId("groups-add-popover-trigger");
    expect(screen.queryByTestId("groups-add-popover")).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(screen.getByTestId("groups-add-popover")).toBeInTheDocument();

    // Escape closes popover
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("groups-add-popover")).not.toBeInTheDocument();

    // Outside click closes popover
    fireEvent.click(trigger);
    expect(screen.getByTestId("groups-add-popover")).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId("groups-add-popover")).not.toBeInTheDocument();

    // Save Group closes popover
    fireEvent.click(trigger);
    fireEvent.change(screen.getByLabelText("Group Name"), {
      target: { value: "Front Wash" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Group/i }));
    await waitFor(() => {
      expect(screen.queryByTestId("groups-add-popover")).not.toBeInTheDocument();
    });
  });

  it("derives Studio MIDI labels from showState.midi_mappings (#27) and renders Hazer Lane selector in Live MIDI Learn", () => {
    const show = useTaktStore.getState().showState;
    const firstScene = show.scenes[0];
    expect(firstScene).toBeTruthy();

    useTaktStore.setState({
      mappingOverlayMode: "midi",
      showState: {
        ...show,
        midi_mappings: [
          {
            id: "mm_sc_test",
            channel: 0,
            kind: "note",
            number: 36,
            bank: 0,
            target: { type: "scene_trigger", scene_id: firstScene.id },
            feedback_enabled: true,
            feedback_on_value: 127,
            feedback_off_value: 0,
          },
        ],
        hazer_lanes: [
          {
            id: "hz_main",
            name: "Main Hazer",
            universe: 1,
            output_channel: 1,
            fan_channel: 2,
            max_output_dmx: 200,
            max_burst_sec: 10,
            cooldown_sec: 5,
            fixture_id: show.patch[0]?.id ?? "fx_001",
          },
        ],
      },
    });

    const { unmount } = render(<StudioWorkspace />);
    expect(screen.getAllByText(/Ch 1 Note 36 \[B1\]/i).length).toBeGreaterThan(0);
    unmount();

    render(<LiveControlView />);
    fireEvent.click(screen.getByTestId("live-subtab-midi"));
    const targetSelect = screen.getByLabelText("MIDI Learn Target");
    fireEvent.change(targetSelect, { target: { value: "hazer_burst" } });
    const hazerSelect = screen.getByTestId("midi-learn-hazer-select");
    expect(hazerSelect).toBeInTheDocument();
    expect(hazerSelect).toHaveValue("hz_main");
  });

  it("PatchView allows partial numeric drafts without mid-typing clamping and clamps on blur (#28)", () => {
    render(<PatchView />);
    const addrInput = screen.getByLabelText("Start Address") as HTMLInputElement;
    fireEvent.change(addrInput, { target: { value: "" } });
    expect(addrInput.value).toBe("");
    fireEvent.change(addrInput, { target: { value: "999" } });
    expect(addrInput.value).toBe("999");
    fireEvent.blur(addrInput);
    expect(addrInput.value).toBe("512");

    const countInput = screen.getByLabelText("Fixture Count") as HTMLInputElement;
    fireEvent.change(countInput, { target: { value: "" } });
    expect(countInput.value).toBe("");
    fireEvent.blur(countInput);
    expect(countInput.value).toBe("1");
  });

  it("JitterHistogram shows window vs lifetime dropped frames and Reset zeros baseline (#29)", () => {
    useTaktStore.setState({
      telemetry: {
        ...useTaktStore.getState().telemetry,
        droppedFrames: 5,
      },
      jitterSamplesUs: [22720, 22730, 48000, 22710],
    });
    render(<JitterHistogram />);
    expect(screen.getByTestId("jitter-dropped-readout")).toHaveTextContent(
      "1 win / 5 life (4/256)",
    );
    fireEvent.click(screen.getByTestId("jitter-stats-reset-btn"));
    expect(screen.getByTestId("jitter-dropped-readout")).toHaveTextContent(
      "1 win / 0 life (4/256)",
    );
  });

  it("useModalA11y focuses first element, traps Tab/Shift+Tab, closes on Escape, and restores focus", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <div>
        <button type="button">Launcher</button>
        <TestModal open={false} onClose={onClose} />
      </div>,
    );
    const launcher = screen.getByRole("button", { name: "Launcher" });
    launcher.focus();
    expect(document.activeElement).toBe(launcher);

    rerender(
      <div>
        <button type="button">Launcher</button>
        <TestModal open={true} onClose={onClose} />
      </div>,
    );
    const first = screen.getByRole("button", { name: "First Btn" });
    const last = screen.getByRole("button", { name: "Last Btn" });
    expect(document.activeElement).toBe(first);

    // Shift+Tab from first wraps to last
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);

    // Tab from last wraps to first
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    // Escape calls onClose
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Closing restores focus to launcher
    rerender(
      <div>
        <button type="button">Launcher</button>
        <TestModal open={false} onClose={onClose} />
      </div>,
    );
    expect(document.activeElement).toBe(launcher);
  });
});
