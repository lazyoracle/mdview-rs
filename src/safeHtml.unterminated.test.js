// A tag whose content is dropped (<select>, <svg>, <iframe>, ...) but that is never
// closed must not take the rest of the document with it: with no closing tag
// anywhere later it is a typo or an example, so it is shown as text, as GitHub
// shows these tags. With a closing tag, what lies between is dropped as before.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import MarkdownIt from 'markdown-it';
import { resolveLocalReference } from './links.js';
import { filterHtml, safeHtml } from './safeHtml.js';

const options = { resolveLink: (href) => href, resolveImage: (src) => src };

function render(source) {
  const md = new MarkdownIt({ html: true }).use(safeHtml, {
    resolveLink: (href, env) => resolveLocalReference(href, env.baseDirectory),
    resolveImage: (src, env) => resolveLocalReference(src, env.baseDirectory)
  });
  return md.render(source, { baseDirectory: '/notes', assetVersion: '1' });
}

const LATER = ['Second paragraph', 'A heading', 'a list item', 'Last paragraph'];
const document = (tag, inline) =>
  (inline ? `Intro text ${tag} and more\n\n` : `Intro\n\n${tag}\n\n`) +
  `${LATER[0]}\n\n## ${LATER[1]}\n\n- ${LATER[2]}\n\n${LATER[3]}\n`;

const survivors = (html) => LATER.filter((piece) => html.includes(piece));

test('an unclosed tag alone on its line leaves the rest of the document alone', () => {
  for (const tag of ['select', 'title', 'video', 'audio', 'canvas', 'noscript', 'template', 'object', 'applet', 'svg', 'math', 'noembed', 'noframes', 'xmp', 'plaintext', 'iframe src="x"']) {
    const html = render(document(`<${tag}>`, false));
    assert.deepEqual(survivors(html), LATER, `<${tag}> hid part of the document`);
    assert.match(html, new RegExp(`&lt;${tag.split(' ')[0]}`), `<${tag}> should be shown as text`);
  }
});

test('an unclosed tag inside a sentence keeps the sentence', () => {
  const html = render(document('<title>', true));
  assert.deepEqual(survivors(html), LATER);
  assert.match(html, /Intro text &lt;title&gt; and more/);
});

test('an unclosed script, style or textarea shows the rest as text, never as an element', () => {
  // markdown-it already reads everything after these into one HTML block.
  for (const tag of ['script', 'style', 'textarea']) {
    const html = render(document(`<${tag}>`, false));
    assert.match(html, /Last paragraph/, `<${tag}> swallowed the end of the document`);
    assert.doesNotMatch(html, new RegExp(`<${tag}`), `<${tag}> became an element`);
  }
});

test('a closed tag drops what lies between the tags, even across blank lines', () => {
  const html = render('Before\n\n<svg>\n\n<path d="x"/>\n\n    indented text\n\n</svg>\n\nAfter\n');
  assert.match(html, /Before/);
  assert.match(html, /After/);
  assert.doesNotMatch(html, /indented text|path/);
  assert.equal(filterHtml('a<select>hidden</select>b', options), 'ab');
  assert.equal(filterHtml('a<title>x</title><iframe src="y"></iframe>b', options), 'ab');
});

test('a closed one and an unclosed one in the same document are told apart', () => {
  const html = render('One\n\n<select>gone</select>\n\nTwo\n\n<select>\n\nThree\n\nFour\n');
  assert.doesNotMatch(html, /gone/);
  for (const word of ['One', 'Two', 'Three', 'Four']) assert.match(html, new RegExp(word));
  assert.equal((html.match(/&lt;select&gt;/g) ?? []).length, 1);
});

test('more openers than closers: only the opener with no closer is shown as text', () => {
  const html = render('<select><select>inner</select>\n\nAfter\n');
  assert.doesNotMatch(html, /inner/);
  assert.match(html, /After/);
  assert.equal(filterHtml('<select><select>x</select>y', options), '&lt;select&gt;y');
});

test('a closing tag that only appears in a comment does not count', () => {
  const html = render('<select>\n\n<!-- </select> -->\n\nAfter\n');
  assert.match(html, /After/);
  assert.match(html, /&lt;select&gt;/);
});

test('on a single fragment, an unclosed tag is shown as text and the rest is kept', () => {
  assert.equal(filterHtml('<select>text <b>bold</b>', options), '&lt;select&gt;text <b>bold</b>');
  assert.equal(filterHtml('x <title>y', options), 'x &lt;title&gt;y');
});

test('what is shown as text is escaped, however hostile', () => {
  const html = render('<iframe src="javascript:alert(1)" onload=alert(1)>\n\n<img src=x onerror=alert(2)>\n\nAfter\n');
  assert.doesNotMatch(html, /<iframe|<img[^>]*onerror|<script/i);
  assert.match(html, /^&lt;iframe|<p>&lt;iframe/m);
  assert.match(html, /After/);
});

test('the tag name is matched like a browser matches it', () => {
  assert.equal(filterHtml('<SELECT>a</select>b', options), 'b');
  assert.equal(filterHtml('<Select>a', options), '&lt;Select&gt;a');
  assert.equal(filterHtml('<select\n>a', options), '&lt;select\n&gt;a');
});

test('many unclosed tags stay cheap', () => {
  const source = '<select>\n\n'.repeat(60000) + 'The end\n';
  const start = Date.now();
  const html = render(source);
  assert.ok(Date.now() - start < 4000, `took ${Date.now() - start} ms`);
  assert.match(html, /The end/);
});
