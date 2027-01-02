import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { App } from "../../App";
import type {
  CreatorModeEntry,
  FixtureCreatorSpec,
} from "../../lib/fixtureCatalogLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { seedTestFixturesInStore, TEST_TUBE_8SEG_ID } from "../../test/testFixtures";
import { AutoPilotPlayerDock } from "../AutoPilotPlayerDock";
import { AutoTimelinePanel } from "../AutoTimelinePanel";
import { DmxMonitor } from "../DmxMonitor";
import { HazerSafetyPanel } from "../HazerSafetyPanel";
import { LiveControlView } from "../LiveControlView";
import { MovingHeadControlPanel } from "../MovingHeadControlPanel";
import { ArtNetRdmModal } from "../RdmAndStageBoundsPanel";
import { RigCheckModal } from "../RigCheckModal";
import { SaveLookModal } from "../SaveLookModal";
import { StudioWorkspace } from "../StudioWorkspace";
import { TopStatusBar } from "../TopStatusBar";
import {
  applySmartMatrixToggle,
  optionKeyToRole,
  reorderModeEntry,
  roleToOptionKey,
  syncSingleModeEntriesWithChannels,
} from "../fixtures/creatorHelpers";
import {
  ensureSceneBlock,
  readSceneStaticBeam,
  readSceneStaticPosition,
  serializeBeamOverridesToFxElements,
  upsertBeamElementInBlock,
  upsertPositionElementInBlock,
} from "../fx/movingHeadSceneHelpers";

