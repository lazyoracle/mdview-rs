// The raw-HTML filter (safeHtml.js) and the task-list, footnote and emoji plugins
// (taskLists.js, footnotes.js, emoji.js) come from different changes and meet in
// createMarkdownRenderer. The filter must leave the plugins' own markup alone, and
// must still stop hostile HTML placed right next to it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import MarkdownIt from 'markdown-it';
import { callouts } from './callouts.js';
import { emoji } from './emoji.js';
import { footnotes } from './footnotes.js';
import { resolveLocalReference } from './links.js';
import { safeHtml } from './safeHtml.js';
import { taskLists } from './taskLists.js';

function render(source) {
  const md = new MarkdownIt({ html: true, linkify: true, typographer: true })
    .use(callouts)
    .use(taskLists)
    .use(footnotes)
    .use(emoji)
    .use(safeHtml, {
      resolveLink: (href, env) => resolveLocalReference(href, env.baseDirectory),
      resolveImage: (src, env) => resolveLocalReference(src, env.baseDirectory)
    });
  return md.render(source, { baseDirectory: '/notes', assetVersion: '1-1' });
}

const count = (html, pattern) => (html.match(pattern) ?? []).length;

test('the plugins\' own markup survives the filter', () => {
  const html = render('- [ ] open\n- [x] done\n\nText[^a] :tada:\n\n[^a]: The note.\n');
  assert.equal(count(html, /<input class="task-checkbox" type="checkbox" disabled>/g), 1);
  assert.equal(count(html, /<input class="task-checkbox" type="checkbox" disabled checked>/g), 1);
  assert.match(html, /<sup class="footnote-ref" id="fnref:1"><a href="#fn:1"/);
  assert.match(html, /<li class="footnote-item" id="fn:1">/);
  assert.match(html, /<section class="footnotes">/);
  assert.match(html, /🎉/);
});

test('a raw <input> in the document is dropped, even next to the app\'s own checkboxes', () => {
  const html = render('- [x] real\n\n<input type="checkbox" checked> fake\n\n<p>and <input type=text value=x onfocus=alert(1) autofocus></p>\n');
  assert.equal(count(html, /<input\b/g), 1, 'only the app\'s own checkbox remains');
  assert.match(html, /class="task-checkbox"/);
  assert.doesNotMatch(html, /onfocus|autofocus|type="text"/);
});

test('hostile HTML around footnotes and task lists is still removed', () => {
  const html = render(
    '- [ ] <img src=x onerror=alert(1)> item <script>alert(1)</script>\n\n' +
      'Text[^a]<a href="javascript:alert(1)">x</a>\n\n' +
      '[^a]: Note <iframe src="https://example.com"></iframe> <b onmouseover=alert(1)>bold</b>\n'
  );
  assert.doesNotMatch(html, /onerror|onmouseover|javascript:|<script|<iframe/i);
  assert.match(html, /<b>bold<\/b>/);
  assert.match(html, /task-checkbox/);
  assert.match(html, /class="footnote-item" id="fn:1"/);
});

test('an id written in HTML cannot take a footnote\'s id', () => {
  const html = render('<span id="fn:1">spoof</span> <a name="fnref:1">x</a>\n\nText[^a]\n\n[^a]: The note.\n');
  assert.match(html, /id="user-content-fn:1"/);
  // A name on an anchor is written as a prefixed id, so it cannot take the footnote's id either.
  assert.match(html, /<a id="user-content-fnref:1"/);
  assert.doesNotMatch(html, /\bname=/);
  assert.equal(count(html, /\bid="fn:1"/g), 1, 'the footnote keeps its own id');
  assert.equal(count(html, /\bid="fnref:1"/g), 1);
});

test('unbalanced raw tags before the footnotes do not break the section out of the document', () => {
  for (const hostile of ['</div></div></table>', '<table><table></table></table>', '<details><summary>x</summary>', '<h1><div><h2>']) {
    const html = render(`${hostile}\n\nText[^a]\n\n[^a]: The note.\n`);
    // Every opened tag is closed again: the same number of openers and closers for the wrappers that matter.
    for (const tag of ['div', 'table', 'details', 'section', 'ol', 'li', 'h1', 'h2']) {
      assert.equal(count(html, new RegExp(`<${tag}[\\s>]`, 'g')), count(html, new RegExp(`</${tag}>`, 'g')), `${tag} unbalanced after ${hostile}`);
    }
    assert.match(html, /class="footnote-item" id="fn:1"/, `lost the footnote after ${hostile}`);
  }
});

test('a callout title with raw HTML and a footnote does not print the footnotes in the title', () => {
  const html = render('> [!NOTE] Title <b onclick=alert(1)>b</b>[^a]\n> body\n\n[^a]: The note.\n');
  assert.doesNotMatch(html, /onclick/);
  const title = /<span class="callout-title-text">(.*?)<\/span>/.exec(html)?.[1] ?? '';
  assert.doesNotMatch(title, /footnote-item|<section/);
});

test('emoji shortcodes are only replaced in text, not inside attributes or code', () => {
  const html = render('<a href="https://example.com" title=":tada:">x</a> and `:tada:` and :tada:\n');
  assert.match(html, /title=":tada:"/);
  assert.match(html, /<code>:tada:<\/code>/);
  assert.equal(count(html, /🎉/g), 1);
});
