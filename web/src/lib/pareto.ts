export interface ParetoPoint {
  id: string;
  /** Higher is better (speed). */
  x: number;
  /** Higher is better (accuracy). */
  y: number;
}

/**
 * Non-dominated points when maximising both x and y. A point is on the
 * frontier when no other point is at least as good on both axes and strictly
 * better on one. Returned sorted by x ascending (so y is descending).
 */
export function paretoFrontier<T extends ParetoPoint>(points: readonly T[]): T[] {
  const valid = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const sorted = [...valid].sort((a, b) => b.x - a.x || b.y - a.y);
  const frontier: T[] = [];
  let bestY = Number.NEGATIVE_INFINITY;
  for (const point of sorted) {
    if (point.y > bestY) {
      frontier.push(point);
      bestY = point.y;
    }
  }
  return frontier.reverse();
}

/** Mean of the defined values, or undefined when there are none. */
export function mean(values: ReadonlyArray<number | undefined>): number | undefined {
  const defined = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (defined.length === 0) return undefined;
  return defined.reduce((sum, v) => sum + v, 0) / defined.length;
}
