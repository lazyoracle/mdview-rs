// Keeping the reader's place when the document swaps between the rendered view and
// the editor. Pixels mean different things in the two (a heading is a tall line of
// big type in one and a short line of code in the other), but the source line is
// the same in both, so a position is carried over as a (fractional) line.
//
// Both sides give a list of "stops" in reading order:
//   { top, bottom, line, end }  a block that spans `top`..`bottom` pixels of the
//   scrolled content and source lines `line`..`end` (end is exclusive).
// A rendered block is an element stamped with its source lines (see sourceLines.js);
// in the editor each source line is one stop, measured wrapped (see scrollSyncDom.js).
//
// Between and around stops the position is interpolated, so blank lines, the margins
// between blocks and anything above the first block (frontmatter, which the view
// renders as a table) still map to something sensible.

// The corners of a piecewise linear function from pixels to lines.
function curve(stops) {
  const points = [{ y: 0, line: 0 }];
  let previous = null;
  for (const stop of stops) {
    const { top, bottom, line, end } = stop;
    const usable =
      bottom > top && end >= line && (!previous || (top >= previous.bottom && line >= previous.end));
    if (!usable) continue;
    points.push({ y: top, line }, { y: bottom, line: end });
    previous = stop;
  }
  return points.length > 1 ? points : null;
}

// The source line at a pixel offset of the scrolled content (a fraction of a line
// inside a block), or null when nothing was measured.
export function lineAtOffset(stops, offset) {
  const points = curve(stops);
  if (!points) return null;
  if (offset <= points[0].y) return points[0].line;
  for (let k = 0; k + 1 < points.length; k += 1) {
    const from = points[k];
    const to = points[k + 1];
    if (offset >= from.y && offset < to.y) return from.line + ((offset - from.y) / (to.y - from.y)) * (to.line - from.line);
  }
  return points.at(-1).line;
}

// The pixel offset where a source line is, or null when nothing was measured. A line
// that starts a block is at the block's top, not at the bottom of the gap above it.
export function offsetOfLine(stops, line) {
  const points = curve(stops);
  if (!points) return null;
  const wanted = Math.max(0, line);
  for (let k = 0; k + 1 < points.length; k += 1) {
    const from = points[k];
    const to = points[k + 1];
    if (wanted >= from.line && wanted < to.line) return from.y + ((wanted - from.line) / (to.line - from.line)) * (to.y - from.y);
  }
  return points.at(-1).y;
}
