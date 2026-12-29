import { type DependencyList, type RefObject, useEffect } from "react";

export interface UseClampScrollOptions {
  /**
   * When true, resets `scrollTop = 0` whenever `deps` change (ideal for tab,
   * pad-size, or filter switches where WebKitGTK 4.1 leaves stale `scrollTop`).
   */
  resetToTop?: boolean;
}

/**
 * Clamps or resets `scrollTop` on dynamic scroll containers to prevent Linux
 * WebKitGTK 4.1 from trapping scrolled content unreachably above the top edge
 * when a container's content shrinks (`scrollHeight <= clientHeight`).
 */
export function useClampScroll<T extends HTMLElement>(
  ref: RefObject<T | null>,
  deps: DependencyList,
  options: UseClampScrollOptions = {},
): void {
  const { resetToTop = false } = options;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const clamp = () => {
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      if (el.scrollTop > maxScroll) {
        el.scrollTop = maxScroll;
      }
    };

    if (resetToTop) {
      el.scrollTop = 0;
    } else {
      clamp();
    }

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      clamp();
    });
    observer.observe(el);
    const firstChild = el.firstElementChild;
    if (firstChild) {
      observer.observe(firstChild);
    }
    return () => {
      observer.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, resetToTop, ...deps]);
}
