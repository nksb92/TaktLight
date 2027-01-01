import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTaktStore } from "../../store/useTaktStore";
import { seedTestFixturesInStore } from "../../test/testFixtures";
import { NumericSlider } from "../NumericSlider";
import { StudioWorkspace } from "../StudioWorkspace";
import { computePopoverCoords, NumberInput, Popover } from "../ui";

function PopoverHarness({
  placement = "bottom-start" as const,
}: {
  placement?: "bottom-start" | "bottom-end" | "top-start" | "top-end";
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  return (
    <div>
      <button
        ref={btnRef}
        type="button"
        aria-expanded={open}
        data-testid="popover-trigger"
        onClick={() => setOpen((v) => !v)}
      >
        Toggle
      </button>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={btnRef}
        placement={placement}
        testId="popover-body"
      >
        <button type="button" data-testid="popover-inner-btn">
          Inner Action
        </button>
      </Popover>
      <button type="button" data-testid="outside-btn">
        Outside
      </button>
    </div>
  );
}

describe("UI Uniformity Primitives & State-Color Grammar", () => {
  beforeEach(() => {
    useTaktStore.getState().resetForTest();
    seedTestFixturesInStore();
  });

  it("Popover clamps coordinates, flips when near viewport edges, and dismisses on Escape / outside events", () => {
    const flippedUp = computePopoverCoords({
      anchorRect: {
        left: 20,
        right: 120,
        top: 680,
        bottom: 708,
        width: 100,
        height: 28,
        x: 20,
        y: 680,
        toJSON: () => ({}),
      },
      placement: "bottom-start",
      offset: 4,
      popW: 240,
      popH: 180,
    });
    expect(flippedUp.top).toBeLessThan(680);
    expect(flippedUp.left).toBeGreaterThanOrEqual(8);

    const flippedDown = computePopoverCoords({
      anchorRect: {
        left: 1200,
        right: 1270,
        top: 12,
        bottom: 40,
        width: 70,
        height: 28,
        x: 1200,
        y: 12,
        toJSON: () => ({}),
      },
      placement: "top-end",
      offset: 4,
      popW: 240,
      popH: 180,
    });
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    expect(flippedDown.top).toBeGreaterThanOrEqual(40);
    expect(flippedDown.left).toBeLessThanOrEqual(vw - 240 - 8);

    const coordMode = computePopoverCoords({
      x: 5000,
      y: 5000,
      placement: "bottom-start",
      offset: 4,
      popW: 200,
      popH: 150,
    });
    expect(coordMode.left).toBe(vw - 200 - 8);
    expect(coordMode.top).toBe(vh - 150 - 8);

    render(<PopoverHarness />);
    const trigger = screen.getByTestId("popover-trigger");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("popover-body")).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const body = screen.getByTestId("popover-body");
    expect(body).toBeInTheDocument();
    expect(body.className).toContain("z-50");
    expect(body.className).toContain("bg-slate-dark");
    expect(body.className).toContain("rounded-panel");

    // Clicking inside popover does not close it
    fireEvent.mouseDown(screen.getByTestId("popover-inner-btn"));
    expect(screen.getByTestId("popover-body")).toBeInTheDocument();

    // Pressing Escape dismisses it
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("popover-body")).not.toBeInTheDocument();

    // Outside mousedown & pointerdown dismiss it
    fireEvent.click(trigger);
    expect(screen.getByTestId("popover-body")).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByTestId("outside-btn"));
    expect(screen.queryByTestId("popover-body")).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(screen.getByTestId("popover-body")).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByTestId("outside-btn"));
    expect(screen.queryByTestId("popover-body")).not.toBeInTheDocument();
  });

  it("NumberInput & NumericSlider revert cleanly on Escape without committing", () => {
    const onNumChange = vi.fn();
    render(
      <NumberInput
        value={5}
        min={0}
        max={10}
        integer
        testId="draft-num"
        onChange={onNumChange}
      />,
    );
    const numEl = screen.getByTestId("draft-num") as HTMLInputElement;
    fireEvent.focus(numEl);
    fireEvent.change(numEl, { target: { value: "9" } });
    fireEvent.keyDown(numEl, { key: "Escape" });
    fireEvent.blur(numEl);
    expect(onNumChange).not.toHaveBeenCalled();
    expect(numEl.value).toBe("5");

    // Enter commits once
    fireEvent.focus(numEl);
    fireEvent.change(numEl, { target: { value: "8" } });
    fireEvent.keyDown(numEl, { key: "Enter" });
    fireEvent.blur(numEl);
    expect(onNumChange).toHaveBeenCalledTimes(1);
    expect(onNumChange).toHaveBeenCalledWith(8);

    // NumericSlider Escape reverts without committing
    const onSliderChange = vi.fn();
    const onSliderCommit = vi.fn();
    render(
      <NumericSlider
        label="Fade"
        value={2}
        defaultValue={0}
        min={0}
        max={10}
        step={0.5}
        onChange={onSliderChange}
        onCommit={onSliderCommit}
      />,
    );
    const sliderNum = screen.getByLabelText("Fade value") as HTMLInputElement;
    fireEvent.focus(sliderNum);
    fireEvent.change(sliderNum, { target: { value: "7" } });
    fireEvent.keyDown(sliderNum, { key: "Escape" });
    fireEvent.blur(sliderNum);
    expect(onSliderCommit).not.toHaveBeenCalled();
    expect(sliderNum.value).toBe("2");
  });

  it("ScenePropertiesAndSettings buffers Scene Name drafts and reverts on Escape without pushing ShowCommands", async () => {
    render(<StudioWorkspace />);
    const scene = useTaktStore.getState().showState.scenes[0]!;
    const origName = scene.name;

    fireEvent.click(screen.getByTitle("Scene Properties"));
    const nameInput = screen.getByLabelText(
      "Inspector Scene Name",
    ) as HTMLInputElement;

    // Typing alone does not mutate ShowState
    fireEvent.focus(nameInput);
    fireEvent.change(nameInput, { target: { value: "Draft Unsaved Name" } });
    expect(
      useTaktStore.getState().showState.scenes.find((s) => s.id === scene.id)
        ?.name,
    ).toBe(origName);

    // Escape discards draft and keeps original ShowState
    fireEvent.keyDown(nameInput, { key: "Escape" });
    fireEvent.blur(nameInput);
    expect(nameInput.value).toBe(origName);
    expect(
      useTaktStore.getState().showState.scenes.find((s) => s.id === scene.id)
        ?.name,
    ).toBe(origName);

    // Enter commits one atomic ShowCommand
    await act(async () => {
      fireEvent.focus(nameInput);
      fireEvent.change(nameInput, { target: { value: "Committed Scene" } });
      fireEvent.keyDown(nameInput, { key: "Enter" });
      fireEvent.blur(nameInput);
      await Promise.resolve();
    });
    expect(
      useTaktStore.getState().showState.scenes.find((s) => s.id === scene.id)
        ?.name,
    ).toBe("Committed Scene");
  });
});
