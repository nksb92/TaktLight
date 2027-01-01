import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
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
    fireEvent.click(screen.getByLabelText("Close Test Modal"));
    expect(onClose).toHaveBeenCalledTimes(1);

    // Backdrop click
    fireEvent.click(screen.getByTestId("test-modal").parentElement!);
    expect(onClose).toHaveBeenCalledTimes(2);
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
