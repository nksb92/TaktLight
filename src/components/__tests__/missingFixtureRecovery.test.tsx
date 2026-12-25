import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import App from "../../App";
import {
  buildOflFixtureJson,
  createDefaultBuilderDraft,
  getDefaultShippedFixtures,
} from "../../lib/oflBuilder";
import { useTaktStore } from "../../store/useTaktStore";

describe("Missing Fixture Recovery, Error Toast, and RLCV3 Dimmer Modes", () => {
  beforeEach(() => {
    useTaktStore.setState({
      patchToast: null,
      missingFixtures: [],
      missingFixtureModalOpen: false,
    });
  });

  it("renders severity-aware global toasts for info and error messages", () => {
    render(<App />);
    act(() => {
      useTaktStore.setState({ patchToast: "Patched Tube 1 at U1.001" });
    });
    const infoToast = screen.getByTestId("global-toast");
    expect(infoToast).toHaveAttribute("data-severity", "info");
    expect(infoToast).toHaveTextContent(/Patched Tube 1/i);

    act(() => {
      useTaktStore.setState({
        patchToast: "Failed to open project: fixture profile not found",
      });
    });
    const errToast = screen.getByTestId("global-toast");
    expect(errToast).toHaveAttribute("data-severity", "error");
    expect(errToast).toHaveTextContent(/Failed to open project/i);
    fireEvent.click(screen.getByTestId("global-toast-dismiss"));
    expect(screen.queryByTestId("global-toast")).not.toBeInTheDocument();
  });

  it("opens MissingFixtureModal when snapshot reports missing_fixtures and remaps to standard RLCV3", async () => {
    render(<App />);
    const baseShow = structuredClone(useTaktStore.getState().showState);
    baseShow.patch = [
      {
        id: "fx_missing_1",
        profile: "user/nonexistent_fixture.json",
        mode: "4ch Mode",
        name: "Missing Bar",
        universe: 1,
        address: 1,
        channel_count: 4,
        grid_pos: { x: 0.5, y: 0.5, rotation: 0, scale_x: 0.3, scale_y: 0.05 },
        calibration: {
          gamma: 2.2,
          min_dimmer_dmx: 0,
          max_dimmer_dmx: 255,
          white_mode: "replace",
          white_gain: 1,
        },
      },
    ];

    act(() => {
      useTaktStore.getState().applyShowSnapshot(
        {
          revision: 2,
          show: baseShow,
          compiled_cells: [],
          can_undo: false,
          can_redo: false,
          rollover_enabled: true,
          toast: "Imported show with 1 fixture(s) missing OFL profiles",
          cross_protocol_warning: false,
          missing_fixtures: [
            {
              profile: "user/nonexistent_fixture.json",
              mode: "4ch Mode",
              fixture_ids: ["fx_missing_1"],
              fixture_names: ["Missing Bar"],
              reason: "missing_profile",
            },
          ],
        },
        { markClean: true, replaceBanks: true },
      );
    });

    expect(screen.getByTestId("missing-fixture-modal")).toBeInTheDocument();
    expect(
      screen.getByTestId("missing-fixture-row-user/nonexistent_fixture.json"),
    ).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Remap$/i }));
      await Promise.resolve();
    });

    const state = useTaktStore.getState();
    expect(state.missingFixtures).toHaveLength(0);
    expect(state.showState.patch[0].profile).toBe("standard/rlcv3.json");
  });

  it("ships RLCV3 with RGB+Dimmer, Dimmer+RGB, and RGB Only modes and supports dimmerPosition in OFL builder", () => {
    const shipped = getDefaultShippedFixtures();
    const rlcv3 = shipped.find((f) => f.summary.id === "standard/rlcv3.json");
    expect(rlcv3).toBeDefined();
    expect(rlcv3!.expanded_modes).toHaveLength(24);

    const rgbDim = rlcv3!.expanded_modes.find(
      (m) => m.name === "1 Segment (RGB + Dimmer)",
    );
    const dimRgb = rlcv3!.expanded_modes.find(
      (m) => m.name === "1 Segment (Dimmer + RGB)",
    );
    const rgbOnly = rlcv3!.expanded_modes.find(
      (m) => m.name === "1 Segment (RGB Only)",
    );
    expect(rgbDim?.channels.map((c) => c.name)).toEqual([
      "Red Seg1_1",
      "Green Seg1_1",
      "Blue Seg1_1",
      "Master Dimmer",
    ]);
    expect(dimRgb?.channels.map((c) => c.name)).toEqual([
      "Master Dimmer",
      "Red Seg1_1",
      "Green Seg1_1",
      "Blue Seg1_1",
    ]);
    expect(rgbOnly?.channels.map((c) => c.name)).toEqual([
      "Red Seg1_1",
      "Green Seg1_1",
      "Blue Seg1_1",
    ]);

    const draft = createDefaultBuilderDraft();
    draft.includeMasterDimmer = true;
    draft.includeStrobe = false;
    draft.dimmerPosition = "end";
    const json = JSON.parse(buildOflFixtureJson(draft)) as {
      modes: Array<{ channels: unknown[] }>;
    };
    const channels = json.modes[0].channels;
    expect(channels[channels.length - 1]).toBe("Master Dimmer");
  });
});
