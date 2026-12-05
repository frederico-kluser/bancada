import { useCallback, useState } from 'react';

/** Tracks an element's width with a ResizeObserver (callback ref with cleanup). */
export function useElementWidth<T extends HTMLElement>(initial = 0): [(node: T | null) => (() => void) | undefined, number] {
  const [width, setWidth] = useState(initial);
  const ref = useCallback((node: T | null) => {
    if (!node) return undefined;
    const measure = () => setWidth(Math.round(node.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}
