import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FixtureBuilder } from "../FixtureBuilder";
import { PatchView } from "../PatchView";
import { useTaktStore } from "../../store/useTaktStore";
import { buildOflFixtureJson, createDefaultBuilderDraft } from "../../lib/oflBuilder";
import { seedTestFixturesInStore } from "../../test/testFixtures";

async function resetStore() {
  useTaktStore.setState({
    showState: {
      ...useTaktStore.getState().showState,
      read_only_newer_version: false,
      patch: [],
      network_outputs: {
        ...useTaktStore.getState().showState.network_outputs,
        universes: [
          {
            id: 1,
            review_output: false,
            protocol: {
              protocol: "art_net",
              mode: { mode: "broadcast" },
              net: 0,
              subnet: 0,
              uni: 0,
            },
          },
          {
            id: 2,
            review_output: true,
            protocol: {
              protocol: "art_net",
              mode: { mode: "broadcast" },
              net: 0,
              subnet: 0,
              uni: 1,
            },
          },
        ],
      },
    },
    selectedFixtureId: null,
    selectedFixtureInstanceId: null,
    focusedPatchUniverse: 1,
    rolloverEnabled: false,
    crossProtocolWarning: false,
  });
  seedTestFixturesInStore();
  await useTaktStore.getState().loadFixtures();
}

