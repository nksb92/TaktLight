import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../../App";
import { HelpTooltip } from "../HelpTooltip";
import { SettingsModal } from "../SettingsModal";
import { clampUiScalePct, useTaktStore } from "../../store/useTaktStore";

describe("Drop 9.5 Phase 2 — Unified Settings Modal, UI Scale & Tooltips", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useTaktStore.setState({
      settingsModalOpen: false,
      settingsModalTab: "appearance",
      uiScalePct: 100,
      showHelpTooltips: true,
      shortcutsModalOpen: false,
    });
  });

  afterEach(() => {
    cleanup();
    document.documentElement.style.fontSize = "";
  });

  it("opens SettingsModal via TopBar gear button and Ctrl+, and switches across all 5 tabs", () => {
    render(<App />);
    expect(screen.queryByTestId("settings-modal")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("topbar-settings-btn"));
    expect(screen.getByTestId("settings-modal")).toBeInTheDocument();
    expect(screen.getByTestId("settings-panel-appearance")).toBeInTheDocument();

    // Switch to Project & Safety tab and toggle Autosave + Rollover
    fireEvent.click(screen.getByTestId("settings-tab-project"));
    expect(screen.getByTestId("settings-panel-project")).toBeInTheDocument();
    const autoToggle = screen.getByTestId("settings-autosave-toggle");
    const initialAuto = autoToggle.getAttribute("aria-checked") === "true";
    fireEvent.click(autoToggle);
    expect(useTaktStore.getState().autosaveEnabled).toBe(!initialAuto);

    const rolloverToggle = screen.getByTestId("settings-rollover-toggle");
    fireEvent.click(rolloverToggle);

    // Open shortcuts modal from Project tab
    fireEvent.click(screen.getByTestId("settings-open-shortcuts-btn"));
    expect(screen.queryByTestId("settings-modal")).not.toBeInTheDocument();
    expect(useTaktStore.getState().shortcutsModalOpen).toBe(true);
    act(() => {
      useTaktStore.setState({ shortcutsModalOpen: false });
    });

    // Re-open with Ctrl+,
    fireEvent.keyDown(window, { key: ",", ctrlKey: true });
    expect(screen.getByTestId("settings-modal")).toBeInTheDocument();

    // Switch to Audio / MIDI / Net tab
    fireEvent.click(screen.getByTestId("settings-tab-io"));
    expect(screen.getByTestId("settings-panel-io")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("settings-network-adapter-select"), {
      target: { value: "offline" },
    });
    fireEvent.change(screen.getByTestId("settings-network-adapter-select"), {
      target: { value: "auto" },
    });
    fireEvent.click(screen.getByTestId("settings-rescan-usb-btn"));
    fireEvent.click(screen.getByTestId("settings-midi-takeover-toggle"));

    // Switch to Automation & API tab
    fireEvent.click(screen.getByTestId("settings-tab-automation"));
    expect(screen.getByTestId("settings-panel-automation")).toBeInTheDocument();
    expect(screen.getByTestId("local-api-enable-toggle")).toBeInTheDocument();

    // Switch to Updates tab
    fireEvent.click(screen.getByTestId("settings-tab-updates"));
    expect(screen.getByTestId("settings-panel-updates")).toBeInTheDocument();
    expect(screen.getByTestId("release-check-now-btn")).toBeInTheDocument();

    // Close via Escape
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("settings-modal")).not.toBeInTheDocument();
  });

  it("persists UI Scale (90%–130%), updates root fontSize, and responds to Ctrl++/Ctrl+-/Ctrl+0", () => {
    expect(clampUiScalePct(50)).toBe(90);
    expect(clampUiScalePct(200)).toBe(130);
    expect(clampUiScalePct(112)).toBe(110);
    expect(clampUiScalePct(Number.NaN)).toBe(100);

    render(<App />);
    fireEvent.click(screen.getByTestId("topbar-settings-btn"));
    fireEvent.click(screen.getByTestId("settings-scale-preset-120"));
    expect(useTaktStore.getState().uiScalePct).toBe(120);
    expect(document.documentElement.style.fontSize).toBe("19.2px");
    expect(window.localStorage.getItem("taktlight.uiScalePct")).toBe("120");

    // Keyboard zoom shortcuts
    fireEvent.keyDown(window, { key: "=", ctrlKey: true });
    expect(useTaktStore.getState().uiScalePct).toBe(125);
    fireEvent.keyDown(window, { key: "-", ctrlKey: true });
    expect(useTaktStore.getState().uiScalePct).toBe(120);
    fireEvent.keyDown(window, { key: "0", ctrlKey: true });
    expect(useTaktStore.getState().uiScalePct).toBe(100);
    expect(document.documentElement.style.fontSize).toBe("16px");

    // Workspace Layout switches live inside Appearance & Layout (#81 Part 1)
    expect(screen.queryByTestId("settings-tab-workspace")).not.toBeInTheDocument();
    expect(screen.queryByTestId("workspace-layout-minimap")).not.toBeInTheDocument();
    expect(screen.getByTestId("settings-panel-layout")).toBeInTheDocument();
    expect(screen.getByTestId("settings-view-toggle-inspector")).toBeInTheDocument();
    expect(screen.getByTestId("settings-view-toggle-bottom-dock")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("settings-reset-layout-btn"));
    fireEvent.click(screen.getByTestId("settings-modal-close"));
  });

  it("suppresses HelpTooltip popovers when Show Help Tooltips is toggled OFF", () => {
    render(
      <div>
        <SettingsModal />
        <HelpTooltip text="Helpful hint" delayMs={0}>
          <button type="button">Target Btn</button>
        </HelpTooltip>
      </div>,
    );

    const btn = screen.getByRole("button", { name: "Target Btn" });
    fireEvent.mouseEnter(btn.parentElement!);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Helpful hint");
    fireEvent.mouseLeave(btn.parentElement!);

    act(() => {
      useTaktStore.getState().openSettingsModal("appearance");
    });
    fireEvent.click(screen.getByTestId("settings-help-tooltips-toggle"));
    expect(useTaktStore.getState().showHelpTooltips).toBe(false);

    fireEvent.mouseEnter(btn.parentElement!);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});
