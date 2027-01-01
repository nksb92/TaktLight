import {
  type DependencyList,
  type HTMLAttributes,
  type ReactNode,
  forwardRef,
  useRef,
} from "react";
import { useClampScroll } from "../../lib/useClampScroll";

export interface ScrollAreaProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  /**
   * Optional classes applied to the inner layout wrapper (e.g. `flex flex-col gap-2`).
   * Keeping flex layout on the inner wrapper prevents Linux WebKitGTK 4.1 from
   * miscalculating scroll height on `flex-col overflow-y-auto` containers.
   */
  contentClassName?: string;
  /** Dependencies that trigger scrollTop clamping or reset. */
  clampDeps?: DependencyList;
  /** Reset `scrollTop = 0` whenever `clampDeps` change (e.g. tab/filter switch). */
  resetToTop?: boolean;
}

export const ScrollArea = forwardRef<HTMLDivElement, ScrollAreaProps>(
  function ScrollArea(
    {
      children,
      className = "",
      contentClassName,
      clampDeps = [],
      resetToTop = false,
      ...rest
    },
    forwardedRef,
  ) {
    const internalRef = useRef<HTMLDivElement | null>(null);
    useClampScroll(internalRef, clampDeps, { resetToTop });

    const setRefs = (node: HTMLDivElement | null) => {
      internalRef.current = node;
      if (typeof forwardedRef === "function") {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    };

    return (
      <div
        ref={setRefs}
        className={`overflow-y-auto ${className}`.trim()}
        {...rest}
      >
        {contentClassName ? (
          <div className={contentClassName}>{children}</div>
        ) : (
          children
        )}
      </div>
    );
  },
);

