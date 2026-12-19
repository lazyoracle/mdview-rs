import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SPLIT_MIN_PANE, clampSplitRatio, ratioFromPointer, savedNumber } from './layout.js';

test('keeps a split ratio that leaves both panes wide enough', () => {
  assert.equal(clampSplitRatio(0.4, 1000), 0.4);
  assert.equal(clampSplitRatio(0.5, 1000), 0.5);
});

test('stops either pane getting narrower than the minimum', () => {
  const min = SPLIT_MIN_PANE / 1000;
  assert.equal(clampSplitRatio(0.05, 1000), min);
  assert.equal(clampSplitRatio(0.99, 1000), 1 - min);
  assert.equal(clampSplitRatio(-3, 1000), min);
});

test('falls back to an even split when there is no room or no value', () => {
  assert.equal(clampSplitRatio(0.2, 500), 0.5);
  assert.equal(clampSplitRatio(0.2, 0), 0.5);
  assert.equal(clampSplitRatio(Number.NaN, 1000), 0.5);
  assert.equal(clampSplitRatio(undefined, 1000), 0.5);
});

test('turns a pointer position into a ratio of the workspace', () => {
  assert.equal(ratioFromPointer(400, { left: 100, width: 600 }), 0.5);
  assert.equal(ratioFromPointer(100, { left: 100, width: 600 }), 0);
});

test('reads a saved number, or the fallback when nothing usable was saved', () => {
  assert.equal(savedNumber('300', 260), 300);
  assert.equal(savedNumber('0.4', 0.5), 0.4);
  // Number(null) is 0, which must not count as a saved value.
  assert.equal(savedNumber(null, 260), 260);
  assert.equal(savedNumber('', 260), 260);
  assert.equal(savedNumber('  ', 260), 260);
  assert.equal(savedNumber('wide', 260), 260);
  assert.equal(savedNumber('Infinity', 260), 260);
});
