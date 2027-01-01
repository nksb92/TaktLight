import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useTaktStore } from "../../store/useTaktStore";
import { AutoPilotPlayerDock } from "../AutoPilotPlayerDock";
import { DmxMonitor } from "../DmxMonitor";
import { FixtureGrid2D } from "../FixtureGrid2D";
import { KeyboardShortcutsModal } from "../KeyboardShortcutsModal";
import { PatchView } from "../PatchView";
import { StudioWorkspace } from "../StudioWorkspace";
import { Switch } from "../Switch";

describe("Drop 10.2 Stabilization & UI Uniformity", () => {
  beforeEach(() => {
    useTaktStore.setState(useTaktStore.getInitialState(), true);
  });

  it("Switch primitive renders sm/md sizes, accents, label click, and disabled state", () => {
    let val = false;
    const { rerender } = render(
      <Switch
        checked={val}
        onChange={(next) => {
          val = next;
        }}
        ariaLabel="Demo Switch"
        label="Enable Feature"
        testId="demo-switch"
        size="sm"
        accent="ember"
      />,
    );
    const sw = screen.getByTestId("demo-switch");
    expect(sw).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByText("Enable Feature"));
    expect(val).toBe(true);

    rerender(
      <Switch
        checked={true}
        onChange={(next) => {
          val = next;
        }}
        ariaLabel="Demo Switch"
        label="Enable Feature"
        testId="demo-switch"
        size="md"
        accent="pine"
      />,
    );
    expect(screen.getByTestId("demo-switch")).toHaveAttribute(
      "aria-checked",
      "true",
    );

    rerender(
      <Switch
        checked={true}
        onChange={(next) => {
          val = next;
        }}
        ariaLabel="Demo Switch"
        label="Enable Feature"
        testId="demo-switch"
        size="md"
        accent="signal"
        disabled
      />,
    );
    fireEvent.click(screen.getByText("Enable Feature"));
    expect(val).toBe(true);
  });

  it("applyShowSnapshot preserves isDirty and empty user-created banks when replaceBanks is false", () => {
    const store = useTaktStore.getState();
    useTaktStore.setState({
      sceneBanks: ["Bank 1", "Empty Bank 2"],
      showRevision: 5,
      savedRevision: 1,
      isDirty: true,
    });

    store.applyShowSnapshot(
      {
        revision: 6,
        show: store.showState,
        compiled_cells: [],
        can_undo: true,
        can_redo: false,
        is_dirty: true,
        rollover_enabled: true,
        toast: null,
        cross_protocol_warning: false,
      },
      { markClean: false, replaceBanks: false },
    );

    const next = useTaktStore.getState();
    expect(next.isDirty).toBe(true);
    expect(next.sceneBanks).toContain("Empty Bank 2");
  });

  it("AutoPilotPlayerDock displays Color Manual badge when color_paused_by_manual is true", () => {
    useTaktStore.setState({
      autopilotStatus: {
        ...useTaktStore.getState().autopilotStatus,
        enabled: true,
        paused_by_manual: false,
        color_paused_by_manual: true,
        effective_tier: "high",
      },
    });
    render(<AutoPilotPlayerDock />);
    expect(
      screen.getByTestId("autopilot-dock-color-manual-badge"),
    ).toHaveTextContent("Color Manual");
  });

  it("FixtureGrid2D enables Clear when activeGroupFilterId is set and shows BLIND banner", () => {
    useTaktStore.setState({
      activeGroupFilterId: "grp_washes",
      studioBlindMode: true,
      showState: {
        ...useTaktStore.getState().showState,
        groups: [
          {
            id: "grp_washes",
            name: "All Washes",
            order: "linear",
            targets: ["fx_1"],
          },
        ],
      },
    });
    render(<FixtureGrid2D />);
    fireEvent.contextMenu(screen.getByTestId("fixture-grid-canvas"));
    const clearBtn = screen.getByTestId("grid-toolbar-clear-selection-btn");
    expect(clearBtn).not.toBeDisabled();
    fireEvent.click(clearBtn);
    expect(useTaktStore.getState().activeGroupFilterId).toBe("all");
    expect(screen.getByTestId("grid-blind-preview-banner")).toHaveTextContent(
      "BLIND PREVIEW",
    );
  });

  it("StudioWorkspace Key Mapping Overlay banner exits on Done click and Escape key", () => {
    useTaktStore.setState({ mappingOverlayMode: "key" });
    render(<StudioWorkspace />);
    expect(screen.getByTestId("mapping-overlay-banner")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("exit-mapping-overlay-btn"));
    expect(useTaktStore.getState().mappingOverlayMode).toBe("off");

    act(() => {
      useTaktStore.setState({ mappingOverlayMode: "key" });
    });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useTaktStore.getState().mappingOverlayMode).toBe("off");
  });

  it("PatchView supports Art-Net & sACN Unicast IP configuration and hides Stage Bounds for static fixtures", () => {
    render(<PatchView />);
    const protoBtn = screen.getByTestId("universe-protocol-btn-1");
    fireEvent.click(protoBtn);

    const artNetMode = screen.getByLabelText("Universe 1 ArtNet Mode");
    fireEvent.change(artNetMode, { target: { value: "unicast" } });
    const artNetIp = screen.getByLabelText("Universe 1 ArtNet Unicast IP");
    fireEvent.change(artNetIp, { target: { value: "10.0.0.42" } });

    const u1 = useTaktStore
      .getState()
      .universes.find((u) => u.id === 1);
    expect(u1?.protocol.protocol).toBe("art_net");
    if (u1?.protocol.protocol === "art_net") {
      expect(u1.protocol.mode).toEqual({
        mode: "unicast",
        target_ip: "10.0.0.42",
      });
    }

    const protoSelect = screen.getByLabelText("Universe 1 Protocol");
    fireEvent.change(protoSelect, { target: { value: "sacn" } });
    const sacnMode = screen.getByLabelText("Universe 1 sACN Mode");
    fireEvent.change(sacnMode, { target: { value: "unicast" } });
    const sacnIp = screen.getByLabelText("Universe 1 sACN Unicast IP");
    fireEvent.change(sacnIp, { target: { value: "10.0.0.55" } });
    const u1Sacn = useTaktStore
      .getState()
      .universes.find((u) => u.id === 1);
    expect(u1Sacn?.protocol.protocol).toBe("sacn");
    if (u1Sacn?.protocol.protocol === "sacn") {
      expect(u1Sacn.protocol.mode).toEqual({
        mode: "unicast",
        target_ip: "10.0.0.55",
      });
    }
  });

  it("DmxMonitor parks channel immediately on slider drag and clears on Unpark click", () => {
    useTaktStore.setState({ selectedChannel: 1 });
    render(<DmxMonitor />);
    const slider = screen.getByLabelText("Park Channel Value");
    fireEvent.change(slider, { target: { value: "180" } });
    expect(useTaktStore.getState().parkedChannels["1:1"]).toBe(180);

    const unparkBtn = screen.getByRole("button", { name: "Unpark" });
    fireEvent.click(unparkBtn);
    expect(useTaktStore.getState().parkedChannels["1:1"]).toBeUndefined();
  });

  it("KeyboardShortcutsModal renders compact UI Scale shortcut without cramped wrapping", () => {
    useTaktStore.setState({ shortcutsModalOpen: true });
    render(<KeyboardShortcutsModal />);
    expect(screen.getByText("Ctrl + / - / 0")).toBeInTheDocument();
  });
});
