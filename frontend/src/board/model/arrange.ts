import { isValidKey, keyBetween } from "./fractionalIndex";

type Ordered = { id: string; z: string };

/**
 * Bring forward (1) or send backward (-1): each selected item swaps places
 * with the unselected item just above (or below) it. `items` is one layer
 * of one tab in drawing order, bottom first. Returns new z keys only for
 * the items that need one; unselected items never change.
 */
export function arrangeKeys(
  items: readonly Ordered[],
  isSelected: (id: string) => boolean,
  direction: 1 | -1,
): Map<string, string> {
  const order = [...items];
  let moved = false;
  const swap = (i: number, j: number) => {
    [order[i], order[j]] = [order[j], order[i]];
    moved = true;
  };
  if (direction === 1) {
    for (let i = order.length - 2; i >= 0; i -= 1) {
      if (isSelected(order[i].id) && !isSelected(order[i + 1].id)) swap(i, i + 1);
    }
  } else {
    for (let i = 1; i < order.length; i += 1) {
      if (isSelected(order[i].id) && !isSelected(order[i - 1].id)) swap(i, i - 1);
    }
  }
  const result = new Map<string, string>();
  if (!moved) return result;

  const key = (z: string) => (isValidKey(z) ? z : null);
  let previous: string | null = null;
  for (let i = 0; i < order.length; i += 1) {
    const item = order[i];
    if (!isSelected(item.id)) {
      previous = key(item.z) ?? previous;
      continue;
    }
    let next: string | null = null;
    for (let j = i + 1; j < order.length; j += 1) {
      if (!isSelected(order[j].id)) {
        next = key(order[j].z);
        break;
      }
    }
    // Two items added at the same moment can share a key; then there is no
    // room between them, so take a key above the lower one (rare).
    if (previous !== null && next !== null && !(previous < next)) next = null;
    const current = key(item.z);
    const fits: boolean =
      current !== null && (previous === null || previous < current) && (next === null || current < next);
    const z: string = fits && current !== null ? current : keyBetween(previous, next);
    if (z !== item.z) result.set(item.id, z);
    previous = z;
  }
  return result;
}
