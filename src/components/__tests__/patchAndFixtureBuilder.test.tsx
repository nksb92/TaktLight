import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import App from "../../App";
import { PatchView } from "../PatchView";
import { useTaktStore } from "../../store/useTaktStore";
import { seedTestFixturesInStore } from "../../test/testFixtures";

describe("PatchView & FixtureBuilder Normal Usage", () => {
  beforeEach(() => {
    useTaktStore.getState().resetForTest();
    seedTestFixturesInStore();
  });

  it("bulk-patches fixtures, rejects colliding addresses, unpatches with Undo, and switches universe protocol", async () => {
    render(<PatchView />);

    // Bulk patch 3 tubes starting at U1.001 (34ch each -> 1..34, 35..68, 69..102)
    fireEvent.change(screen.getByLabelText("Name Prefix"), {
      target: { value: "Stage Tube" },
    });
    fireEvent.change(screen.getByLabelText("Fixture Count"), {
      target: { value: "3" },
    });
    fireEvent.change(screen.getByLabelText("Start Address"), {
      target: { value: "1" },
    });
    await act(async () => {
      fireEvent.click(screen.getByText(/Patch Fixtures/i));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.patch).toHaveLength(3);
    expect(useTaktStore.getState().showState.patch[1].address).toBe(35);
    expect(useTaktStore.getState().showState.patch[2].address).toBe(69);

    // Attempt to patch on occupied address U1.010 -> auto-advances past collision to U1.103 (zero overlap)
    fireEvent.change(screen.getByLabelText("Fixture Count"), {
      target: { value: "1" },
    });
    fireEvent.change(screen.getByLabelText("Start Address"), {
      target: { value: "10" },
    });
    await act(async () => {
      fireEvent.click(screen.getByText(/Patch Fixtures/i));
      await Promise.resolve();
    });
    const afterCollisionPatch = useTaktStore.getState().showState.patch;
    expect(afterCollisionPatch).toHaveLength(4);
    expect(afterCollisionPatch[3].address).toBe(103);

    // Unpatch first fixture via row right-click menu and Undo restores it
    const firstId = useTaktStore.getState().showState.patch[0].id;
    fireEvent.contextMenu(screen.getByTestId(`patch-block-${firstId}`));
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Unpatch Stage Tube 1"));
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.patch).toHaveLength(3);
    await act(async () => {
      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.patch).toHaveLength(4);

    // Switch Universe 1 protocol from Art-Net to sACN and update sACN Universe + Priority
    fireEvent.click(screen.getByTestId("universe-protocol-btn-1"));
    expect(screen.getByTestId("universe-protocol-popover-1")).toBeInTheDocument();
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Universe 1 Protocol"), {
        target: { value: "sacn" },
      });
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Universe 1 sACN Universe"), {
        target: { value: "5" },
      });
      fireEvent.change(screen.getByLabelText("Universe 1 sACN Priority"), {
        target: { value: "150" },
      });
      await Promise.resolve();
    });
    const u1Proto = useTaktStore
      .getState()
      .showState.network_outputs.universes.find((u) => u.id === 1)?.protocol;
    expect(u1Proto?.protocol).toBe("sacn");
    if (u1Proto?.protocol === "sacn") {
      expect(u1Proto.sacn_universe).toBe(5);
      expect(u1Proto.priority).toBe(150);
    }
  }, 120000);

  it("builds a multi-mode custom fixture in Rust-backed Creator, saves to user library, and deletes it", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Fixtures$/i }));

    await act(async () => {
      fireEvent.click(screen.getByTestId("fixtures-create-custom-btn"));
      await Promise.resolve();
    });
    fireEvent.change(await screen.findByTestId("creator-name-input"), {
      target: { value: "Custom Dual Mode Bar" },
    });
    fireEvent.click(screen.getByTestId("creator-add-mode-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("creator-validation-badge")).toHaveTextContent(
        /OFL VALID/i,
      );
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId("creator-save-btn"));
      await Promise.resolve();
    });

    const saved = useTaktStore
      .getState()
      .fixtureSummaries.find((f) => f.name === "Custom Dual Mode Bar");
    expect(saved).toBeDefined();
    expect(saved!.modes.length).toBeGreaterThanOrEqual(2);

    // Delete the custom user fixture cleanly via right-click (confirmed via ConfirmModal)
    await waitFor(() => {
      expect(screen.getByTestId("fixture-details-column")).toHaveTextContent(
        "Custom Dual Mode Bar",
      );
    });
    fireEvent.contextMenu(screen.getByTestId("fixture-details-column"));
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Delete Custom Dual Mode Bar"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Delete Fixture$/i }));
      await Promise.resolve();
    });
    expect(
      useTaktStore
        .getState()
        .fixtureSummaries.some((f) => f.name === "Custom Dual Mode Bar"),
    ).toBe(false);
  });

  it("supports Raw OFL JSON import/editing and preserves matrix template channel order in Creator", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Fixtures$/i }));
    await act(async () => {
      fireEvent.click(screen.getByTestId("fixtures-create-custom-btn"));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(await screen.findByTestId("creator-template-pixel_bar_8"));
      await Promise.resolve();
    });
    fireEvent.click(screen.getByTestId("creator-raw-tab"));
    const raw = (await screen.findByTestId(
      "creator-raw-json-input",
    )) as HTMLTextAreaElement;
    const parsed = JSON.parse(raw.value) as {
      modes: Array<{
        channels: Array<string | { insert?: string; templateChannels?: string[] }>;
      }>;
    };
    const matrixInsert = parsed.modes[0].channels.find(
      (c): c is { insert?: string; templateChannels?: string[] } =>
        typeof c === "object" && c !== null && c.insert === "matrixChannels",
    );
    expect(matrixInsert?.templateChannels).toEqual([
      "Red $pixelKey",
      "Green $pixelKey",
      "Blue $pixelKey",
      "White $pixelKey",
    ]);
  });

  it("assigns, auto-detects, undoes, and exports Auto-Pilot fixture categories in Patch View", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /^Patch$/i }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Patch Fixtures$/i }));
      await Promise.resolve();
    });

    const firstFx = useTaktStore.getState().showState.patch[0];
    expect(firstFx).toBeDefined();
    expect(firstFx.role).toBeUndefined();

    // Auto-detect assigns role from OFL metadata and renders badge
    await act(async () => {
      fireEvent.click(screen.getByTestId("patch-auto-detect-roles-btn"));
      await Promise.resolve();
    });
    const detected = useTaktStore.getState().showState.patch[0];
    expect(detected.role).toBe("pixel_bar");
    expect(screen.getByTestId(`fixture-role-badge-${detected.id}`).textContent).toBe("PIXEL");

    // Manual override via dropdown + XML round-trip
    await act(async () => {
      fireEvent.change(screen.getByTestId("fixture-role-select"), {
        target: { value: "blinder" },
      });
      await Promise.resolve();
    });
    expect(useTaktStore.getState().showState.patch[0].role).toBe("blinder");
    const xml = await useTaktStore.getState().exportShowXml();
    expect(xml).toContain('role="blinder"');

    // Undo reverts back to pixel_bar
    await act(async () => {
      await useTaktStore.getState().undoShow();
    });
    expect(useTaktStore.getState().showState.patch[0].role).toBe("pixel_bar");
  });
});
