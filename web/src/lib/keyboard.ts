/** Which arrow keys move through a one-dimensional list. */
export type NavAxis = 'horizontal' | 'both';

function stepFor(key: string, axis: NavAxis): 1 | -1 | 0 {
  if (key === 'ArrowRight' || (axis === 'both' && key === 'ArrowDown')) return 1;
  if (key === 'ArrowLeft' || (axis === 'both' && key === 'ArrowUp')) return -1;
  return 0;
}

/**
 * The index an arrow, Home or End key moves to in a list of `length` items,
 * or null when the key does not navigate. `current` may be -1 (nothing active
 * yet). Without `wrap` the index stops at either end.
 */
export function keyToIndex(
  key: string,
  current: number,
  length: number,
  { wrap = false, axis = 'both' }: { wrap?: boolean; axis?: NavAxis } = {},
): number | null {
  if (length <= 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return length - 1;
  const step = stepFor(key, axis);
  if (step === 0) return null;
  if (wrap) return (((current + step) % length) + length) % length;
  return Math.min(length - 1, Math.max(0, current + step));
}
