import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EDGE_ZONE, MAX_SPEED, edgeScroll, insertionSlot, moveItem, scrollDistance, slotChangesOrder } from './tabOrder.js';

// Three tabs 100px wide with a 6px gap: [6,106] [112,212] [218,318].
const rects = [
  { left: 6, right: 106 },
  { left: 112, right: 212 },
  { left: 218, right: 318 }
];

test('picks the slot before the first tab when the pointer is left of everything', () => {
  assert.equal(insertionSlot(rects, -20), 0);
  assert.equal(insertionSlot(rects, 6), 0);
  assert.equal(insertionSlot(rects, 40), 0);
});

test('picks the slot after the last tab when the pointer is right of everything', () => {
  assert.equal(insertionSlot(rects, 300), 3);
  assert.equal(insertionSlot(rects, 900), 3);
});

test('splits each tab at its midpoint', () => {
  assert.equal(insertionSlot(rects, 57), 1);
  assert.equal(insertionSlot(rects, 100), 1);
  assert.equal(insertionSlot(rects, 109), 1);
  assert.equal(insertionSlot(rects, 150), 1);
  assert.equal(insertionSlot(rects, 170), 2);
  assert.equal(insertionSlot(rects, 270), 3);
});

test('handles a single tab and an empty strip', () => {
  assert.equal(insertionSlot([{ left: 6, right: 106 }], 20), 0);
  assert.equal(insertionSlot([{ left: 6, right: 106 }], 90), 1);
  assert.equal(insertionSlot([], 50), 0);
});

test('handles two tabs', () => {
  const two = rects.slice(0, 2);
  assert.equal(insertionSlot(two, 10), 0);
  assert.equal(insertionSlot(two, 110), 1);
  assert.equal(insertionSlot(two, 200), 2);
});

test('only the slots right beside the dragged tab leave the order alone', () => {
  assert.equal(slotChangesOrder(1, 0), true);
  assert.equal(slotChangesOrder(1, 1), false);
  assert.equal(slotChangesOrder(1, 2), false);
  assert.equal(slotChangesOrder(1, 3), true);
  assert.equal(slotChangesOrder(0, 0), false);
  assert.equal(slotChangesOrder(0, 1), false);
  assert.equal(slotChangesOrder(0, 2), true);
  assert.equal(slotChangesOrder(2, 3), false);
});

test('moves an item forwards and backwards', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 0, 3), ['b', 'c', 'a', 'd']);
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 0, 4), ['b', 'c', 'd', 'a']);
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c']);
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 2, 1), ['a', 'c', 'b', 'd']);
});

test('moving to a slot beside the item itself changes nothing', () => {
  const items = ['a', 'b', 'c'];
  assert.deepEqual(moveItem(items, 1, 1), items);
  assert.deepEqual(moveItem(items, 1, 2), items);
  assert.deepEqual(moveItem(['a'], 0, 0), ['a']);
  assert.deepEqual(moveItem(['a'], 0, 1), ['a']);
});

test('does not modify the array it is given', () => {
  const items = ['a', 'b', 'c'];
  moveItem(items, 0, 3);
  assert.deepEqual(items, ['a', 'b', 'c']);
});

test('leaves the array alone for an item that is not in it', () => {
  assert.deepEqual(moveItem(['a', 'b'], -1, 1), ['a', 'b']);
  assert.deepEqual(moveItem(['a', 'b'], 5, 0), ['a', 'b']);
});

// A tab strip from x=100 to x=600.
const strip = { left: 100, right: 600 };

test('does not scroll while the pointer is away from the edges', () => {
  assert.equal(edgeScroll(350, strip), 0);
  assert.equal(edgeScroll(100 + EDGE_ZONE, strip), 0);
  assert.equal(edgeScroll(600 - EDGE_ZONE, strip), 0);
});

test('scrolls faster the closer the pointer is to an edge', () => {
  assert.equal(edgeScroll(100 + EDGE_ZONE / 2, strip), -Math.ceil(MAX_SPEED / 2));
  assert.equal(edgeScroll(600 - EDGE_ZONE / 2, strip), Math.ceil(MAX_SPEED / 2));
  assert.ok(edgeScroll(120, strip) < edgeScroll(140, strip), 'left edge: closer is more negative');
  assert.ok(edgeScroll(580, strip) > edgeScroll(560, strip), 'right edge: closer is larger');
});

test('scrolls at full speed at and beyond an edge', () => {
  assert.equal(edgeScroll(100, strip), -MAX_SPEED);
  assert.equal(edgeScroll(-300, strip), -MAX_SPEED);
  assert.equal(edgeScroll(600, strip), MAX_SPEED);
  assert.equal(edgeScroll(1400, strip), MAX_SPEED);
});

test('scrolls slowly the moment the pointer enters the zone', () => {
  assert.equal(edgeScroll(100 + EDGE_ZONE - 1, strip), -1);
  assert.equal(edgeScroll(600 - EDGE_ZONE + 1, strip), 1);
});

test('keeps a middle of the strip still when the strip is narrow', () => {
  const narrow = { left: 0, right: 90 };
  assert.equal(edgeScroll(45, narrow), 0);
  assert.ok(edgeScroll(10, narrow) < 0);
  assert.ok(edgeScroll(80, narrow) > 0);
});

test('does nothing for an empty strip or an unusable position', () => {
  assert.equal(edgeScroll(10, { left: 50, right: 50 }), 0);
  assert.equal(edgeScroll(10, { left: 80, right: 20 }), 0);
  assert.equal(edgeScroll(Number.NaN, strip), 0);
});

test('scrolls a step per 16ms tick, however often the timer actually runs', () => {
  assert.equal(scrollDistance(10, 16), 10);
  assert.equal(scrollDistance(10, 32), 20);
  assert.equal(scrollDistance(-10, 32), -20);
  assert.equal(scrollDistance(10, 8), 5);
});

test('caps the distance after a long pause, such as a throttled timer', () => {
  assert.equal(scrollDistance(16, 1000), scrollDistance(16, 100));
  assert.ok(scrollDistance(18, 1000) < 18 * 10, 'a one-second pause is not a one-second jump');
});

test('always moves at least a pixel when it should scroll at all', () => {
  assert.equal(scrollDistance(1, 1), 1);
  assert.equal(scrollDistance(-1, 1), -1);
  assert.equal(scrollDistance(0, 50), 0);
  assert.equal(scrollDistance(5, 0), 0);
  assert.equal(scrollDistance(5, Number.NaN), 0);
});
