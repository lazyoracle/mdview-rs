import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
const names = (text) => new Set(Array.from(text.matchAll(/--([\w-]+)\s*:/g), (m) => m[1]));

// The page prints on white paper whichever theme is on screen, so the print
// block puts back the light value of every colour the document is drawn with.
// A colour left out prints in its dark-mode value, usually dark on dark.
test('printing from dark mode resets every colour the document uses', () => {
  const printStart = css.indexOf('@media print');
  const screen = css.slice(0, printStart);
  const print = css.slice(printStart);

  const dark = names(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/.exec(screen)[1]);
  const reset = names(/:root,\s*:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n  \}/.exec(print)[1]);

  // Variables read by the rules that style the rendered document.
  const used = new Set();
  for (const [, selector, body] of screen.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/\.markdown-preview|\.markdown-table-wrapper|\.callout|\.mermaid-block|\.frontmatter|\.katex/.test(selector)) continue;
    for (const [, name] of body.matchAll(/var\(--([\w-]+)/g)) used.add(name);
  }

  const missing = [...used].filter((name) => dark.has(name) && !reset.has(name));
  assert.deepEqual(missing, [], `printed in their dark-mode value: ${missing.join(', ')}`);
});
