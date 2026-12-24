import { useEffect, useRef, useState, type ReactNode } from "react";

/** Which scroll indicators should show for a scrollable container.
 * Pure so it is unit-testable (jsdom has no layout). */
export function overflowState(
  scrollWidth: number,
  clientWidth: number,
  scrollLeft: number,
): { left: boolean; right: boolean } {
  const scrollable = scrollWidth > clientWidth + 1;
  return {
    left: scrollable && scrollLeft > 1,
    right: scrollable && scrollLeft < scrollWidth - clientWidth - 1,
  };
}

/** Horizontal-scroll container with a "scroll →" affordance (#45): on
 * narrow screens users otherwise can't tell columns continue off-screen. */
export default function TableScrollWrapper({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hasRight, setHasRight] = useState(false);

  const update = () => {
    const el = ref.current;
    if (el) setHasRight(overflowState(el.scrollWidth, el.clientWidth, el.scrollLeft).right);
  };
  useEffect(() => {
    update();
    window.addEventListener("resize", update);
    // Content can widen without a window resize (e.g. data loads): observe the
    // table itself, since the scroll box keeps its size when its content grows.
    const observer = new ResizeObserver(update);
    if (ref.current) {
      observer.observe(ref.current);
      if (ref.current.firstElementChild) observer.observe(ref.current.firstElementChild);
    }
    return () => {
      window.removeEventListener("resize", update);
      observer.disconnect();
    };
  }, []);

  return (
    <div className="relative">
      <div
        ref={ref}
        tabIndex={0}
        className="overflow-x-auto focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
        onScroll={update}
      >
        {children}
      </div>
      {hasRight && (
        <>
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-bg/90 to-transparent"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-mono text-[10px] text-dim"
          >
            scroll →
          </span>
        </>
      )}
    </div>
  );
}
