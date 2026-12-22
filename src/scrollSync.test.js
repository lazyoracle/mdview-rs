// Keeping the reader's place when the view and the editor swap: the same position
// in the document is a source line in both, and these map it to and from pixels.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineAtOffset, offsetOfLine } from './scrollSync.js';

const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-6, `${message ?? ''} expected ${expected}, got ${actual}`);

// Two paragraphs: lines 0-1 at 34..100px, a blank line, lines 3-4 at 120..200px.
const paragraphs = [
  { top: 34, bottom: 100, line: 0, end: 2 },
  { top: 120, bottom: 200, line: 3, end: 5 }
];

test('nothing measured means no answer', () => {
  assert.equal(lineAtOffset([], 10), null);
  assert.equal(offsetOfLine([], 3), null);
});

test('inside a block the line follows how far down the block you are', () => {
  near(lineAtOffset(paragraphs, 67), 1);
  near(lineAtOffset(paragraphs, 160), 4);
  near(offsetOfLine(paragraphs, 1), 67);
  near(offsetOfLine(paragraphs, 4), 160);
});

test('between two blocks the line moves from the end of one to the start of the next', () => {
  near(lineAtOffset(paragraphs, 110), 2.5);
  near(offsetOfLine(paragraphs, 2.5), 110);
});

test('above the first block is the top of the document, below the last is its end', () => {
  near(lineAtOffset(paragraphs, 0), 0);
  near(lineAtOffset(paragraphs, 20), 0);
  near(lineAtOffset(paragraphs, 5000), 5);
  near(offsetOfLine(paragraphs, 0), 34);
  near(offsetOfLine(paragraphs, 5), 200);
  near(offsetOfLine(paragraphs, 99), 200);
});

test('frontmatter before the first block counts as the lines above it', () => {
  // A table 200px tall stands for the five lines of frontmatter; the body starts at line 5.
  const stops = [{ top: 200, bottom: 260, line: 5, end: 7 }];
  near(lineAtOffset(stops, 0), 0);
  near(lineAtOffset(stops, 100), 2.5);
  near(lineAtOffset(stops, 200), 5);
  near(offsetOfLine(stops, 0), 0);
  near(offsetOfLine(stops, 2.5), 100);
  near(offsetOfLine(stops, 5), 200);
});

test('blocks that touch (list items) have no gap, and a line starting one block is at its top', () => {
  const items = [
    { top: 0, bottom: 20, line: 0, end: 1 },
    { top: 20, bottom: 40, line: 1, end: 2 },
    { top: 40, bottom: 60, line: 2, end: 3 }
  ];
  near(lineAtOffset(items, 20), 1);
  near(lineAtOffset(items, 30), 1.5);
  near(offsetOfLine(items, 1), 20);
  near(offsetOfLine(items, 2), 40);
});

test('a blank line between blocks sits in the gap, and the next block still starts at its own top', () => {
  const stops = [
    { top: 0, bottom: 20, line: 0, end: 1 },
    { top: 36, bottom: 56, line: 2, end: 3 }
  ];
  near(offsetOfLine(stops, 1), 20);
  near(offsetOfLine(stops, 2), 36);
  near(lineAtOffset(stops, 28), 1.5);
});

test('hidden blocks, blocks that go backwards and blocks that overlap are left out', () => {
  const stops = [
    { top: 0, bottom: 20, line: 0, end: 1 }, // kept
    { top: 30, bottom: 30, line: 1, end: 2 }, // no height (display: none): left out
    { top: 25, bottom: 45, line: 0.5, end: 0.9 }, // back up the source: left out
    { top: 30, bottom: 50, line: 1, end: 2 }, // kept
    { top: 40, bottom: 60, line: 2, end: 3 } // starts above where the block before ended on the page: left out
  ];
  near(lineAtOffset(stops, 10), 0.5);
  near(lineAtOffset(stops, 40), 1.5);
  near(offsetOfLine(stops, 1.5), 40);
  near(offsetOfLine(stops, 2), 50);
  near(lineAtOffset(stops, 55), 2);
});

test('positions only ever move forward as you go down, and back again', () => {
  const stops = [];
  let top = 10;
  let line = 0;
  for (let i = 0; i < 60; i += 1) {
    const height = 10 + ((i * 37) % 90);
    const length = 1 + (i % 4);
    stops.push({ top, bottom: top + height, line, end: line + length });
    top += height + (i % 3) * 12;
    line += length + (i % 2);
  }
  let previousLine = -1;
  for (let y = 0; y <= top + 50; y += 7) {
    const at = lineAtOffset(stops, y);
    assert.ok(at >= previousLine, `line went back at ${y}`);
    previousLine = at;
    // Round trip: within the gap rule (a blank line snaps to the block below), never above.
    const back = offsetOfLine(stops, at);
    assert.ok(back >= y - 1e-6 || Math.abs(back - y) < 1e-6 || lineAtOffset(stops, back) === at, `round trip broke at ${y}`);
  }
});
