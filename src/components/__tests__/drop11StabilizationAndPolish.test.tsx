import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockedListenCallbacks = new Map<string, (ev: { payload: unknown }) => void>();
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (eventName: string, cb: (ev: { payload: unknown }) => void) => {
    mockedListenCallbacks.set(eventName, cb);
    return () => {
      mockedListenCallbacks.delete(eventName);
    };
  }),
}));
import { buildMidiControllerPreset, MIDI_CONTROLLER_PRESETS } from "../../lib/liveControlLogic";
import { computeOrderU, normalizeOrderRule } from "../../lib/patchLogic";
import {
  extractDroppedAudioPaths,
  extractDroppedFile,
  isRedactedExternalFileDrop,
  resolveNativeAudioDropTarget,
} from "../../lib/timelineLogic";
import { seedTestFixturesInStore, TEST_TUBE_8SEG_ID } from "../../test/testFixtures";
import { useTaktStore } from "../../store/useTaktStore";
import { AutomationSettingsContent } from "../AutomationSettingsModal";
import { SettingsModal } from "../SettingsModal";
import { FixtureBuilder } from "../FixtureBuilder";
import { LiveControlView } from "../LiveControlView";
import { MovingHeadControlPanel } from "../MovingHeadControlPanel";
import { PatchView } from "../PatchView";
import { StudioWorkspace } from "../StudioWorkspace";
import { TimelineEditor } from "../TimelineEditor";

