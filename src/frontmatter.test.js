import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frontmatterTitle, renderFrontmatter } from './frontmatter.js';

const row = (key, value) => `<tr><th scope="row">${key}</th><td>${value}</td></tr>`;
const table = (...rows) => `<table><tbody>${rows.join('')}</tbody></table>`;
const wrapped = (...rows) => `<div class="markdown-table-wrapper frontmatter">${table(...rows)}</div>`;

test('renders one row per field and removes the block from the body', () => {
  const result = renderFrontmatter('---\ntitle: My note\ndate: 2026-01-01\n---\n# Body\n');

  assert.equal(result.html, wrapped(row('title', 'My note'), row('date', '2026-01-01')));
  assert.equal(result.body, '# Body\n');
});

test('accepts CRLF line endings, a byte order mark and a "..." closing line', () => {
  const result = renderFrontmatter('\uFEFF---\r\ntitle: A\r\n...\r\nBody\r\n');

  assert.equal(result.html, wrapped(row('title', 'A')));
  assert.equal(result.body, 'Body\r\n');
});

test('shows scalar values as they were written', () => {
  const { html } = renderFrontmatter('---\nversion: 1.10\nid: 007\ndraft: true\nnone: ~\nempty:\n---\n');

  assert.equal(
    html,
    wrapped(row('version', '1.10'), row('id', '007'), row('draft', 'true'), row('none', '~'), row('empty', ''))
  );
});

test('keeps fields in document order, including numeric keys', () => {
  const { html } = renderFrontmatter('---\nb: 1\n2024: 2\na: 3\n---\n');

  assert.equal(html, wrapped(row('b', '1'), row('2024', '2'), row('a', '3')));
});

test('joins lists with commas', () => {
  const { html } = renderFrontmatter('---\ntags:\n  - a\n  - b\naliases: [c, d]\nnone: []\n---\n');

  assert.equal(html, wrapped(row('tags', 'a, b'), row('aliases', 'c, d'), row('none', '')));
});

test('renders nested fields as inner tables', () => {
  const { html } = renderFrontmatter('---\nauthor:\n  name: Ada\nlinks:\n  - url: x\n  - url: y\n---\n');

  assert.equal(
    html,
    wrapped(row('author', table(row('name', 'Ada'))), row('links', table(row('url', 'x')) + table(row('url', 'y'))))
  );
});

test('escapes keys and values', () => {
  const { html } = renderFrontmatter('---\n"<b>": \'<img src=x onerror="a()"> & more\'\n---\n');

  assert.equal(html, wrapped(row('&lt;b&gt;', '&lt;img src=x onerror=&quot;a()&quot;&gt; &amp; more')));
});

test('keeps line breaks inside block strings but not the trailing one', () => {
  const { html } = renderFrontmatter('---\nsummary: |\n  one\n  two\n---\n');

  assert.equal(html, wrapped(row('summary', 'one\ntwo')));
});

test('shows invalid YAML as an escaped code block', () => {
  const result = renderFrontmatter('---\ntitle: "<unclosed\n---\nBody');

  assert.equal(result.html, '<pre class="hljs frontmatter"><code>title: &quot;&lt;unclosed</code></pre>');
  assert.equal(result.body, 'Body');
});

test('shows a self-referencing alias as a code block instead of failing', () => {
  const { html } = renderFrontmatter('---\na: &x [*x]\n---\n');

  assert.equal(html, '<pre class="hljs frontmatter"><code>a: &amp;x [*x]</code></pre>');
});

test('removes an empty block without adding a table', () => {
  assert.deepEqual(renderFrontmatter('---\n---\nBody'), { html: '', body: 'Body' });
  assert.deepEqual(renderFrontmatter('---\n# only a comment\n---\nBody'), { html: '', body: 'Body' });
});

for (const [name, content] of [
  ['no frontmatter', '# Title\n\nText'],
  ['a block that is not on the first line', '\n---\ntitle: A\n---\n'],
  ['a block that is never closed', '---\ntitle: A\n'],
  ['prose between two horizontal rules', '---\nJust some text\n---\n'],
  ['a list between two horizontal rules', '---\n- one\n- two\n---\n'],
  ['an indented closing line', '---\ntitle: A\n  ---\n'],
  ['a longer dash line', '----\ntitle: A\n----\n']
]) {
  test(`leaves ${name} unchanged`, () => {
    assert.deepEqual(renderFrontmatter(content), { html: '', body: content });
  });
}

test('frontmatterTitle returns the trimmed title field, or an empty string', () => {
  assert.equal(frontmatterTitle('---\ntitle:   My note  \n---\nBody'), 'My note');
  assert.equal(frontmatterTitle('---\ndate: 2026-01-01\n---\nBody'), '');
  assert.equal(frontmatterTitle('---\ntitle:\n---\nBody'), '');
  assert.equal(frontmatterTitle('---\ntitle: [a]\n---\nBody'), '');
  assert.equal(frontmatterTitle('title: not frontmatter'), '');
  assert.equal(frontmatterTitle('---\ntitle: [broken\n---\nBody'), '');
  assert.equal(frontmatterTitle(undefined), '');
});
