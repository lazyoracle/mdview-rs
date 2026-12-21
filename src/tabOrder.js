// Where a tab dragged along its own tab bar lands. A "slot" is a gap between
// tabs: 0 is before the first tab, `tabs.length` is after the last.

// The slot nearest to pointer x, given the left/right edges of every tab in the
// bar (the dragged one included): the pointer passes a tab once it is beyond
// that tab's midpoint.
export function insertionSlot(rects, x) {
  let slot = 0;
  for (const { left, right } of rects) {
    if (x > (left + right) / 2) slot += 1;
    else break;
  }
  return slot;
}

// Dropping the tab at index `from` into its own two neighbouring slots is a no-op.
export function slotChangesOrder(from, slot) {
  return slot !== from && slot !== from + 1;
}

// A copy of `items` with the item at `from` moved into `slot` (a slot counted
// before the item is removed).
export function moveItem(items, from, slot) {
  if (!Number.isInteger(from) || from < 0 || from >= items.length || !slotChangesOrder(from, slot)) return items;
  const next = items.slice();
  const [item] = next.splice(from, 1);
  next.splice(slot > from ? slot - 1 : slot, 0, item);
  return next;
}

// While a tab is dragged, the tab bar scrolls when the pointer nears an end.
export const EDGE_ZONE = 56; // px from an end where scrolling starts
export const MAX_SPEED = 18; // px per tick (about 1,000 px/s) at or past the end

// How far to scroll the strip on each tick for a pointer at `x`: negative to
// the left, positive to the right, 0 away from the ends. It grows towards an end
// and stays at the maximum beyond it, so pushing past the bar keeps scrolling.
export function edgeScroll(x, { left, right }, zone = EDGE_ZONE, max = MAX_SPEED) {
  const width = right - left;
  if (!(width > 0) || !Number.isFinite(x)) return 0;
  const reach = Math.min(zone, width / 3);
  if (x < left + reach) return -Math.ceil(max * Math.min(1, (left + reach - x) / reach));
  if (x > right - reach) return Math.ceil(max * Math.min(1, (x - (right - reach)) / reach));
  return 0;
}

export const TICK_MS = 16;
const LONGEST_PAUSE_MS = 100;

// The distance to scroll for a per-tick `step` after `elapsed` ms. Timers in a
// covered or busy window fire late, so the distance follows the clock rather
// than counting ticks; a long pause is capped so it never becomes a leap.
export function scrollDistance(step, elapsed) {
  if (!step || !(elapsed > 0)) return 0;
  const distance = Math.round((step * Math.min(elapsed, LONGEST_PAUSE_MS)) / TICK_MS);
  return distance || Math.sign(step);
}
