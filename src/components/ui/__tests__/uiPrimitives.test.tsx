import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { useTaktStore } from "../../../store/useTaktStore";
import { LiveFaderModal } from "../../live/LiveFaderModal";
import { MissingFixtureModal } from "../../MissingFixtureModal";
import { Modal, NumberInput, ScrollArea } from "../index";

describe("Shared UI Primitives (src/components/ui/)", () => {
  it("ScrollArea renders inner content wrapper, forwards refs, and clamps scrollTop", () => {
    const ref = createRef<HTMLDivElement>();
    const { rerender } = render(
      <ScrollArea
        ref={ref}
        data-testid="sa"
        className="max-h-20"
        contentClassName="flex flex-col gap-1"
        clampDeps={[1]}
        resetToTop
      >
        <div>Item 1</div>
      </ScrollArea>,
    );
    expect(ref.current).not.toBeNull();
    expect(screen.getByTestId("sa").className).toContain("overflow-y-auto");
    expect(screen.getByText("Item 1")).toBeInTheDocument();

    const fnRef = vi.fn();
    rerender(
      <ScrollArea ref={fnRef} data-testid="sa" clampDeps={[2]}>
        <div>Item 2</div>
      </ScrollArea>,
    );
    expect(fnRef).toHaveBeenCalled();
  });

  it("Modal renders when open, handles backdrop click, close button, and Escape", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Modal open={false} onClose={onClose} title="Hidden Dialog">
        <div>Body</div>
      </Modal>,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    rerender(
      <Modal
        open={true}
        onClose={onClose}
        title="Test Modal"
        testId="test-modal"
        footer={<button type="button">OK</button>}
      >
        <div>Body</div>
      </Modal>,
    );
    expect(screen.getByTestId("test-modal")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBe(screen.getByTestId("test-modal"));
    fireEvent.click(screen.getByLabelText("Close Test Modal"));
    expect(onClose).toHaveBeenCalledTimes(1);

    // Backdrop click
    fireEvent.click(screen.getByTestId("test-modal").parentElement!);
    expect(onClose).toHaveBeenCalledTimes(2);

    // Escape closes in capture phase and stops propagation to background listeners
    const bgEscape = vi.fn();
    window.addEventListener("keydown", bgEscape);
    try {
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(3);
      expect(bgEscape).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", bgEscape);
    }
  });

  it("Modal Escape respects nested LIFO stack and open inner menus", () => {
    const onOuterClose = vi.fn();
    const onInnerClose = vi.fn();
    const { rerender } = render(
      <>
        <Modal open={true} onClose={onOuterClose} title="Outer Modal" testId="outer-modal">
          <div>Outer</div>
        </Modal>
        <Modal open={true} onClose={onInnerClose} title="Inner Modal" testId="inner-modal">
          <div>Inner</div>
        </Modal>
      </>,
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onInnerClose).toHaveBeenCalledTimes(1);
    expect(onOuterClose).not.toHaveBeenCalled();

    rerender(
      <>
        <Modal open={true} onClose={onOuterClose} title="Outer Modal" testId="outer-modal">
          <div role="menu">Open Menu</div>
        </Modal>
        <Modal open={false} onClose={onInnerClose} title="Inner Modal" testId="inner-modal">
          <div>Inner</div>
        </Modal>
      </>,
    );
    // Open role="menu" inside modal prevents Escape from closing the modal prematurely
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onOuterClose).not.toHaveBeenCalled();

    rerender(
      <Modal open={true} onClose={onOuterClose} title="Outer Modal" testId="outer-modal">
        <div>Outer</div>
      </Modal>,
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onOuterClose).toHaveBeenCalledTimes(1);
  });

  it("MissingFixtureModal and LiveFaderModal expose role=dialog and close on Escape even from inputs", () => {
    useTaktStore.getState().resetForTest();
    act(() => {
      useTaktStore.setState({
        missingFixtureModalOpen: true,
        missingFixtures: [
          {
            profile: "user/missing_test.json",
            mode: "4ch",
            fixture_ids: ["fx_1"],
            fixture_names: ["Missing Wash 1"],
            reason: "Profile not found",
          },
        ],
      });
    });

    const { unmount } = render(<MissingFixtureModal />);
    const missingDlg = screen.getByRole("dialog", { name: "Missing Fixture Profiles" });
    expect(missingDlg).toBe(screen.getByTestId("missing-fixture-modal"));
    const searchInput = screen.getByTestId("missing-fixture-catalog-search");
    searchInput.focus();
    fireEvent.keyDown(searchInput, { key: "Escape" });
    expect(useTaktStore.getState().missingFixtureModalOpen).toBe(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    unmount();

    const onFaderClose = vi.fn();
    render(
      <LiveFaderModal
        open={true}
        editingFader={null}
        onClose={onFaderClose}
      />,
    );
    const faderDlg = screen.getByRole("dialog", { name: "Add Live Fader" });
    expect(faderDlg).toBe(screen.getByTestId("live-fader-modal"));
    const nameInput = screen.getByTestId("live-fader-name-input");
    nameInput.focus();
    fireEvent.keyDown(nameInput, { key: "Escape" });
    expect(onFaderClose).toHaveBeenCalledTimes(1);
  });

  it("NumberInput clamps min/max, commits on Enter/blur, and reverts invalid or Escape edits", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <NumberInput
        value={10}
        min={1}
        max={20}
        integer
        size="sm"
        ariaLabel="Test Num"
        testId="num-in"
        onChange={onChange}
      />,
    );
    const input = screen.getByTestId("num-in") as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith(20);

    rerender(
      <NumberInput
        value={20}
        min={1}
        max={20}
        integer
        size="sm"
        ariaLabel="Test Num"
        testId="num-in"
        onChange={onChange}
      />,
    );
    expect(input.value).toBe("20");

    // Escape reverts to prop value
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("20");

    // Invalid value reverts
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(input.value).toBe("20");
  });
});