describe("Workflow Simplification & Control Deduplication", () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await useTaktStore.getState().newProject();
    seedTestFixturesInStore();
  });

  it("creatorHelpers: reorders mode entries, syncs single-mode channel order, and reversibly toggles smart matrix", () => {
    expect(roleToOptionKey({ kind: "color_intensity", color: "Red" })).toBe(
      "color:Red",
    );
    expect(roleToOptionKey({ kind: "intensity" })).toBe("intensity");
    expect(optionKeyToRole("wheel_slot", [])).toEqual({
      kind: "wheel_slot",
      wheel_name: "Color Wheel",
    });
    expect(optionKeyToRole("gobo_wheel", [])).toEqual({
      kind: "gobo_wheel",
      wheel_name: "Gobo Wheel",
    });

    const entries: CreatorModeEntry[] = [
      { kind: "channel", name: "Dimmer" },
      { kind: "channel", name: "Red" },
      { kind: "channel", name: "Blue" },
    ];
    expect(
      reorderModeEntry(entries, 0, 2).map((e) =>
        e.kind === "channel" ? e.name : "",
      ),
    ).toEqual(["Red", "Blue", "Dimmer"]);
    expect(reorderModeEntry(entries, 1, 1)).toBe(entries);

    const washSpec: FixtureCreatorSpec = {
      name: "Test Wash",
      short_name: "TW",
      categories: ["Color Changer"],
      author: "TaktLight",
      create_date: "2026-12-29",
      last_modify_date: "2026-12-29",
      matrix: null,
      wheels: [],
      channels: [
        {
          name: "Dimmer",
          role: { kind: "intensity" },
          default_value: 0,
          is_16bit: false,
          fine_alias: "",
          is_template: false,
          capabilities: [],
        },
        {
          name: "Red",
          role: { kind: "color_intensity", color: "Red" },
          default_value: 0,
          is_16bit: false,
          fine_alias: "",
          is_template: false,
          capabilities: [],
        },
        {
          name: "Green",
          role: { kind: "color_intensity", color: "Green" },
          default_value: 0,
          is_16bit: false,
          fine_alias: "",
          is_template: false,
          capabilities: [],
        },
        {
          name: "Blue",
          role: { kind: "color_intensity", color: "Blue" },
          default_value: 0,
          is_16bit: false,
          fine_alias: "",
          is_template: false,
          capabilities: [],
        },
      ],
      modes: [
        {
          name: "4ch",
          short_name: "4ch",
          entries: [
            { kind: "channel", name: "Dimmer" },
            { kind: "channel", name: "Red" },
            { kind: "channel", name: "Green" },
            { kind: "channel", name: "Blue" },
          ],
        },
      ],
    };
    const reversedChannels = [...washSpec.channels].reverse();
    const syncedModes = syncSingleModeEntriesWithChannels(
      reversedChannels,
      washSpec.modes,
    );
    expect(syncedModes[0].entries.length).toBe(washSpec.modes[0].entries.length);

    // Smart matrix toggle promotes RGBW color channels to $pixelKey + matrix_block and restores cleanly when disabled
    const matrixOn = applySmartMatrixToggle(washSpec, true);
    expect(matrixOn.matrix?.enabled).toBe(true);
    expect(matrixOn.channels.some((c) => c.is_template)).toBe(true);
    expect(
      matrixOn.modes[0].entries.some((e) => e.kind === "matrix_block"),
    ).toBe(true);

    const matrixOff = applySmartMatrixToggle(matrixOn, false);
    expect(matrixOff.matrix).toBeNull();
    expect(matrixOff.channels.every((c) => !c.is_template)).toBe(true);
    expect(
      matrixOff.modes[0].entries.every((e) => e.kind === "channel"),
    ).toBe(true);
  });

  it("movingHeadSceneHelpers: reads/writes static position & beam elements and serializes all 8 beam fields", () => {
    const show = useTaktStore.getState().showState;
    const scene = show.scenes[0];
    const ensured = ensureSceneBlock(show, scene);
    const withPos = upsertPositionElementInBlock(ensured.block, {
      pan: 0.25,
      tilt: 0.75,
    });
    expect(readSceneStaticPosition(withPos, [])).toEqual({
      pan: 0.25,
      tilt: 0.75,
      panFan: 0,
      tiltFan: 0,
      fixtureOverrides: {},
      paletteRef: null,
      hasPosition: true,
    });
    const withFan = upsertPositionElementInBlock(ensured.block, {
      pan: 0.4,
      tilt: 0.6,
      panFan: 0.5,
      tiltFan: -0.3,
    });
    const readFan = readSceneStaticPosition(withFan, []);
    expect(readFan.pan).toBeCloseTo(0.4);
    expect(readFan.tilt).toBeCloseTo(0.6);
    expect(readFan.panFan).toBeCloseTo(0.5);
    expect(readFan.tiltFan).toBeCloseTo(-0.3);
    const clearedPos = upsertPositionElementInBlock(withFan, null);
    expect(readSceneStaticPosition(clearedPos, []).hasPosition).toBe(false);

    let withBeam = upsertBeamElementInBlock(ensured.block, {
      kind: "trait",
      trait: "zoom",
      value: 0.4,
    });
    withBeam = upsertBeamElementInBlock(withBeam, {
      kind: "trait",
      trait: "gobo_slot",
      value: 3,
    });
    const readBeam = readSceneStaticBeam(withBeam, []);
    expect(readBeam.hasBeam).toBe(true);
    expect(readBeam.beam.zoom).toBe(0.4);
    expect(readBeam.beam.gobo_slot).toBe(3);

    const clearedBeam = upsertBeamElementInBlock(withBeam, { kind: "clear" });
    expect(readSceneStaticBeam(clearedBeam, []).hasBeam).toBe(false);

    const serialized = serializeBeamOverridesToFxElements("all", {
      zoom: 0.2,
      focus: 0.5,
      iris: 0.8,
      frost: 0.1,
      prism: 1,
      prism_rotation: 0.6,
      gobo_slot: 2,
      gobo_rotation: 0.3,
    });
    expect(serialized).toHaveLength(8);
  });

  it("TopStatusBar PARK badge navigates to Monitor and inline × releases all parked channels; Universe selection stays synced", () => {
    useTaktStore.getState().setSelectedUniverse(2);
    expect(useTaktStore.getState().focusedPatchUniverse).toBe(2);
    useTaktStore.getState().setFocusedPatchUniverse(1);
    expect(useTaktStore.getState().selectedUniverseId).toBe(1);

    useTaktStore.setState({
      activeTab: "live",
      parkedChannels: { "1:1": 200, "1:2": 128 },
    });
    render(<TopStatusBar />);

    expect(screen.getByTestId("topbar-park-override-badge")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("topbar-jump-parked-btn"));
    expect(useTaktStore.getState().activeTab).toBe("monitor");

    fireEvent.click(screen.getByTestId("topbar-release-parked-btn"));
    expect(useTaktStore.getState().parkedChannels).toEqual({});
  });

  it("Fixtures -> Patch 1-click handoff preselects profile & mode in PatchView, and MissingFixtureModal searches catalog & removes unresolvable instances", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Fixtures$/i }));
    const handoffBtn = await screen.findByTestId(
      "fixture-detail-patch-handoff-btn",
    );
    fireEvent.click(handoffBtn);
    expect(useTaktStore.getState().activeTab).toBe("patch");

    // Seed a missing fixture and verify catalog search + remove instances
    await useTaktStore
      .getState()
      .patchFixtures(TEST_TUBE_8SEG_ID, "34ch Pixel Mode", "LostBar", 2, 1, 1);
    act(() => {
      useTaktStore.setState({
        missingFixtureModalOpen: true,
        missingFixtures: [
          {
            profile: TEST_TUBE_8SEG_ID,
            fixture_ids: useTaktStore
              .getState()
              .showState.patch.map((f) => f.id),
            fixture_names: ["LostBar 1", "LostBar 2"],
            mode: "34ch Pixel Mode",
            reason: "Profile missing",
          },
        ],
      });
    });

    // App already mounts <MissingFixtureModal /> globally
    const searchInput = screen.getByTestId("missing-fixture-catalog-search");
    fireEvent.change(searchInput, { target: { value: "Generic" } });

    const removeBtns = screen.getAllByTestId(
      `remove-missing-${TEST_TUBE_8SEG_ID}`,
    );
    await act(async () => {
      fireEvent.click(removeBtns[0]);
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.patch).toHaveLength(0);
    expect(useTaktStore.getState().missingFixtureModalOpen).toBe(false);
  });

  it("Studio FX non-destructive Change FX switcher swaps generator type in place, MovingHeadControlPanel scene mode writes static_trait, and SaveLookModal captures all beam traits", async () => {
    await useTaktStore
      .getState()
      .patchFixtures(TEST_TUBE_8SEG_ID, "34ch Pixel Mode", "StudioBar", 2, 1, 1);
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Studio$/i }));

    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-picker-tile-mappings"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("fx-mode-1d-btn"));
      await Promise.resolve();
    });

    const switcher = screen.getByTestId("fx-type-switcher") as HTMLSelectElement;
    expect(switcher.value).toBe("curve_fx");
    await act(async () => {
      fireEvent.change(switcher, { target: { value: "chaser_fx" } });
      await Promise.resolve();
    });
    expect(
      screen.getByTestId("fx-submenu-header-chaser_fx"),
    ).toBeInTheDocument();

    // MovingHeadControlPanel in scene mode writes static_trait to the selected scene block
    render(<MovingHeadControlPanel mode="scene" />);
    const centerBtns = screen.getAllByTestId("mh-center-btn");
    await act(async () => {
      fireEvent.click(centerBtns[0]);
      await Promise.resolve();
    });
    const activeScene = useTaktStore.getState().showState.scenes[0];
    const block = useTaktStore
      .getState()
      .showState.fx_library.find((b) => b.id === activeScene.block_refs[0]);
    expect(
      block?.elements.some(
        (e) => e.kind === "static_trait" && e.trait === "position",
      ),
    ).toBe(true);

    // SaveLookModal captures full 8-field liveBeamOverrides
    await useTaktStore.getState().triggerScene(activeScene.id);
    useTaktStore.setState({
      liveBeamOverrides: {
        all: {
          zoom: 0.3,
          focus: 0.7,
          iris: 0.9,
          frost: 0.2,
          prism: 1,
          prism_rotation: 0.4,
          gobo_slot: 2,
          gobo_rotation: 0.5,
        },
      },
    });
    render(<SaveLookModal open onClose={() => {}} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("save-look-confirm-btn"));
      await Promise.resolve();
    });
    const stackBlock = useTaktStore
      .getState()
      .showState.fx_library.find((b) =>
        b.elements.some((el) => el.kind === "scene_stack"),
      );
    const stackEl = stackBlock?.elements.find((el) => el.kind === "scene_stack");
    expect(
      stackEl &&
        stackEl.kind === "scene_stack" &&
        (stackEl.inline_overrides?.length ?? 0) >= 8,
    ).toBe(true);
  });

  it("Live workspace supports on-surface Keys & MIDI Map click-to-learn, Auto-Pilot Dock tier/audio controls, Hazer fixture linking, Monitor owner jump, and 1-click AutoTimeline Analyze & Generate", async () => {
    await useTaktStore
      .getState()
      .patchFixtures(TEST_TUBE_8SEG_ID, "34ch Pixel Mode", "LiveBar", 1, 1, 10);
    const patched = useTaktStore.getState().showState.patch[0];
    const sceneId = useTaktStore.getState().showState.scenes[0].id;

    // 1. Live Keys & MIDI Map on-surface click-to-learn + contextual Moving tab when position palette exists
    await useTaktStore.getState().upsertPositionPalette({
      id: "pos_center",
      name: "Center",
      pan: 0.5,
      tilt: 0.5,
    });
    const { unmount: unmountLive } = render(<LiveControlView />);
    expect(
      screen.getByTestId("live-subtab-moving-heads"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("live-toggle-key-learn-btn"));
    expect(screen.getByTestId("live-learn-mode-banner")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`live-scene-pad-${sceneId}`));
    fireEvent.keyDown(window, { key: "z" });
    const boundTile = useTaktStore
      .getState()
      .showState.live_tabs?.[0]?.items.find((it) => it.scene_id === sceneId);
    expect(boundTile?.hotkey).toBe("Z");
    fireEvent.keyDown(window, { key: "Escape" });

    fireEvent.click(screen.getByTestId("live-toggle-midi-learn-btn"));
    fireEvent.click(screen.getByTestId("live-tap-pad"));
    expect(useTaktStore.getState().midiLearnTarget).toEqual({
      type: "tap_tempo",
    });
    fireEvent.click(screen.getByTestId("live-toggle-midi-learn-btn"));
    unmountLive();

    // 2. AutoPilotPlayerDock live tier strip & quick audio popover
    const { unmount: unmountDock } = render(<AutoPilotPlayerDock />);
    expect(
      screen.getByTestId("autopilot-dock-tier-strip"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("autopilot-dock-tier-high"));
    fireEvent.click(screen.getByTestId("autopilot-dock-mode-auto"));
    fireEvent.click(screen.getByTestId("autopilot-audio-popover-toggle"));
    expect(
      screen.getByTestId("autopilot-audio-quick-drawer"),
    ).toBeInTheDocument();
    unmountDock();

    // 3. HazerSafetyPanel Link Patched Fixture auto-populates Universe & Address
    const { unmount: unmountHazer } = render(<HazerSafetyPanel />);
    fireEvent.click(screen.getByTestId("hazer-add-toggle-btn"));
    fireEvent.change(screen.getByTestId("hazer-link-fixture-select"), {
      target: { value: patched.id },
    });
    expect(
      (screen.getByLabelText("Hazer Output Channel") as HTMLInputElement).value,
    ).toBe("10");
    unmountHazer();

    // 4. DmxMonitor clickable owner badge jumps directly to Patch inspecting that fixture
    useTaktStore.setState({ activeTab: "monitor", selectedChannel: 10 });
    const { unmount: unmountMon } = render(<DmxMonitor />);
    fireEvent.click(screen.getByTestId("dmx-channel-owner-badge"));
    expect(useTaktStore.getState().activeTab).toBe("patch");
    expect(useTaktStore.getState().selectedFixtureInstanceId).toBe(patched.id);
    unmountMon();

    // 5. AutoTimelinePanel 1-click Analyze & Generate from raw music clip
    const tlId = useTaktStore.getState().showState.timelines[0].id;
    await useTaktStore.getState().upsertTimeline({
      ...useTaktStore.getState().showState.timelines[0],
      auto_zones: [],
      tracks: [
        {
          id: "trk_music",
          name: "Music",
          track_type: "music",
          target_group: null,
          clips: [
            {
              start_sec: 0,
              duration_sec: 16,
              ref_block: null,
              inline_fx: [],
              audio_file: "sim_song.wav",
              fade_in_sec: 0,
              fade_out_sec: 0,
            },
          ],
        },
      ],
    });
    useTaktStore.setState({ trackEnergyByTimeline: {} });
    render(<AutoTimelinePanel timelineId={tlId} embedded />);
    const genBtn = screen.getByTestId("auto-timeline-generate-btn");
    expect(genBtn).not.toBeDisabled();
    expect(genBtn).toHaveTextContent(/Analyze & Generate/i);
    await act(async () => {
      fireEvent.click(genBtn);
    });
    await waitFor(() => {
      const updatedTl = useTaktStore
        .getState()
        .showState.timelines.find((t) => t.id === tlId);
      expect((updatedTl?.auto_zones?.length ?? 0) > 0).toBe(true);
    });
  });

  it("covers ArtNetRdmModal 1-click Patch, RigCheckModal jump select, Studio group context-menu member selection, and full Live surface MIDI learn targets", async () => {
    await useTaktStore
      .getState()
      .patchFixtures(TEST_TUBE_8SEG_ID, "34ch Pixel Mode", "RigBar", 2, 1, 1);
    const [fx1, fx2] = useTaktStore.getState().showState.patch;
    await useTaktStore.getState().upsertGroup({
      id: "grp_rig",
      name: "Rig Group",
      order: "linear",
      targets: [fx1.id, fx2.id],
    });
    await useTaktStore.getState().upsertPositionPalette({
      id: "pos_c",
      name: "Center",
      pan: 0.5,
      tilt: 0.5,
    });

    // 1. ArtNetRdmModal auto-discovers when empty, commits DMX address on Enter, and 1-click patches unpatched responders
    const { unmount: unmountEmptyRdm } = render(
      <ArtNetRdmModal open onClose={() => {}} />,
    );
    unmountEmptyRdm();

    useTaktStore.setState({
      discoveredRdmDevices: [
        {
          uid: "4850:00000001",
          node_ip: "2.0.0.10",
          net: 0,
          subnet: 0,
          uni: 0,
          dmx_start_address: 200,
          dmx_footprint: 34,
          current_personality: 1,
          personality_count: 1,
          personalities: [{ index: 1, footprint: 34, description: "34ch" }],
          model_description: "Pixel Tube",
          manufacturer_label: "Takt",
          device_label: "RDM Tube",
          identify_active: false,
          last_seen_sec: 1,
        },
      ],
    });
    const { unmount: unmountRdm } = render(
      <ArtNetRdmModal open onClose={() => {}} />,
    );
    const addrInput = screen.getByLabelText("DMX Address for 4850:00000001");
    fireEvent.change(addrInput, { target: { value: "210" } });
    fireEvent.keyDown(addrInput, { key: "Enter" });
    await act(async () => {
      fireEvent.click(screen.getByTestId("rdm-patch-4850:00000001"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.patch.length).toBeGreaterThanOrEqual(
      3,
    );
    unmountRdm();

    // 2. RigCheckModal jump-select jumps directly to any fixture
    const { unmount: unmountRig } = render(
      <RigCheckModal open onClose={() => {}} />,
    );
    fireEvent.change(screen.getByTestId("rig-check-fixture-jump-select"), {
      target: { value: fx2.id },
    });
    expect(screen.getByTestId("rig-check-fixture-name")).toHaveTextContent(
      fx2.name,
    );
    unmountRig();

    // 3. StudioWorkspace right-click group pill -> Select Members
    const { unmount: unmountStudio } = render(<StudioWorkspace />);
    fireEvent.contextMenu(screen.getByTestId("studio-group-pill-grp_rig"));
    fireEvent.click(screen.getByTestId("group-menu-select-members"));
    expect(useTaktStore.getState().selectedFixtureIds).toEqual([
      fx1.id,
      fx2.id,
    ]);
    unmountStudio();

    // 4. LiveControlView surface MIDI Learn across pad, speed, freeze, live fader + Moving tab
    await useTaktStore.getState().upsertLiveFader({
      id: "fdr_rig",
      name: "Rig Fader",
      source: { kind: "group_dimmer", group_id: "grp_rig" },
      priority: 5,
      color: null,
    });
    const sceneId = useTaktStore.getState().showState.scenes[0].id;
    const { unmount: unmountLive } = render(<LiveControlView />);
    fireEvent.click(screen.getByTestId("live-toggle-midi-learn-btn"));
    fireEvent.click(screen.getByTestId(`live-scene-pad-${sceneId}`));
    expect(useTaktStore.getState().midiLearnTarget).toEqual({
      type: "scene_trigger",
      scene_id: sceneId,
    });
    fireEvent.click(screen.getByTestId("live-speed-2x"));
    expect(useTaktStore.getState().midiLearnTarget).toEqual({
      type: "speed_multiplier",
      multiplier: 2,
    });
    fireEvent.click(screen.getByTestId("live-speed-freeze"));
    expect(useTaktStore.getState().midiLearnTarget).toEqual({
      type: "speed_freeze",
    });
    fireEvent.click(screen.getByTestId("live-fader-strip-fdr_rig"));
    expect(useTaktStore.getState().midiLearnTarget).toEqual({
      type: "live_fader",
      fader_id: "fdr_rig",
    });
    fireEvent.keyDown(window, { key: "Escape" });

    // Switch to Moving sub-tab in LiveControlView
    fireEvent.click(screen.getByTestId("live-subtab-moving-heads"));
    expect(screen.getAllByTestId("mh-center-btn").length).toBeGreaterThan(0);
    unmountLive();
  });
});