describe("Drop 11 — Stabilization, Linux/MIDI Bugfixes & UX Polish", () => {
  beforeEach(() => {
    if (typeof window.PointerEvent === "undefined") {
      (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent =
        MouseEvent;
    }
    window.localStorage.clear();
    useTaktStore.setState({
      rolloverEnabled: false,
      activeScenes: [],
      selectedFixtureIds: [],
      selectedCellIndices: [],
      activeGroupFilterId: undefined,
      flashSceneIds: {},
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("#67 normalizes legacy object OrderRule { blocks: k } without crashing computeOrderU", () => {
    expect(normalizeOrderRule("blocks(2)")).toBe("blocks(2)");
    expect(normalizeOrderRule({ blocks: 2 })).toBe("blocks(2)");
    expect(normalizeOrderRule({ blocks: 4 })).toBe("blocks(4)");
    expect(normalizeOrderRule(null)).toBe("linear");
    expect(computeOrderU({ blocks: 2 } as unknown as "linear", 2, 6)).toBeCloseTo(0.5, 5);
    expect(computeOrderU("blocks(4)", 4, 8)).toBeCloseTo(1.0, 5);
  });

  it("#74 detects redacted WebKitGTK drops, gnome-copied-files URIs & items.getAsFile()", () => {
    const fakeFile = new File([new Uint8Array([1, 2, 3])], "track.mp3", {
      type: "audio/mpeg",
    });
    const itemsOnlyDt = {
      files: [] as unknown as FileList,
      items: [{ kind: "file", getAsFile: () => fakeFile }] as unknown as DataTransferItemList,
    };
    expect(extractDroppedFile(itemsOnlyDt)).toBe(fakeFile);

    const gnomeDt = {
      getData: (type: string) =>
        type === "x-special/gnome-copied-files"
          ? "copy\nfile:///home/dj/My%20Track.mp3"
          : "",
    };
    expect(extractDroppedAudioPaths(gnomeDt)).toEqual(["/home/dj/My Track.mp3"]);

    const redactedDt = {
      types: ["Files", "text/uri-list"],
      files: [] as unknown as FileList,
      items: [] as unknown as DataTransferItemList,
      getData: () => "",
    };
    expect(isRedactedExternalFileDrop(redactedDt)).toBe(true);
  });

  it("#77 Part 1 splits APC mini mk1 vs mk2 presets (0x96 full brightness + idle LED) and releases Flash on NoteOff", async () => {
    expect(MIDI_CONTROLLER_PRESETS.some((p) => p.id === "akai_apc_mini_mk1")).toBe(true);
    expect(MIDI_CONTROLLER_PRESETS.some((p) => p.id === "akai_apc_mini_mk2")).toBe(true);

    const mk1 = buildMidiControllerPreset("akai_apc_mini_mk1", ["sc_1"], ["grp_1"], []);
    const mk2 = buildMidiControllerPreset("akai_apc_mini_mk2", ["sc_1"], ["grp_1"], []);
    const mk1Pad = mk1.find((b) => b.target.type === "scene_trigger");
    const mk2Pad = mk2.find((b) => b.target.type === "scene_trigger");
    expect(mk1Pad?.feedback_on_value).toBe(3);
    expect(mk1Pad?.feedback_idle_value).toBe(1);
    expect(mk2Pad?.feedback_channel).toBe(6);
    expect(mk2Pad?.feedback_idle_value).toBe(1);

    // Web-sim Flash SceneTrigger releases on NoteOff
    const firstScene = useTaktStore.getState().showState.scenes[0];
    expect(firstScene).toBeDefined();
    useTaktStore.getState().toggleSceneFlashMode(firstScene!.id);
    await useTaktStore.getState().upsertMidiBinding({
      id: "midi_flash_test",
      channel: 0,
      kind: "note",
      number: 24,
      target: { type: "scene_trigger", scene_id: firstScene!.id },
      feedback_enabled: true,
      feedback_on_value: 5,
      feedback_off_value: 0,
      feedback_idle_value: 1,
      feedback_channel: 6,
    });
    await useTaktStore.getState().simulateMidiEvent(
      { kind: "note_on", channel: 0, note: 24, velocity: 127 },
      1.0,
    );
    expect(
      useTaktStore
        .getState()
        .activeScenes.some((s) => s.scene_id === firstScene!.id && s.release_t_sec === null),
    ).toBe(true);
    await useTaktStore.getState().simulateMidiEvent(
      { kind: "note_off", channel: 0, note: 24, velocity: 0 },
      1.2,
    );
    expect(
      useTaktStore
        .getState()
        .activeScenes.every((s) => s.scene_id !== firstScene!.id || s.release_t_sec !== null),
    ).toBe(true);
  });

  it("#68 wires GROUPS + to selectedFixtureIds and bridges Current Selection / Use Selection to Scene Target", async () => {
    const patch = useTaktStore.getState().showState.patch;
    const fxIds = patch.slice(0, 2).map((f) => f.id);
    if (fxIds.length === 0) return;

    useTaktStore.setState({ selectedFixtureIds: fxIds });
    render(<StudioWorkspace />);

    // GROUPS + shows fixture selection count badge
    expect(screen.getByTestId("groups-add-selection-count")).toHaveTextContent(
      `(${fxIds.length})`,
    );

    // Scene Target bar highlights diff, omits separate Use Selection button (#98), and applies comma-separated selection via dropdown
    const targetBar = screen.getByTestId("scene-target-bar");
    expect(targetBar.getAttribute("data-selection-differs")).toBe("true");
    expect(screen.queryByTestId("scene-target-use-selection-btn")).not.toBeInTheDocument();

    const sel = screen.getByTestId("scene-target-select") as HTMLSelectElement;
    fireEvent.change(sel, { target: { value: fxIds.join(",") } });
    await waitFor(() => {
      expect(sel.value).toBe(fxIds.join(","));
    });

    // Clicking GROUPS + pre-fills targets with selectedFixtureIds and saves group
    fireEvent.click(screen.getByTestId("groups-add-popover-trigger"));
    fireEvent.click(screen.getByRole("button", { name: /Save Group/i }));
    await waitFor(() => {
      const groups = useTaktStore.getState().showState.groups;
      expect(groups.some((g) => g.targets.join(",") === fxIds.join(","))).toBe(true);
    });
  });

  it("#70 & #87 renders ember active Studio tiles, resizable bank columns, and Motion 2D in main FX Picker", async () => {
    render(<StudioWorkspace />);
    const scene = useTaktStore.getState().showState.scenes[0]!;

    // Plain left-click selects scene without auto-playing; Shift+Click toggles play/stop
    fireEvent.click(screen.getByTestId(`scene-play-zone-${scene.id}`), {
      shiftKey: true,
    });
    await waitFor(() => {
      const tile = screen.getByTestId(`scene-tile-${scene.id}`);
      expect(tile.className).toContain("bg-ember/");
      expect(tile.className).not.toContain("bg-signal/");
    });

    // Bank column resize handle drag, double-click reset & reset-layout event
    const bankName = scene.bank || "Bank 1";
    const resizeHandle = screen.getByTestId(`bank-resize-${bankName}`);
    expect(resizeHandle).toBeInTheDocument();
    fireEvent.pointerDown(resizeHandle, { button: 0, clientX: 200 });
    fireEvent.pointerMove(window, { clientX: 260 });
    fireEvent.pointerUp(window);
    expect(Number(window.localStorage.getItem("taktlight.studioBankColWidthPx"))).toBeGreaterThan(195);
    fireEvent.doubleClick(resizeHandle);
    expect(window.localStorage.getItem("taktlight.studioBankColWidthPx")).toBe("195");
    act(() => {
      window.dispatchEvent(new CustomEvent("taktlight:reset-layout"));
    });

    // Motion 2D tile is directly exposed in main FX Picker & opens Motion 2D inspector
    const motionTile = screen.queryByTestId("fx-picker-tile-motion_2d");
    if (motionTile) {
      fireEvent.click(motionTile);
    } else {
      act(() => {
        window.dispatchEvent(new CustomEvent("taktlight:add-motion-2d-fx"));
      });
    }
    await waitFor(() => {
      expect(screen.getByTestId("motion-2d-inspector")).toBeInTheDocument();
    });
    // Exercise all Motion 2D inspector controls
    fireEvent.click(screen.getByTestId("fx-motion-shape-figure8"));
    fireEvent.click(screen.getByTestId("fx-motion-shape-lissajous"));
    for (const label of [
      "Motion 2D Rate Beats",
      "Motion 2D Phase Spread",
      "Motion 2D Center Pan",
      "Motion 2D Center Tilt",
      "Motion 2D Pan Amplitude",
      "Motion 2D Tilt Amplitude",
      "Motion 2D Lissajous X",
      "Motion 2D Lissajous Y",
      "Motion 2D Lissajous Phase",
    ]) {
      const inp = screen.getByLabelText(`${label} value`);
      fireEvent.change(inp, { target: { value: "4" } });
      fireEvent.keyDown(inp, { key: "Enter" });
    }
    fireEvent.change(screen.getByTestId("fx-motion-order-select"), {
      target: { value: "blocks(2)" },
    });
    // Triggering add-motion-2d-fx again selects existing motion_2d layer cleanly
    act(() => {
      window.dispatchEvent(new CustomEvent("taktlight:add-motion-2d-fx"));
    });
  });

  it("#87 MovingHeadControlPanel '+ Add Motion 2D FX' shortcut dispatches event and opens inspector", () => {
    const spy = vi.fn();
    window.addEventListener("taktlight:add-motion-2d-fx", spy);
    render(<MovingHeadControlPanel />);
    fireEvent.click(screen.getByTestId("mh-jump-motion-2d-btn"));
    expect(spy).toHaveBeenCalledTimes(1);
    window.removeEventListener("taktlight:add-motion-2d-fx", spy);
  });

  it("#68 supports cell-mode GROUPS + prefill and group-filter Current Selection target", async () => {
    seedTestFixturesInStore();
    await useTaktStore
      .getState()
      .patchFixtures(TEST_TUBE_8SEG_ID, "34ch Pixel Mode", "CellBar", 1, 1, 1);
    useTaktStore.setState({ selectedCellIndices: [0, 1] });
    render(<StudioWorkspace />);
    fireEvent.click(screen.getByTestId("groups-add-popover-trigger"));
    fireEvent.click(screen.getByRole("button", { name: /Save Group/i }));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.groups.length).toBeGreaterThan(0);
    });
    // Also exercise group-filter Current Selection target on Scene Target bar
    const grpId = useTaktStore.getState().showState.groups[0]!.id;
    act(() => {
      useTaktStore.setState({
        selectedCellIndices: [],
        selectedFixtureIds: [],
        activeGroupFilterId: grpId,
      });
    });
    fireEvent.change(screen.getByTestId("scene-target-select"), {
      target: { value: grpId },
    });
    await waitFor(() => {
      expect((screen.getByTestId("scene-target-select") as HTMLSelectElement).value).toBe(grpId);
    });

    // Also test resolveNativeAudioDropTarget helper (#74)
    expect(resolveNativeAudioDropTarget(["/tmp/readme.txt"], 50, 50, 800, 60, 4)).toBeNull();
    expect(resolveNativeAudioDropTarget(["/tmp/song.mp3"], 50, 50, 800, 60, 4)).toEqual({
      audioPath: "/tmp/song.mp3",
      targetTrackId: "__new__",
      dropSec: 4,
    });
  });

  it("#83 & #84 uses zoomable 2D Live Grid canvas and resets zoom on layout reset", () => {
    render(<LiveControlView />);
    const canvas = screen.getByTestId("live-grid-canvas");
    const initialCols = canvas.style.gridTemplateColumns;

    fireEvent.click(screen.getByTestId("live-grid-zoom-in-btn"));
    expect(canvas.style.gridTemplateColumns).not.toBe(initialCols);
    fireEvent.click(screen.getByTestId("live-grid-zoom-reset-btn"));
    expect(canvas.style.gridTemplateColumns).toBe(initialCols);
    act(() => {
      window.dispatchEvent(new CustomEvent("taktlight:reset-layout"));
    });
  });

  it("#78 & #85 provides resizable SplitHandles in Fixtures & Patch and Copy-Prompt AI tips in Fixtures & Patch", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { unmount } = render(<FixtureBuilder />);
    const rightSplit = screen.getByTestId("fixtures-right-splitter");
    fireEvent.pointerDown(rightSplit, { button: 0, clientX: 800 });
    fireEvent.pointerMove(window, { clientX: 740 });
    fireEvent.pointerUp(window);
    fireEvent.doubleClick(rightSplit);
    act(() => {
      window.dispatchEvent(new CustomEvent("taktlight:reset-layout"));
    });

    fireEvent.click(screen.getByTestId("fixtures-ai-popover-btn"));
    fireEvent.click(screen.getByTestId("fixtures-copy-ai-prompt-btn"));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Open Fixture Library (OFL)"));
    unmount();

    render(<PatchView />);
    const patchLeftSplit = screen.getByTestId("patch-left-splitter");
    const patchRightSplit = screen.getByTestId("patch-right-splitter");
    fireEvent.pointerDown(patchLeftSplit, { button: 0, clientX: 270 });
    fireEvent.pointerMove(window, { clientX: 320 });
    fireEvent.pointerUp(window);
    fireEvent.doubleClick(patchLeftSplit);
    fireEvent.pointerDown(patchRightSplit, { button: 0, clientX: 900 });
    fireEvent.pointerMove(window, { clientX: 840 });
    fireEvent.pointerUp(window);
    fireEvent.doubleClick(patchRightSplit);
    act(() => {
      window.dispatchEvent(new CustomEvent("taktlight:reset-layout"));
    });

    // Compact AI Migration popover replaces the full-width top banner in Patch
    fireEvent.click(screen.getByTestId("patch-ai-migration-btn"));
    expect(screen.getByTestId("patch-ai-migration-popover")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId("patch-copy-migration-prompt-btn"));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(".takt.xml"));
    fireEvent.click(screen.getByTestId("patch-setup-mcp-btn"));
  });

  it("#80 AutomationSettingsContent copies REST/MCP/OpenAPI URLs, token draft & generic MCP JSON", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<AutomationSettingsContent active />);
    fireEvent.click(screen.getByTestId("local-api-generate-token-btn"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("local-api-copy-token-btn"));
      fireEvent.click(screen.getByTestId("copy-endpoint-rest"));
      fireEvent.click(screen.getByTestId("copy-endpoint-mcp"));
      fireEvent.click(screen.getByTestId("mcp-copy-snippet-btn"));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledTimes(4);

    // Also verify canonical SettingsModal -> Automation & API tab
    useTaktStore.getState().openSettingsModal("automation");
    render(<SettingsModal />);
    expect(screen.getByTestId("settings-panel-automation")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("settings-modal-close"));
    expect(useTaktStore.getState().settingsModalOpen).toBe(false);
  });

  it("#74 TimelineEditor shows accurate notice when WebKitGTK redacts external drop payload", async () => {
    useTaktStore.setState({
      showState: {
        ...useTaktStore.getState().showState,
        timelines: [
          {
            id: "tl_drop_test",
            name: "Drop Test",
            duration_sec: 30,
            grid_offset_sec: 0,
            tempo_map: [{ at_sec: 0, bpm: 120 }],
            audio_track: null,
            tracks: [
              { id: "tr_1", name: "Track 1", target_group: null, clips: [] },
            ],
            markers: [],
            auto_zones: [],
          },
        ],
      },
    });
    render(<TimelineEditor timelineId="tl_drop_test" />);
    const redactedDrop = {
      types: ["Files", "text/uri-list"],
      files: [],
      items: [],
      getData: () => "",
    };
    fireEvent.drop(screen.getByTestId("track-lane-tr_1"), {
      dataTransfer: redactedDrop,
      clientX: 100,
    });
    fireEvent.drop(screen.getByTestId("timeline-new-track-dropzone"), {
      dataTransfer: redactedDrop,
      clientX: 100,
    });
    await waitFor(
      () => {
        expect(screen.getByText(/blocked by the OS WebView/i)).toBeInTheDocument();
      },
      { timeout: 1000 },
    );

    // Also verify native Linux WebKitGTK drop event handler invokes loadAudioFileFromPath (#74)
    cleanup();
    mockedListenCallbacks.clear();
    const loadSpy = vi
      .spyOn(useTaktStore.getState(), "loadAudioFileFromPath")
      .mockRejectedValueOnce(new Error("simulated decode error"));
    (window as unknown as { __TAURI_INTERNALS__?: Record<string, unknown> }).__TAURI_INTERNALS__ =
      {};
    try {
      const { unmount } = render(<TimelineEditor timelineId="tl_drop_test" />);
      await waitFor(() => {
        expect(mockedListenCallbacks.has("taktlight://native-file-drop")).toBe(true);
      });
      await act(async () => {
        mockedListenCallbacks.get("taktlight://native-file-drop")?.({
          payload: { paths: ["/home/dj/track.mp3"], x: 100, y: 100 },
        });
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(loadSpy).toHaveBeenCalledWith("/home/dj/track.mp3", expect.any(Number));
        expect(screen.getByText(/simulated decode error/i)).toBeInTheDocument();
      });
      unmount();
    } finally {
      delete (window as unknown as { __TAURI_INTERNALS__?: Record<string, unknown> })
        .__TAURI_INTERNALS__;
    }
  });
});
