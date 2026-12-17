// Back/forward history for one pane. An entry is a place in a document:
// { path, scrollTop, anchor? }. A scrollTop of null means "at the anchor".

const LIMIT = 100;

export const emptyHistory = () => ({ entries: [], index: -1 });

const samePlace = (a, b) => a.path === b.path && a.scrollTop === b.scrollTop && a.anchor === b.anchor;

// Adds a place after the current one, discarding anything ahead of it.
export function visit(history, entry) {
  const current = history.entries[history.index];
  if (current && samePlace(current, entry)) return history;
  const entries = [...history.entries.slice(0, history.index + 1), entry].slice(-LIMIT);
  return { entries, index: entries.length - 1 };
}

// The entry one step away, or null. An emptied pane goes back to the current one.
export function targetIndex(history, direction, shownPath) {
  const emptied = shownPath === null && direction < 0;
  const index = history.index + (emptied ? 0 : direction);
  return index >= 0 && index < history.entries.length ? index : null;
}

function drop(history, removed) {
  const entries = [];
  let index = history.index;
  history.entries.forEach((entry, i) => {
    const repeat = entries.length && samePlace(entries[entries.length - 1], entry);
    if (i !== removed && !repeat) {
      entries.push(entry);
    } else if (i <= history.index) {
      index -= 1;
    }
  });
  return { entries, index: Math.min(Math.max(index, 0), entries.length - 1) };
}

// Steps back (-1) or forward (1). `show(entry)` displays the entry and resolves
// to null, or to the reason it can't. Entries that can't be shown are dropped.
export async function travel(history, direction, shownPath, show) {
  const skipped = [];
  let current = history;
  for (let i = targetIndex(current, direction, shownPath); i !== null; i = targetIndex(current, direction, shownPath)) {
    const entry = current.entries[i];
    const reason = await show(entry);
    if (!reason) return { history: { ...current, index: i }, entry, skipped };
    skipped.push({ path: entry.path, reason });
    current = drop(current, i);
  }
  return { history: current, entry: null, skipped };
}

// Updates the current entry in place as its document is scrolled.
export function rememberScroll(history, path, scrollTop) {
  const current = history.entries[history.index];
  if (current?.path === path) current.scrollTop = scrollTop;
}

export function lastScroll(history, path) {
  for (let i = history.index; i >= 0; i -= 1) {
    if (history.entries[i].path === path) return history.entries[i].scrollTop ?? 0;
  }
  return 0;
}
