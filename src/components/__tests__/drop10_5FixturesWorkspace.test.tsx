import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { useTaktStore } from "../../store/useTaktStore";

describe("Drop 10.5 — 3-Column Fixtures Workspace, Patch Handoff, AI Banner & Nav Order", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useTaktStore.getState().resetForTest();
  });

  it("renders BottomNavBar in Drop 10.5 order: Fixtures -> Patch -> Studio -> Live -> Monitor", () => {
    render(<App />);
    const nav = screen.getByLabelText("Workspace Views");
    const buttons = Array.from(nav.querySelectorAll("button")).map((b) =>
      b.textContent?.trim(),
    );
    expect(buttons).toEqual(["Fixtures", "Patch", "Studio", "Live", "Monitor"]);
  });

  it("shows persistent AI Convert header popover that opens Settings -> Automation & API", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Fixtures$/i }));

    const aiBtn = screen.getByTestId("fixtures-ai-popover-btn");
    fireEvent.click(aiBtn);
    expect(screen.getByTestId("fixtures-ai-popover")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("fixtures-setup-mcp-btn"));
    expect(useTaktStore.getState().settingsModalOpen).toBe(true);
    expect(useTaktStore.getState().settingsModalTab).toBe("automation");

    act(() => {
      useTaktStore.getState().closeSettingsModal();
    });

    expect(
      screen.queryByTestId("fixtures-ai-popover"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("fixtures-ai-popover-btn")).toBeInTheDocument();
  });

  it("patches an offline OFL profile directly in PatchView with Name Prefix & Group without cloning into fixtures/user/", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Patch$/i }));

    // Search for Chauvet SlimPAR directly inside Patch's unified offline picker
    fireEvent.change(screen.getByTestId("patch-picker-search"), {
      target: { value: "SlimPAR" },
    });
    const slimItem = await screen.findByTestId(
      "patch-picker-item-ofl/chauvet_dj/slimpar_pro_h_usb",
    );
    fireEvent.pointerDown(slimItem, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 10, clientY: 10 });

    await waitFor(() => {
      const modeSelect = screen.getByTestId(
        "patch-mode-select",
      ) as HTMLSelectElement;
      expect(modeSelect.options.length).toBeGreaterThan(0);
      expect(
        screen.getByTestId("patch-submit-btn"),
      ).not.toBeDisabled();
    });

    const prefixInput = (await screen.findByLabelText(
      "Name Prefix",
    )) as HTMLInputElement;
    fireEvent.change(prefixInput, { target: { value: "Front Wash" } });
    fireEvent.change(screen.getByLabelText("Patch Group"), {
      target: { value: "Front Truss" },
    });

    const userCountBefore = useTaktStore
      .getState()
      .fixtureSummaries.filter((s) => s.origin === "user_local").length;

    // Patching directly uses native ofl/* profile ID without cloning into user/
    await act(async () => {
      fireEvent.click(screen.getByTestId("patch-submit-btn"));
      await Promise.resolve();
    });
    const state = useTaktStore.getState();
    expect(
      state.showState.patch.some(
        (f) =>
          f.name.startsWith("Front Wash") &&
          f.profile === "ofl/chauvet_dj/slimpar_pro_h_usb",
      ),
    ).toBe(true);
    expect(
      state.fixtureSummaries.filter((s) => s.origin === "user_local").length,
    ).toBe(userCountBefore);
    expect(
      state.showState.groups.some(
        (g) => g.name === "Front Truss" && g.targets.length === 1,
      ),
    ).toBe(true);
  });

  it("supports copy-on-edit for standard profiles and live channel/wheel/mode editing in Rust-backed Creator", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Fixtures$/i }));

    // Select standard Generic RGB 3ch from unified database and click "Edit as Template"
    const genericRow = await screen.findByTestId(
      "catalog-item-standard/generic_rgb_3ch.json",
    );
    fireEvent.click(genericRow);
    fireEvent.contextMenu(genericRow);
    await waitFor(() => {
      expect(
        screen.getByTestId("fixture-detail-edit-template-btn"),
      ).toHaveTextContent(/Edit as Template/i);
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId("fixture-detail-edit-template-btn"));
      await Promise.resolve();
    });
    expect(await screen.findByTestId("fixture-creator-view")).toHaveTextContent(
      /Template Copy/i,
    );

    // Add a Color Wheel channel (auto-creates Color Wheel + slots) and a 16-bit Dimmer channel
    fireEvent.click(screen.getByTestId("creator-add-channel-btn"));
    const roleSelects = screen.getAllByLabelText(/Channel \d+ Role/);
    fireEvent.change(roleSelects[roleSelects.length - 1], {
      target: { value: "wheel_slot" },
    });
    expect(await screen.findByText(/Wheels \(1\)/i)).toBeInTheDocument();

    // Save custom fixture copy without touching standard profile
    await act(async () => {
      fireEvent.click(screen.getByTestId("creator-save-btn"));
      await Promise.resolve();
    });
    const summaries = useTaktStore.getState().fixtureSummaries;
    expect(summaries.some((s) => s.id === "standard/generic_rgb_3ch.json")).toBe(
      true,
    );
    expect(
      summaries.some(
        (s) =>
          s.origin === "user_local" &&
          s.name.includes("Generic RGB 3ch Custom"),
      ),
    ).toBe(true);
  });

  it("exercises full FixtureCreatorView editing: metadata, 16-bit/Px toggles, drag-reorder, capability ranges, wheel slots, modes, export, and Raw JSON save", async () => {
    const createUrl = vi.fn(() => "blob:creator-export");
    const revokeUrl = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      value: createUrl,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: revokeUrl,
      configurable: true,
      writable: true,
    });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Fixtures$/i }));
    await act(async () => {
      fireEvent.click(screen.getByTestId("fixtures-create-custom-btn"));
      await Promise.resolve();
    });

    // Metadata inputs: Short Name, Category, Author, Slug
    fireEvent.change(screen.getByDisplayValue("RGBWWash"), {
      target: { value: "WashPro" },
    });
    fireEvent.change(screen.getByDisplayValue("Color Changer"), {
      target: { value: "Moving Head" },
    });
    fireEvent.change(screen.getByDisplayValue("TaktLight User"), {
      target: { value: "Stage Tech" },
    });
    fireEvent.change(screen.getByTestId("creator-slug-input"), {
      target: { value: "wash_pro_custom" },
    });

    // Enable Matrix and toggle Px on a channel, plus add Matrix Block to Mode 1
    fireEvent.click(screen.getByTestId("creator-matrix-switch"));
    const pxSwitch = screen.getByLabelText(/Pixel template Red/i);
    fireEvent.click(pxSwitch);
    fireEvent.click(
      screen.getAllByRole("button", { name: /\+ Matrix Block/i })[0],
    );
    fireEvent.click(pxSwitch);

    // Toggle 16-bit ON and OFF on Dimmer, rename channel, set default value, and drag-reorder
    const bit16Switch = screen.getByLabelText("16-bit Dimmer");
    fireEvent.click(bit16Switch);
    fireEvent.click(bit16Switch);

    const ch1Name = screen.getByLabelText("Channel 1 Name");
    fireEvent.change(ch1Name, { target: { value: "Master Dim" } });
    const defInputs = screen.getAllByDisplayValue("0");
    fireEvent.change(defInputs[0], { target: { value: "12" } });

    const draggableCards = document.querySelectorAll('[draggable="true"]');
    if (draggableCards.length >= 2) {
      fireEvent.dragStart(draggableCards[0]);
      fireEvent.dragOver(draggableCards[1]);
      fireEvent.drop(draggableCards[1]);
    }

    // Add Gobo Wheel role (auto-creates Gobo Wheel), edit wheel slot type/name/color & delete slot
    fireEvent.click(screen.getByTestId("creator-add-channel-btn"));
    const roleSelects = screen.getAllByLabelText(/Channel \d+ Role/);
    fireEvent.change(roleSelects[roleSelects.length - 1], {
      target: { value: "gobo_wheel" },
    });
    expect((await screen.findAllByText(/Gobo Wheel/i)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Add Slot/i }));
    const colorSlotInput = document.querySelector<HTMLInputElement>(
      'input[type="color"]',
    );
    if (colorSlotInput) {
      fireEvent.change(colorSlotInput, { target: { value: "#00ff88" } });
    }
    const slotSelects = screen.getAllByDisplayValue("Gobo");
    if (slotSelects.length > 0) {
      fireEvent.change(slotSelects[0], { target: { value: "Color" } });
    }
    const slotNameInput = screen.getByDisplayValue("Breakup");
    fireEvent.change(slotNameInput, { target: { value: "Prism Star" } });

    // Edit capability ranges on Strobe channel (moved to index 0 after drag-reorder), edit fields, add & remove a range
    const rangeBtns = screen.getAllByTitle("Edit DMX Capability Ranges");
    fireEvent.click(rangeBtns[0]);
    const shutterSelects = screen.getAllByDisplayValue("Closed");
    fireEvent.change(shutterSelects[0], { target: { value: "Pulse" } });
    fireEvent.click(screen.getByRole("button", { name: /Add Range/i }));
    const capInputs = screen.getAllByDisplayValue("ShutterStrobe");
    const lastCapRow = capInputs[capInputs.length - 1].parentElement!;
    const capNums = lastCapRow.querySelectorAll<HTMLInputElement>('input[type="number"]');
    if (capNums.length >= 2) {
      fireEvent.change(capNums[0], { target: { value: "250" } });
      fireEvent.change(capNums[1], { target: { value: "255" } });
    }
    fireEvent.change(capInputs[capInputs.length - 1], { target: { value: "Generic" } });
    const capDeleteBtn = lastCapRow.querySelector("button");
    if (capDeleteBtn) fireEvent.click(capDeleteBtn);

    // Delete a wheel slot from the Gobo Wheel (when >1 slots)
    const prismInput = screen.getByDisplayValue("Prism Star");
    const slotDelBtn = prismInput.parentElement?.querySelector("button");
    if (slotDelBtn) fireEvent.click(slotDelBtn);

    // Edit Mode short name, add channel to mode, remove mode entry, remove Mode 2, switch preview mode tab
    fireEvent.change(screen.getByLabelText("Mode 1 Short Name"), {
      target: { value: "7ch" },
    });
    const addChSelect = screen.getByLabelText(/Add channel to 6ch/i);
    fireEvent.change(addChSelect, { target: { value: "Master Dim" } });
    const removeEntryBtns = screen.getAllByLabelText("Remove mode entry");
    fireEvent.click(removeEntryBtns[removeEntryBtns.length - 1]);
    const afterRemove = screen.getAllByLabelText("Remove mode entry");
    const matrixEntryBtn = afterRemove.find((b) =>
      b.parentElement?.textContent?.includes("Matrix"),
    );
    if (matrixEntryBtn) fireEvent.click(matrixEntryBtn);
    const mode2NameInput = screen.getByLabelText("Mode 2 Name");
    const mode2DelBtn = mode2NameInput.parentElement?.querySelector("button");
    if (mode2DelBtn) fireEvent.click(mode2DelBtn);

    // Exercise Back ConfirmModal Cancel path before saving
    fireEvent.click(screen.getByTestId("creator-back-btn"));
    expect(screen.getByTestId("confirm-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirm-modal-cancel-btn"));

    // Export JSON & switch to Raw OFL JSON, edit Raw slug, and save directly from Raw mode
    fireEvent.click(screen.getByTestId("creator-export-btn"));
    expect(createUrl).toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("creator-raw-tab"));
    fireEvent.change(screen.getByDisplayValue("wash_pro_custom"), {
      target: { value: "wash_pro_raw" },
    });
    await waitFor(() => {
      expect(screen.getByTestId("creator-validation-badge")).toHaveTextContent(
        /OFL VALID/i,
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("creator-save-btn"));
      await Promise.resolve();
    });
    expect(await screen.findByTestId("fixtures-workspace")).toBeInTheDocument();

    // Open Creator cleanly and click Back without edits (direct onBack branch)
    await act(async () => {
      fireEvent.click(screen.getByTestId("fixtures-create-custom-btn"));
      await Promise.resolve();
    });
    fireEvent.click(await screen.findByTestId("creator-back-btn"));
    expect(await screen.findByTestId("fixtures-workspace")).toBeInTheDocument();

    // Exercise empty search state CTA + workspace drag-drop + left-column row actions
    fireEvent.change(screen.getByTestId("fixture-db-search-input"), {
      target: { value: "zzzz_nonexistent_fixture_xyz" },
    });
    await waitFor(() => {
      expect(
        screen.getByText(/No fixtures matched your current filters/i),
      ).toBeInTheDocument();
    });
    fireEvent.click(screen.getByLabelText("Clear search"));

    const ws = screen.getByTestId("fixtures-workspace");
    fireEvent.dragOver(ws);
    fireEvent.dragLeave(ws);
    fireEvent.drop(ws, { dataTransfer: { files: [] } });

    // Exercise Profile Inspector right-click Export & Edit as Template on standard RLCV3
    const rlcv3Row = await screen.findByTestId(
      "catalog-item-standard/rlcv3.json",
    );
    fireEvent.click(rlcv3Row);
    fireEvent.contextMenu(rlcv3Row);
    fireEvent.click(await screen.findByTestId("fixture-detail-export-btn"));
    fireEvent.contextMenu(rlcv3Row);
    await act(async () => {
      fireEvent.click(screen.getByTestId("fixture-detail-edit-template-btn"));
      await Promise.resolve();
    });
    expect(await screen.findByTestId("fixture-creator-view")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("creator-back-btn"));

    clickSpy.mockRestore();
  });
});
