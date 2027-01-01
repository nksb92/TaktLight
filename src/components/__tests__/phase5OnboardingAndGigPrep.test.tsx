import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { ConfirmModal } from "../ConfirmModal";
import { RigCheckModal } from "../RigCheckModal";
import { TimelineEditor } from "../TimelineEditor";
import {
  buildPatchSheetCsv,
  buildPatchSheetHtml,
  computeQuickArrangePositions,
} from "../../lib/patchSheetLogic";
import { useTaktStore } from "../../store/useTaktStore";

describe("Drop 9.5 Phase 5 — Onboarding, 5 Generic OFLs, Quick-Arrange, Patch Sheet, Rig Check & Confirm Modals", () => {
  beforeEach(async () => {
    useTaktStore.getState().resetForTest();
    useTaktStore.setState({ activeTab: "patch" });
    await useTaktStore.getState().loadFixtures();
    await useTaktStore.getState().loadShowSnapshot();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("loads all 5 first-party Generic OFL profiles, Empty-Patch Quickstart Strip & Starter Show picker (#30)", async () => {
    const ids = useTaktStore.getState().fixtureSummaries.map((f) => f.id);
    expect(ids[0]).toBe("standard/rlcv3.json");
    expect(ids).toContain("standard/generic_dimmer_1ch.json");
    expect(ids).toContain("standard/generic_rgb_3ch.json");
    expect(ids).toContain("standard/generic_rgbw_4ch.json");
    expect(ids).toContain("standard/generic_dimmer_rgb_4ch.json");
    expect(ids).toContain("standard/generic_strobe_2ch.json");

    render(<App />);
    expect(screen.getByTestId("patch-empty-quickstart")).toBeInTheDocument();

    // Quick-Patch 4x Generic RGB (3ch)
    await act(async () => {
      fireEvent.click(screen.getByTestId("quickstart-patch-generic-rgb"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.patch.length).toBe(4);
    expect(screen.queryByTestId("patch-empty-quickstart")).not.toBeInTheDocument();

    // Undo brings back empty quickstart strip; test loading Starter Show
    await act(async () => {
      await useTaktStore.getState().undoShow();
    });
    expect(screen.getByTestId("patch-empty-quickstart")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId("quickstart-starter-starter_wash_rig"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.patch.length).toBeGreaterThan(0);
  });

  it("exports CSV & Printable/PDF DMX Patch Sheet and runs 60-Second Pre-Show Rig Check stepper (#44.1-2)", async () => {
    const store = useTaktStore.getState();
    await store.patchFixtures(
      "standard/generic_dimmer_rgb_4ch.json",
      "4ch Dimmer+RGB",
      "Wash",
      2,
      1,
      1,
    );

    const state = useTaktStore.getState();
    const csv = buildPatchSheetCsv(
      state.showState.name,
      state.showState.patch,
      state.universes,
    );
    expect(csv).toContain("Wash 1");
    expect(csv).toContain("Wash 2");
    expect(csv).toContain("4ch Dimmer+RGB");

    const html = buildPatchSheetHtml(
      state.showState.name,
      state.showState.patch,
      state.universes,
    );
    expect(html).toContain("TaktLight DMX Patch Sheet");
    expect(html).toContain("U1.001");
    expect(html).toContain("U1.005");

    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const createUrlSpy = vi.fn(() => "blob:patch");
    const revokeUrlSpy = vi.fn();
    URL.createObjectURL = createUrlSpy;
    URL.revokeObjectURL = revokeUrlSpy;
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);

    try {
      render(<App />);
      fireEvent.click(screen.getByTestId("patch-export-menu-btn"));
      fireEvent.click(screen.getByTestId("patch-export-csv-btn"));
      expect(createUrlSpy).toHaveBeenCalled();
      expect(revokeUrlSpy).toHaveBeenCalled();

      fireEvent.click(screen.getByTestId("patch-export-menu-btn"));
      fireEvent.click(screen.getByTestId("patch-print-sheet-btn"));
      expect(openSpy).toHaveBeenCalled();

      // Open Rig Check stepper, step fixtures & cycle W/R/G/B colors, mark Pass/Issue, close cleanly
      fireEvent.click(screen.getByTestId("patch-rig-check-btn"));
      expect(screen.getByTestId("rig-check-modal")).toBeInTheDocument();
      expect(screen.getByTestId("rig-check-fixture-name")).toHaveTextContent("Wash 1");
      expect(useTaktStore.getState().identifiedFixtureId).toBe(state.showState.patch[0].id);

      fireEvent.keyDown(window, { key: " " });
      expect(useTaktStore.getState().quickColorOverrideHex).toBe("#FF0000");

      fireEvent.click(screen.getByTestId("rig-check-color-blue"));
      expect(useTaktStore.getState().quickColorOverrideHex).toBe("#0000FF");

      fireEvent.click(screen.getByTestId("rig-check-mark-pass"));
      expect(screen.getByTestId("rig-check-fixture-name")).toHaveTextContent("Wash 2");
      fireEvent.click(screen.getByTestId("rig-check-mark-issue"));
      expect(screen.getByTestId("rig-check-summary")).toHaveTextContent("1 OK · 1 flagged");

      fireEvent.keyDown(window, { key: "ArrowRight" });
      fireEvent.keyDown(window, { key: "ArrowLeft" });
      fireEvent.click(screen.getByTestId("rig-check-prev-btn"));
      fireEvent.click(screen.getByTestId("rig-check-next-btn"));

      fireEvent.click(screen.getByTestId("rig-check-done-btn"));
      expect(screen.queryByTestId("rig-check-modal")).not.toBeInTheDocument();
      expect(useTaktStore.getState().identifiedFixtureId).toBeNull();
      expect(useTaktStore.getState().quickColorOverrideHex).toBeNull();
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it("supports 2D Quick-Arrange presets with atomic Undo, Alt+1..5 navigation, non-blocking [Undo] toast & ConfirmModal", async () => {
    const store = useTaktStore.getState();
    await store.patchFixtures(
      "standard/generic_rgb_3ch.json",
      "3ch RGB",
      "Par",
      4,
      1,
      1,
    );

    // Pure quick-arrange presets check
    const patch = useTaktStore.getState().showState.patch;
    for (const preset of ["line_h", "line_v", "arc", "grid", "distribute"] as const) {
      const arranged = computeQuickArrangePositions(patch, preset);
      expect(arranged).toHaveLength(4);
    }

    render(<App />);

    // Alt+1..5 workspace navigation (Fixtures, Patch, Studio, Live, Monitor)
    fireEvent.keyDown(window, { key: "1", altKey: true });
    expect(useTaktStore.getState().activeTab).toBe("fixtures");
    fireEvent.keyDown(window, { key: "2", altKey: true });
    expect(useTaktStore.getState().activeTab).toBe("patch");
    fireEvent.keyDown(window, { key: "3", altKey: true });
    expect(useTaktStore.getState().activeTab).toBe("studio");
    fireEvent.keyDown(window, { key: "4", altKey: true });
    expect(useTaktStore.getState().activeTab).toBe("live");
    fireEvent.keyDown(window, { key: "5", altKey: true });
    expect(useTaktStore.getState().activeTab).toBe("monitor");
    fireEvent.keyDown(window, { key: "3", altKey: true });
    expect(useTaktStore.getState().activeTab).toBe("studio");

    // 2D Quick-Arrange via canvas right-click menu in Studio + non-blocking [Undo] toast
    const beforeX0 = useTaktStore.getState().showState.patch[0].grid_pos.x;
    fireEvent.contextMenu(screen.getByTestId("fixture-grid-canvas"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("grid-arrange-arc"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.patch[0].grid_pos.x).not.toBeCloseTo(beforeX0, 3);
    const toastUndo = screen.getByTestId("toast-undo-btn");
    await act(async () => {
      fireEvent.click(toastUndo);
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.patch[0].grid_pos.x).toBeCloseTo(beforeX0, 3);

    // High-blast-radius ConfirmModal on Delete Bank (non-empty Bank 1)
    fireEvent.contextMenu(screen.getByTestId("bank-header-Bank 1"), {
      clientX: 40,
      clientY: 40,
    });
    fireEvent.click(screen.getByTestId("delete-bank-Bank 1"));
    expect(screen.getByTestId("confirm-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirm-modal-cancel-btn"));
    expect(screen.queryByTestId("confirm-modal")).not.toBeInTheDocument();

    // High-blast-radius ConfirmModal on MIDI Preset Overwrite when existing mappings present
    fireEvent.keyDown(window, { key: "4", altKey: true });
    act(() => {
      useTaktStore.setState((s) => ({
        liveIoSubTab: "midi",
        showState: {
          ...s.showState,
          midi_mappings: [
            {
              id: "mm_existing",
              kind: "note",
              channel: 0,
              number: 1,
              target: { type: "blackout" },
              feedback_enabled: true,
              feedback_on_value: 127,
              feedback_off_value: 0,
            },
          ],
        },
      }));
    });
    fireEvent.click(screen.getByTestId("midi-preset-apply-btn"));
    expect(screen.getByTestId("confirm-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirm-modal-cancel-btn"));
    expect(screen.queryByTestId("confirm-modal")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("midi-preset-apply-btn"));
    expect(screen.getByTestId("confirm-modal")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId("confirm-modal-confirm-btn"));
      await Promise.resolve();
    });
    expect(screen.queryByTestId("confirm-modal")).not.toBeInTheDocument();
  });

  it("confirms Delete Bank, Delete non-empty Timeline Track, quick-arrange presets, and handles empty RigCheckModal & non-destructive ConfirmModal", async () => {
    const store = useTaktStore.getState();
    await store.patchFixtures(
      "standard/generic_rgb_3ch.json",
      "3ch RGB",
      "Par",
      4,
      1,
      1,
    );
    await store.upsertScene({
      id: "sc_bank2_test",
      name: "Bank 2 Scene",
      bank: "Bank 2",
      target_group: null,
      priority: 10,
      fade_in_sec: 0,
      fade_out_sec: 0,
      duration_value: 4,
      duration_unit: "beats",
      block_refs: [],
    });
    await store.upsertTimeline({
      id: "tl_confirm_test",
      name: "Confirm Track TL",
      duration_sec: 16,
      grid_offset_sec: 0,
      tempo_map: [{ at_sec: 0, bpm: 120 }],
      audio_track: null,
      tracks: [
        {
          id: "tr_nonempty",
          name: "Wash Track",
          track_type: "effect",
          target_group: null,
          clips: [
            {
              ref_scene: "sc_bank2_test",
              ref_block: null,
              start_sec: 0,
              duration_sec: 4,
              fade_in_sec: 0,
              fade_out_sec: 0,
              inline_fx: [],
            },
          ],
        },
        {
          id: "tr_keep",
          name: "Keep Track",
          track_type: "effect",
          target_group: null,
          clips: [],
        },
      ],
      markers: [],
    });
    useTaktStore.setState({
      activeTab: "studio",
    });

    render(<App />);

    // Exercise additional Quick-Arrange presets (line_h, line_v, grid, distribute) via canvas right-click
    for (const preset of ["line_h", "line_v", "grid", "distribute"]) {
      fireEvent.contextMenu(screen.getByTestId("fixture-grid-canvas"));
      await act(async () => {
        fireEvent.click(screen.getByTestId(`grid-arrange-${preset}`));
        await Promise.resolve();
      });
    }

    // Confirm Delete Bank (Bank 2) via ConfirmModal
    fireEvent.contextMenu(screen.getByTestId("bank-header-Bank 2"), {
      clientX: 40,
      clientY: 40,
    });
    fireEvent.click(screen.getByTestId("delete-bank-Bank 2"));
    expect(screen.getByTestId("confirm-modal")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId("confirm-modal-confirm-btn"));
      await Promise.resolve();
    });
    expect(
      useTaktStore.getState().showState.scenes.some((s) => s.bank === "Bank 2"),
    ).toBe(false);

    cleanup();

    // Confirm Delete non-empty Timeline Track via track header right-click (Cancel then Confirm)
    render(<TimelineEditor timelineId="tl_confirm_test" />);
    fireEvent.contextMenu(screen.getByTestId("track-header-tr_nonempty"));
    fireEvent.click(screen.getByLabelText("Delete Track Wash Track"));
    expect(screen.getByTestId("confirm-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirm-modal-cancel-btn"));
    expect(screen.queryByTestId("confirm-modal")).not.toBeInTheDocument();

    fireEvent.contextMenu(screen.getByTestId("track-header-tr_nonempty"));
    fireEvent.click(screen.getByLabelText("Delete Track Wash Track"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("confirm-modal-confirm-btn"));
      await Promise.resolve();
    });
    const tlAfter = useTaktStore
      .getState()
      .showState.timelines.find((t) => t.id === "tl_confirm_test");
    expect(tlAfter?.tracks.some((tr) => tr.id === "tr_nonempty")).toBe(false);

    cleanup();

    // Direct coverage for empty RigCheckModal & non-destructive ConfirmModal
    useTaktStore.getState().resetForTest();
    const onClose = vi.fn();
    render(<RigCheckModal open={true} onClose={onClose} />);
    expect(
      screen.getByText(/Patch at least one fixture to run Rig Check/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Close Rig Check"));
    expect(onClose).toHaveBeenCalled();

    cleanup();

    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmModal
        open={true}
        title="Apply Preset"
        message="Proceed with preset?"
        confirmLabel="Apply"
        destructive={false}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    fireEvent.click(screen.getByTestId("confirm-modal-confirm-btn"));
    expect(onConfirm).toHaveBeenCalled();
  });
});
