import assert from 'node:assert/strict';
import { test } from 'node:test';
import MarkdownIt from 'markdown-it';
import { callouts } from './callouts.js';
import { footnotes } from './footnotes.js';

const md = new MarkdownIt({ html: false, linkify: true, typographer: true }).use(footnotes);
const render = (source) => md.render(source);
const ids = (html) => [...html.matchAll(/ id="([^"]*)"/g)].map((match) => match[1]);

test('a reference is a small superscript link to the note', () => {
  const html = render('Text[^1] here.\n\n[^1]: The note.\n');
  assert.match(html, /<p>Text<sup class="footnote-ref" id="fnref:1"><a href="#fn:1">1<\/a><\/sup> here\.<\/p>/);
});

test('notes are collected into a final Footnotes section with a back link', () => {
  const html = render('Text[^1] here.\n\n[^1]: The note.\n\nAfter the definition.\n');
  assert.match(html, /<section class="footnotes">/);
  assert.match(html, /<h2 class="footnotes-title">Footnotes<\/h2>/);
  assert.match(html, /<li class="footnote-item" id="fn:1"><p>The note\. <a class="footnote-backref" href="#fnref:1" aria-label="Back to reference 1">↩\uFE0E<\/a><\/p>\s*<\/li>/);
  assert.ok(html.indexOf('After the definition.') < html.indexOf('<section class="footnotes">'), 'the section is last');
  assert.doesNotMatch(html.slice(0, html.indexOf('<hr')), /The note/, 'the definition is not left where it was written');
});

test('numbers by first reference, whatever the order of the definitions', () => {
  const html = render('A[^b] then B[^a].\n\n[^a]: Note a.\n[^b]: Note b.\n');
  const list = html.slice(html.indexOf('<ol'));
  assert.ok(list.indexOf('Note b.') < list.indexOf('Note a.'));
  assert.match(html, /<a href="#fn:1">1<\/a><\/sup> then B<sup class="footnote-ref" id="fnref:2"><a href="#fn:2">2<\/a>/);
});

test('a note referenced twice has a back link for each reference', () => {
  const html = render('One[^x] two[^x].\n\n[^x]: Shared.\n');
  assert.deepEqual(ids(html).filter((id) => id.startsWith('fnref')), ['fnref:1', 'fnref:1:2']);
  assert.match(html, /<a class="footnote-backref" href="#fnref:1" aria-label="Back to reference 1">↩\uFE0E<\/a>/);
  assert.match(html, /<a class="footnote-backref" href="#fnref:1:2" aria-label="Back to reference 1, use 2">↩\uFE0E<sup>2<\/sup><\/a>/);
});

test('definitions may have several paragraphs and other blocks', () => {
  const html = render('Text[^1].\n\n[^1]: First paragraph.\n\n    - a list\n\n    Last paragraph.\n\nBody text.\n');
  const section = html.slice(html.indexOf('<section'));
  assert.match(section, /<p>First paragraph\.<\/p>\s*<ul>[\s\S]*<p>Last paragraph\. <a class="footnote-backref"/);
  assert.match(section, /<li>a list<\/li>/);
  assert.doesNotMatch(html.slice(0, html.indexOf('<hr')), /Last paragraph/);
  assert.match(html, /<p>Body text\.<\/p>[\s\S]*<hr/);
});

test('definitions may contain inline Markdown, and may refer to other notes', () => {
  const html = render('Text[^1].\n\n[^1]: With **bold**, `code` and a [link](https://example.com), see also[^2].\n[^2]: Second.\n');
  assert.match(html, /<strong>bold<\/strong>, <code>code<\/code> and a <a href="https:\/\/example.com">link<\/a>/);
  assert.match(html, /<li class="footnote-item" id="fn:2">/);
});

test('named labels work, and a definition with no reference stays as text', () => {
  const html = render('Text[^note].\n\n[^note]: Named.\n\n[^unused]: Nobody refers to me.\n');
  assert.match(html, /<li class="footnote-item" id="fn:1">/);
  assert.equal(html.match(/footnote-item/g).length, 1);
  assert.match(html, /<p>\[\^unused\]: Nobody refers to me\.<\/p>/);
  assert.ok(html.indexOf('[^unused]') < html.indexOf('<hr'), 'it stays where it was written');
});

test('with no definitions at all there is no section, and the text is plain', () => {
  const html = render('Text[^1] and nothing else.\n');
  assert.equal(html, '<p>Text[^1] and nothing else.</p>\n');
});

test('a reference with no definition stays as text', () => {
  const html = render('Text[^1] and[^2].\n\n[^1]: Only the first.\n');
  assert.match(html, /<a href="#fn:1">1<\/a><\/sup> and\[\^2\]\./);
  assert.equal(html.match(/footnote-item/g).length, 1);
});

test('footnote ids cannot collide with heading ids', () => {
  // Heading ids come from slugify, which drops colons.
  const html = render('Text[^1].\n\n[^1]: Note.\n');
  for (const id of ids(html)) assert.match(id, /:/);
});

test('works inside lists and block quotes, and after a heading', () => {
  const html = render('# Title\n\n- item[^1]\n\n> quote[^1]\n\n[^1]: Note.\n');
  assert.match(html, /<li>item<sup class="footnote-ref" id="fnref:1"/);
  assert.match(html, /quote<sup class="footnote-ref" id="fnref:1:2"/);
});

test('inline notes get ids too', () => {
  const html = render('Text^[an inline note] here.\n');
  assert.match(html, /<sup class="footnote-ref" id="fnref:1"><a href="#fn:1">1<\/a><\/sup>/);
  assert.match(html, /<li class="footnote-item" id="fn:1"><p>an inline note /);
});

test('a note that ends with a list still gets its back link', () => {
  const html = render('Text[^1].\n\n[^1]: Intro.\n\n    - a\n    - b\n');
  assert.match(html, /<\/ul>\s*<a class="footnote-backref" href="#fnref:1"/);
});

test('a callout title, rendered on its own, does not take the notes with it', () => {
  const withCallouts = new MarkdownIt({ html: false }).use(callouts).use(footnotes);
  const html = withCallouts.render('> [!NOTE] Title[^1]\n> Body[^1].\n\n[^1]: Note.\n');
  assert.equal(html.match(/<section class="footnotes">/g).length, 1);
  assert.ok(html.indexOf('<section') > html.indexOf('</div></div>'), 'the section follows the callout');
  assert.match(html, /<span class="callout-title-text">Title\[\^1\]<\/span>/);
  assert.match(html, /Body<sup class="footnote-ref" id="fnref:1">/);
});
