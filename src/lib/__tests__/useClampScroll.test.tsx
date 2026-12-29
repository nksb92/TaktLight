import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { useClampScroll } from "../useClampScroll";

function ScrollBox({
  dep,
  resetToTop = false,
  onRef,
}: {
  dep: string;
  resetToTop?: boolean;
  onRef: (el: HTMLDivElement | null) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useClampScroll(ref, [dep], { resetToTop });
  return (
    <div
      ref={(node) => {
        ref.current = node;
        onRef(node);
      }}
      data-testid="scroll-box"
    >
      <div>content</div>
    </div>
  );
}

describe("useClampScroll (#79 / #84 WebKitGTK scrollTop guard)", () => {
  it("resets scrollTop to 0 when resetToTop is true and deps change", () => {
    let el: HTMLDivElement | null = null;
    const { rerender } = render(
      <ScrollBox dep="tab1" resetToTop onRef={(n) => (el = n)} />,
    );
    expect(el).not.toBeNull();
    el!.scrollTop = 240;
    rerender(<ScrollBox dep="tab2" resetToTop onRef={(n) => (el = n)} />);
    expect(el!.scrollTop).toBe(0);
  });

  it("clamps scrollTop to maxScroll when content shrinks via ResizeObserver", () => {
    let observerCb: ResizeObserverCallback | null = null;
    const disconnect = vi.fn();
    const observe = vi.fn();
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        observerCb = cb;
      }
      observe = observe;
      unobserve = vi.fn();
      disconnect = disconnect;
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);

    try {
      let el: HTMLDivElement | null = null;
      const { unmount } = render(
        <ScrollBox dep="a" resetToTop={false} onRef={(n) => (el = n)} />,
      );
      expect(el).not.toBeNull();
      Object.defineProperty(el!, "scrollHeight", { value: 200, configurable: true });
      Object.defineProperty(el!, "clientHeight", { value: 180, configurable: true });
      el!.scrollTop = 150;

      act(() => {
        observerCb?.([], {} as ResizeObserver);
      });
      expect(el!.scrollTop).toBe(20);

      unmount();
      expect(disconnect).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
