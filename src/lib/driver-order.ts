/**
 * The order a driver arranges his deliveries in, by dragging the cards. `sequence` is the list of
 * order ids he left, first to last; the functions are shared by the server and his screen.
 */

/** Longest saved list: far above what one driver carries at once. */
export const MAX_SEQUENCE = 500;

/**
 * Puts `orders` (given in the usual order, newest first) in the driver's own order. Orders he has
 * not placed yet (just given to him) stay on top, and the ones still postponed stay at the bottom.
 */
export function arrange<T extends { id: number; waiting: boolean }>(orders: T[], sequence: number[]): T[] {
  const place = new Map(sequence.map((id, i) => [id, i]));
  const ready = orders.filter((o) => !o.waiting);
  return [
    ...ready.filter((o) => !place.has(o.id)),
    ...ready.filter((o) => place.has(o.id)).sort((a, b) => place.get(a.id)! - place.get(b.id)!),
    ...orders.filter((o) => o.waiting),
  ];
}

/**
 * The full list after `moved` was rearranged. When only some orders were on screen (a day filter),
 * they trade places among themselves and the others keep theirs. Unknown or repeated ids are ignored.
 */
export function mergeSequence(full: number[], moved: number[]): number[] {
  const known = new Set(full);
  const next = [...new Set(moved)].filter((id) => known.has(id));
  const shown = new Set(next);
  let i = 0;
  return full.map((id) => (shown.has(id) ? next[i++] : id));
}

/** The list with the item at `from` taken out and put back at `to`. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