describe("Batch 2 Coverage — FixtureBuilder & Rust-Backed Creator", () => {
  beforeEach(async () => {
    await resetStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("covers 3-column Fixtures workspace search, filters, favorites, clone, export, and import", async () => {
    const createUrlSpy = vi.fn(() => "blob:mock-ofl");
    const revokeUrlSpy = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      value: createUrlSpy,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: revokeUrlSpy,
      configurable: true,
      writable: true,
    });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    const { unmount } = render(<FixtureBuilder />);
    await waitFor(() => {
      expect(screen.getByTestId("fixtures-workspace")).toBeInTheDocument();
      expect(screen.getByTestId("fixtures-db-stats")).toBeInTheDocument();
    });

    // Search, clear search, source filters, category, channel count, and favorites
    const searchInput = screen.getByTestId("fixture-db-search-input");
    fireEvent.change(searchInput, { target: { value: "Stairville" } });
    await waitFor(() => {
      expect(
        screen.getByTestId("catalog-item-qlcplus/stairville/mh_x25_led_spot"),
      ).toBeInTheDocument();
    });
    fireEvent.click(screen.getByLabelText("Clear search"));
    fireEvent.click(screen.getByTestId("fixture-source-filter-ofl"));
    fireEvent.click(screen.getByTestId("fixture-source-filter-qlcplus"));
    fireEvent.click(screen.getByTestId("fixture-source-filter-custom"));
    fireEvent.click(screen.getByTestId("fixture-source-filter-standard"));
    fireEvent.click(screen.getByTestId("fixture-source-filter-all"));

    fireEvent.change(screen.getByTestId("fixture-channel-filter"), {
      target: { value: "1-8" },
    });
    fireEvent.change(screen.getByTestId("fixture-channel-filter"), {
      target: { value: "9-24" },
    });
    fireEvent.change(screen.getByTestId("fixture-channel-filter"), {
      target: { value: "25-64" },
    });
    fireEvent.change(screen.getByTestId("fixture-channel-filter"), {
      target: { value: "65+" },
    });
    fireEvent.change(screen.getByTestId("fixture-channel-filter"), {
      target: { value: "all" },
    });
    fireEvent.change(screen.getByTestId("fixture-category-filter"), {
      target: { value: "Moving Head" },
    });
    fireEvent.change(screen.getByTestId("fixture-category-filter"), {
      target: { value: "all" },
    });

    // Inspect offline QLC+ item, star it, switch mode tab, add to project, and export JSON
    const mhItem = await screen.findByTestId(
      "catalog-item-qlcplus/stairville/mh_x25_led_spot",
    );
    fireEvent.click(mhItem);
    await waitFor(() => {
      expect(screen.getByTestId("fixture-detail-mode-1")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("fixture-detail-mode-1"));
    fireEvent.click(screen.getByLabelText("Toggle Favorite"));
    fireEvent.click(screen.getByTestId("fixture-favorites-filter-btn"));
    fireEvent.click(screen.getByTestId("fixture-source-filter-all"));

    const mhAfter = await screen.findByTestId(
      "catalog-item-qlcplus/stairville/mh_x25_led_spot",
    );
    fireEvent.contextMenu(mhAfter);
    fireEvent.click(screen.getByTestId("fixture-detail-export-btn"));
    await waitFor(() => {
      expect(createUrlSpy).toHaveBeenCalled();
    });
    expect(clickSpy).toHaveBeenCalled();
    expect(revokeUrlSpy).toHaveBeenCalled();

    // Import valid & invalid OFL JSON files via file input
    const fileInput = screen.getByTestId("fixtures-import-input");
    const validOfl = buildOflFixtureJson(createDefaultBuilderDraft());
    const validFile = new File([validOfl], "imported_bar.json", {
      type: "application/json",
    });
    Object.defineProperty(validFile, "arrayBuffer", {
      value: async () => new TextEncoder().encode(validOfl).buffer,
    });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [validFile] } });
      await Promise.resolve();
    });

    const badFile = new File(["{ bad"], "broken.json", {
      type: "application/json",
    });
    Object.defineProperty(badFile, "arrayBuffer", {
      value: async () => new TextEncoder().encode("{ bad").buffer,
    });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [badFile] } });
      await Promise.resolve();
    });

    unmount();
  });

  it("covers FixtureCreatorView templates, matrix X/Y/Z, channels, 16-bit, capability ranges, wheels, modes, and discard guard", async () => {
    render(<FixtureBuilder />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("fixtures-create-custom-btn"));
      await Promise.resolve();
    });
    expect(await screen.findByTestId("fixture-creator-view")).toBeInTheDocument();

    // Switch through templates: pixel bar (matrix) & moving head (wheels)
    await act(async () => {
      fireEvent.click(screen.getByTestId("creator-template-pixel_bar_8"));
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: /Advanced \(Z\)/i }));
    const numInputs = screen.getAllByRole("spinbutton");
    fireEvent.change(numInputs[0], { target: { value: "4" } });
    fireEvent.change(numInputs[1], { target: { value: "2" } });
    fireEvent.change(numInputs[2], { target: { value: "2" } });
    fireEvent.change(screen.getByDisplayValue(/Per Pixel/i), {
      target: { value: "perChannel" },
    });

    // Toggle matrix off and back on
    fireEvent.click(screen.getByTestId("creator-matrix-switch"));
    fireEvent.click(screen.getByTestId("creator-matrix-switch"));

    // Load Moving Head template and edit wheel slots, channels, ranges, and modes
    await act(async () => {
      fireEvent.click(screen.getByTestId("creator-template-moving_head_spot"));
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: /Add Slot/i }));
    fireEvent.click(screen.getByTestId("creator-add-channel-btn"));

    // Expand capability ranges on first channel and add/edit/remove range
    const rangeButtons = screen.getAllByTitle("Edit DMX Capability Ranges");
    fireEvent.click(rangeButtons[0]);
    fireEvent.click(screen.getByRole("button", { name: /Add Range/i }));

    // Reorder channels and add/remove a DMX mode
    const upButtons = screen.getAllByLabelText("Move channel up");
    fireEvent.click(upButtons[1]);
    const downButtons = screen.getAllByLabelText("Move channel down");
    fireEvent.click(downButtons[0]);

    fireEvent.click(screen.getByTestId("creator-add-mode-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("creator-validation-badge")).toHaveTextContent(
        /OFL VALID/i,
      );
    });

    // Unsaved-changes guard on Back
    fireEvent.click(screen.getByTestId("creator-back-btn"));
    expect(screen.getByTestId("confirm-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirm-modal-confirm-btn"));
    expect(await screen.findByTestId("fixtures-workspace")).toBeInTheDocument();
  });
});

