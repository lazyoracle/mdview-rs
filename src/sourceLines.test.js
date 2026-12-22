// Every block of the rendered view says which source lines it came from, so the view
// and the editor can show the same place (see scrollSync.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import { callouts } from './callouts.js';
import { safeHtml } from './safeHtml.js';
import { linesBefore, sourceLines } from './sourceLines.js';

hljs.registerLanguage('javascript', javascript);

function renderer({ highlighted = false } = {}) {
  const md = new MarkdownIt({
    html: true,
    highlight: highlighted ? (code) => `<pre class="hljs"><code>${hljs.highlight(code, { language: 'javascript' }).value}</code></pre>` : undefined
  });
  md.use(callouts);
  // Like App.jsx: a fence of its own kind is rendered by a rule defined before the plugin.
  const fence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, idx, options, env, self) =>
    tokens[idx].info.trim() === 'mermaid' ? '<div class="mermaid-block"><pre class="mermaid">graph</pre></div>' : fence(tokens, idx, options, env, self);
  return md.use(sourceLines).use(safeHtml, { resolveLink: (href) => href, resolveImage: (src) => src });
}

const lines = (html) => [...html.matchAll(/<(\w+)[^>]*data-line="(\d+)" data-line-end="(\d+)"/g)].map(([, tag, line, end]) => `${tag}:${line}-${end}`);

test('headings and paragraphs say where they start and end', () => {
  const html = renderer().render('# Title\n\nFirst paragraph\ncontinues here.\n\n## Next\n\nLast.\n', {});
  assert.deepEqual(lines(html), ['h1:0-1', 'p:2-4', 'h2:5-6', 'p:7-8']);
});

test('lines are counted from the top of the file, past any frontmatter', () => {
  const html = renderer().render('# Title\n\nText\n', { lineOffset: 4 });
  assert.deepEqual(lines(html), ['h1:4-5', 'p:6-7']);
});

test('list items, block quotes and table rows each have their own lines', () => {
  const html = renderer().render('- one\n- two\n  - nested\n\n> quoted\n\n| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n', {});
  const found = lines(html);
  // An item runs to the end of what is nested in it, and each nested item has its own lines too.
  assert.ok(found.includes('li:0-1') && found.includes('li:1-4') && found.includes('li:2-4'), found.join(' '));
  assert.ok(found.includes('blockquote:4-5'), found.join(' '));
  // The header row, then the body rows (the line of dashes is not a row).
  assert.ok(found.includes('tr:6-7') && found.includes('tr:8-9') && found.includes('tr:9-10'), found.join(' '));
});

test('code, highlighted or not, and diagrams carry the lines of the whole fence', () => {
  const source = 'Before\n\n```js\nconst a = 1;\nconst b = 2;\n```\n\n```mermaid\ngraph TD\n```\n';
  for (const highlighted of [false, true]) {
    const found = lines(renderer({ highlighted }).render(source, {}));
    assert.ok(found.includes('pre:2-6'), `${highlighted}: ${found.join(' ')}`);
    assert.ok(found.includes('div:7-10'), `${highlighted}: ${found.join(' ')}`);
  }
});

test('the highlighter\'s own markup is kept', () => {
  const html = renderer({ highlighted: true }).render('```js\nconst a = 1;\n```\n', {});
  assert.match(html, /^<pre data-line="0" data-line-end="3" class="hljs"><code>/);
  assert.match(html, /hljs-keyword/);
});

test('what is inside a callout is stamped, the callout\'s own title is not', () => {
  const html = renderer().render('> [!TIP] Titled\n> More\n> - in callout\n\n- tight item\n', {});
  const found = lines(html);
  // The first line of a callout (the marker) belongs to its first paragraph, so the paragraph starts there.
  assert.ok(found.includes('p:0-2') && found.includes('li:2-3') && found.includes('li:4-5'), found.join(' '));
  assert.doesNotMatch(html, /class="callout[^"]*"[^>]*data-line/);
  assert.doesNotMatch(html, /callout-title[^>]*data-line/);
});

test('raw HTML in the document is not stamped, and cannot forge a stamp', () => {
  const html = renderer().render('<div data-line="99" data-line-end="100">hi</div>\n\nText\n', {});
  assert.doesNotMatch(html, /data-line="99"/);
  assert.deepEqual(lines(html), ['p:2-3']);
});

test('how many lines frontmatter took off the top', () => {
  assert.equal(linesBefore('# Title\n', '# Title\n'), 0);
  assert.equal(linesBefore('---\ntitle: x\n---\n# Title\n', '# Title\n'), 3);
  assert.equal(linesBefore('---\ntitle: x\n---\n\n\n# Title\n', '\n\n# Title\n'), 3);
  assert.equal(linesBefore('---\r\ntitle: x\r\n---\r\n# Title\r\n', '# Title\r\n'), 3);
  assert.equal(linesBefore('', ''), 0);
});
