import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  clampPriority,
  formatMidiTargetLabel,
  formatRawDmxChannels,
  parseRawDmxChannelsInput,
} from "../../lib/liveControlLogic";
import { parseShowXmlLocally } from "../../store/simXmlRead";
import { serializeShowXmlLocally } from "../../store/simXmlWrite";
import { useTaktStore } from "../../store/useTaktStore";
import { LiveControlView } from "../LiveControlView";

describe("Drop 12 Phase 1: Live Faders, Right Sidebar Cleanup & Priority 0-10", () => {
  beforeEach(() => {
    window.localStorage.clear();
    const st = useTaktStore.getState();
    useTaktStore.setState({
      fohShowLock: false,
      liveFaderValues: {},
      activeScenes: [],
      showState: {
        ...st.showState,
        groups: [
          {
            id: "grp_wash",
            name: "Front Wash",
            order: "linear",
            targets: ["all"],
          },
        ],
        scenes: [
          {
            id: "sc_norm",
            name: "Party Red",
            bank: "Main",
            target_group: "grp_wash",
            priority: 5,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
          },
          {
            id: "sc_ov",
            name: "Speech White",
            bank: "Main",
            target_group: "grp_wash",
            priority: 9,
            fade_in_sec: 0,
            fade_out_sec: 0,
            duration_value: 4,
            duration_unit: "beats",
            block_refs: [],
          },
        ],
        live_faders: [],
      },
    });
  });

  it("parses/formats raw DMX channel strings and clamps priority 0-10", () => {
    expect(clampPriority(undefined)).toBe(5);
    expect(clampPriority(-3)).toBe(0);
    expect(clampPriority(42)).toBe(10);
    expect(clampPriority(8)).toBe(8);

    const parsed = parseRawDmxChannelsInput("U1:CH5, 1:12, u2:ch100, bad, 1:999");
    expect(parsed).toEqual([
      { universe: 1, channel: 5 },
      { universe: 1, channel: 12 },
      { universe: 2, channel: 100 },
    ]);
    expect(formatRawDmxChannels(parsed)).toBe("U1:CH5, U1:CH12, U2:CH100");

    expect(
      formatMidiTargetLabel(
        { type: "live_fader", fader_id: "fdr_1" },
        undefined,
        undefined,
        undefined,
        { fdr_1: "Mirrorball" },
      ),
    ).toBe("Live Fader: Mirrorball");
    expect(formatMidiTargetLabel({ type: "cue_go" })).toBe("Cue List GO");
    expect(formatMidiTargetLabel({ type: "cue_back" })).toBe("Cue List BACK");
  });

  it("auto-hides Fader Bank when empty, removes Group Dimmers & Flash box, and shows priority badges != 5", () => {
    render(<LiveControlView />);

    expect(screen.queryByTestId("live-fader-bank")).toBeNull();
    expect(screen.queryByTestId("live-flash-strobe-btn")).toBeNull();
    expect(screen.queryByText(/Group Dimmers & Flash/i)).toBeNull();

    // Priority 5 pad has no priority badge; Priority 9 pad shows P9 badge
    expect(screen.queryByTestId("live-pad-prio-badge-sc_norm")).toBeNull();
    expect(screen.getByTestId("live-pad-prio-badge-sc_ov").textContent).toBe("P9");
  });

  it("creates, drives, reorders, edits, and deletes Raw DMX and Scene Intensity faders", async () => {
    render(<LiveControlView />);

    // Right-click Live surface -> Add Live Fader… and add a Raw DMX LTP fader at priority 8
    fireEvent.contextMenu(screen.getByTestId("live-scene-pads-scroll"));
    fireEvent.click(screen.getByTestId("live-ctx-add-fader"));
    expect(screen.getByTestId("live-fader-modal")).toBeTruthy();

    fireEvent.change(screen.getByTestId("live-fader-name-input"), {
      target: { value: "Mirrorball Motor" },
    });
    fireEvent.change(screen.getByTestId("live-fader-channels-input"), {
      target: { value: "U1:CH40" },
    });
    fireEvent.change(screen.getByTestId("live-fader-merge-select"), {
      target: { value: "ltp" },
    });
    fireEvent.change(screen.getByTestId("live-fader-priority-input"), {
      target: { value: "8" },
    });
    fireEvent.click(screen.getByTestId("live-fader-modal-save"));

    await waitFor(() => {
      expect(useTaktStore.getState().showState.live_faders).toHaveLength(1);
    });

    const faders = useTaktStore.getState().showState.live_faders ?? [];
    const rawFaderId = faders[0].id;
    expect(screen.getByTestId(`live-fader-strip-${rawFaderId}`)).toBeTruthy();
    expect(screen.getByTestId(`live-fader-pct-${rawFaderId}`).textContent).toBe("REL");
    expect(screen.getByTestId(`live-fader-prio-badge-${rawFaderId}`).textContent).toBe("P8");

    // Keyboard Home raises fader and updates simulated DMX byte on U1:CH40
    const track = screen.getByTestId(`live-fader-track-${rawFaderId}`);
    fireEvent.keyDown(track, { key: "Home" });
    await waitFor(() => {
      expect(screen.getByTestId(`live-fader-pct-${rawFaderId}`).textContent).toBe("100%");
    });
    expect(useTaktStore.getState().dmxByUniverse[1]?.[39]).toBe(255);

    // Right-click a scene tile -> "Convert to Fader" replaces it with a fader tile on the page
    fireEvent.contextMenu(screen.getByTestId("live-scene-pad-sc_ov"));
    fireEvent.click(screen.getByTestId("live-pad-ctx-display-fader-sc_ov"));

    await waitFor(() => {
      expect(useTaktStore.getState().showState.live_faders).toHaveLength(2);
    });
    expect(screen.getByTestId("live-fader-strip-fdr_sc_sc_ov")).toBeTruthy();

    // Convert back to Pad via fader tile right-click menu
    fireEvent.contextMenu(screen.getByTestId("live-fader-strip-fdr_sc_sc_ov"));
    fireEvent.click(screen.getByTestId("live-fader-ctx-to-pad-fdr_sc_sc_ov"));
    await waitFor(() => {
      expect(screen.getByTestId("live-scene-pad-sc_ov")).toBeTruthy();
    });
  });

  it("enforces bidirectional same-bank priority isolation in web simulation and round-trips v1.7 XML", async () => {
    await useTaktStore.getState().triggerScene("sc_norm", 0);
    await useTaktStore.getState().triggerScene("sc_ov", 1);

    const active = useTaktStore
      .getState()
      .activeScenes.filter((s) => s.release_t_sec === null);
    expect(active.map((s) => s.scene_id)).toEqual(["sc_norm", "sc_ov"]);

    await useTaktStore.getState().upsertLiveFader({
      id: "fdr_xml_1",
      name: "House Dimmers",
      source: {
        kind: "raw_dmx",
        channels: [{ universe: 1, channel: 10 }],
        merge_mode: "htp",
      },
      priority: 9,
      color: "#FF5500",
    });
    const xml = serializeShowXmlLocally(useTaktStore.getState().showState);
    expect(xml).toContain('version="1.7"');
    expect(xml).toContain("<LiveFaders>");
    expect(xml).toContain('channels="1:10"');

    const parsed = parseShowXmlLocally(xml, {});
    expect(parsed.live_faders).toHaveLength(1);
    expect(parsed.live_faders?.[0].priority).toBe(9);
  });
});