describe("Batch 2 Coverage — PatchView", () => {
  beforeEach(async () => {
    await resetStore();
    const summaries = useTaktStore.getState().fixtureSummaries;
    const prof = summaries[0];
    if (prof) {
      await useTaktStore.getState().patchFixtures(
        prof.id,
        prof.modes[0].name,
        "Bar",
        1,
        1,
        1,
      );
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("covers universe navigation, shortcuts, protocol popover, review output, split warning, and read-only banner", async () => {
    // Patch a split fixture straddling U1 -> U2 and enable read_only_newer_version
    const prof = useTaktStore.getState().fixtureSummaries[0]!;
    await useTaktStore.getState().setRolloverEnabled(true);
    await useTaktStore.getState().patchFixtures(
      prof.id,
      prof.modes[0].name,
      "SplitFx",
      1,
      1,
      510,
    );
    await useTaktStore.getState().setRolloverEnabled(false);
    useTaktStore.setState((s) => ({
      showState: { ...s.showState, read_only_newer_version: true },
    }));

    render(<PatchView />);

    // Read-only banner & cross-protocol split warning
    expect(screen.getByText(/Opened in read-only mode/i)).toBeInTheDocument();
    expect(screen.getByText(/CROSS PROTOCOL SPLIT/i)).toBeInTheDocument();

    // Toggle Dual View to see U2 and mark Universe 2 reviewed, then return to Single View
    fireEvent.click(screen.getByTestId("patch-dual-view-toggle"));
    const reviewBtn = screen.getByText(/Review output/i);
    fireEvent.click(reviewBtn);
    fireEvent.click(screen.getByTestId("patch-dual-view-toggle"));

    // Universe protocol popover: Art-Net Net/Sub/Uni -> sACN -> Art-Net -> Done
    fireEvent.click(screen.getByTestId("universe-protocol-btn-1"));
    const protoPopover = screen.getByTestId("universe-protocol-popover-1");
    expect(protoPopover).toBeInTheDocument();

    fireEvent.change(within(protoPopover).getByLabelText("Universe 1 ArtNet Net"), {
      target: { value: "2" },
    });
    fireEvent.change(within(protoPopover).getByLabelText("Universe 1 ArtNet Subnet"), {
      target: { value: "3" },
    });
    fireEvent.change(within(protoPopover).getByLabelText("Universe 1 ArtNet Uni"), {
      target: { value: "4" },
    });

    // Switch to sACN
    fireEvent.change(within(protoPopover).getByLabelText("Universe 1 Protocol"), {
      target: { value: "sacn" },
    });
    fireEvent.change(within(protoPopover).getByLabelText("Universe 1 sACN Universe"), {
      target: { value: "7" },
    });
    fireEvent.change(within(protoPopover).getByLabelText("Universe 1 sACN Priority"), {
      target: { value: "120" },
    });

    // Switch back to Art-Net and close popover
    fireEvent.change(within(protoPopover).getByLabelText("Universe 1 Protocol"), {
      target: { value: "art_net" },
    });
    fireEvent.click(within(protoPopover).getByText("Done"));

    // Resolve split fixtures
    fireEvent.click(screen.getByTestId("resolve-split-fixtures-button"));

    // Navigate universes via attached Universe tab bar (+ Universe -> U3, click U1) & keyboard shortcuts
    fireEvent.click(screen.getByTestId("patch-add-universe-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("patch-universe-tab-3")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("patch-universe-tab-1"));

    // Keyboard shortcuts: PageDown, PageUp, R, Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y
    fireEvent.keyDown(window, { key: "PageDown" });
    fireEvent.keyDown(window, { key: "PageUp" });
    fireEvent.keyDown(window, { key: "r" });
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "y", ctrlKey: true });
  });

  it("covers pointer drag move, click-to-move, ghost preview, context menu, calibration, and XML export/import", async () => {
    const createUrlSpy = vi.fn(() => "blob:mock-xml");
    const revokeUrlSpy = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      value: createUrlSpy,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: revokeUrlSpy,
      configurable: true,
      writable: true,
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<PatchView />);

    const fx = useTaktStore.getState().showState.patch[0]!;

    // Click empty cell to set start address
    fireEvent.click(screen.getByTestId("patch-u1-ch100"));

    // Click-to-move via Right Inspector "Pick Address on Grid" button -> hover cell -> Escape cancel
    fireEvent.click(screen.getByTestId("inspector-pick-grid-btn"));
    fireEvent.mouseEnter(screen.getByTestId("patch-u1-ch120"));
    expect(within(screen.getByTestId("patch-moving-indicator")).getByRole("button", { name: /^Cancel$/i })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });

    // Click-to-move again -> click target cell
    fireEvent.click(screen.getByTestId("inspector-pick-grid-btn"));
    fireEvent.mouseEnter(screen.getByTestId("patch-u1-ch200"));
    fireEvent.click(screen.getByTestId("patch-u1-ch200"));
    await waitFor(() => {
      expect(useTaktStore.getState().showState.patch[0]?.address).toBe(200);
    });

    // Pointer drag move on cell with mocked elementFromPoint
    const targetCell = screen.getByTestId("patch-u1-ch250");
    const origElemFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn(() => targetCell);
    try {
      const ownedCell = screen.getByTestId("patch-u1-ch200");
      fireEvent(
        ownedCell,
        new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: 10 }),
      );
      fireEvent(
        window,
        new MouseEvent("pointermove", { bubbles: true, clientX: 50, clientY: 50 }),
      );
      fireEvent(
        window,
        new MouseEvent("pointerup", { bubbles: true, clientX: 50, clientY: 50 }),
      );
    } finally {
      document.elementFromPoint = origElemFromPoint;
    }
    await waitFor(() => {
      expect(useTaktStore.getState().showState.patch[0]?.address).toBe(250);
    });

    // Context menu on fixture block -> Move Fixture -> Cancel Move
    const patchBlock = screen.getByTestId(`patch-block-${fx.id}`);
    fireEvent.contextMenu(patchBlock, { clientX: 40, clientY: 40 });
    const ctxMenu = screen.getByTestId("patch-fixture-context-menu");
    expect(ctxMenu).toBeInTheDocument();
    fireEvent.click(within(ctxMenu).getByText("Move Fixture"));
    fireEvent.click(within(screen.getByTestId("patch-moving-indicator")).getByRole("button", { name: /^Cancel$/i }));

    // Context menu on grid cell -> dismiss via window click
    const movedCell = screen.getByTestId("patch-u1-ch250");
    fireEvent.contextMenu(movedCell, { clientX: 40, clientY: 40 });
    expect(screen.getByTestId("patch-fixture-context-menu")).toBeInTheDocument();
    fireEvent.click(window);

    // Calibration fields
    fireEvent.change(screen.getByLabelText("Gamma"), { target: { value: "2.6" } });
    fireEvent.change(screen.getByLabelText("Min Dimmer DMX"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Max Dimmer DMX"), { target: { value: "240" } });
    fireEvent.change(screen.getByLabelText("White Mode"), { target: { value: "add" } });
    fireEvent.change(screen.getByLabelText("White Gain"), { target: { value: "1.2" } });

    // Export/import XML lives in File menu / store (not duplicated inside PatchView)
    const exported = await useTaktStore.getState().exportShowXml();
    await useTaktStore.getState().importShowXml(exported);
    expect(useTaktStore.getState().patchToast).toMatch(/Imported/i);
    void createUrlSpy;
    void revokeUrlSpy;

    // Context menu Unpatch
    const curFx = useTaktStore.getState().showState.patch[0];
    if (curFx) {
      fireEvent.contextMenu(screen.getByTestId(`patch-block-${curFx.id}`), {
        clientX: 20,
        clientY: 20,
      });
      fireEvent.click(within(screen.getByTestId("patch-fixture-context-menu")).getByText("Unpatch"));
    }
  });
});
