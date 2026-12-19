// Sizing rules for the split between the two document panes.

export const SPLIT_MIN_PANE = 280;

// The share of the workspace the left pane takes, kept so both panes stay at
// least `minPane` wide. With no room for that, the panes split evenly.
export function clampSplitRatio(ratio, width, minPane = SPLIT_MIN_PANE) {
  const value = Number.isFinite(ratio) ? ratio : 0.5;
  if (!(width > 2 * minPane)) return 0.5;
  const min = minPane / width;
  return Math.min(1 - min, Math.max(min, value));
}

export const ratioFromPointer = (clientX, rect) => (clientX - rect.left) / rect.width;

// A number read back from localStorage, or `fallback` if none was saved.
export function savedNumber(raw, fallback) {
  if (raw === null || raw.trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}
