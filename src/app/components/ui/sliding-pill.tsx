import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

// The pill behind a segmented control's chosen button, which slides when the choice changes. The
// control is the element that gets `ref` and data-sliding; its buttons mark the choice with
// aria-pressed. The first placement does not animate.
export function useSlidingPill<T extends HTMLElement>(choice: unknown) {
  const ref = useRef<T>(null);
  const [place, setPlace] = useState<{ style: CSSProperties; ready: boolean } | null>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const measure = () => {
      const active = root.querySelector<HTMLElement>(':scope > button[aria-pressed="true"]');
      if (!active) {
        setPlace(null);
        return;
      }
      const style = { width: active.offsetWidth, height: active.offsetHeight, borderRadius: getComputedStyle(active).borderRadius, transform: `translate(${active.offsetLeft}px, ${active.offsetTop}px)` };
      setPlace((current) => ({ style, ready: Boolean(current) }));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(root);
    return () => observer?.disconnect();
  }, [choice]);
  const pill = place ? <span aria-hidden="true" className="segment-pill" data-ready={place.ready || undefined} style={place.style} /> : null;
  return { ref, pill };
}
