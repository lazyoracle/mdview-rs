import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import MarkdownIt from 'markdown-it';
import { CALLOUT_TYPES, callouts, canonicalType } from './callouts.js';

const md = new MarkdownIt({ html: false, linkify: true }).use(callouts);
const render = (source) => md.render(source);
const titleOf = (html) => /<span class="callout-title-text">(.*?)<\/span><(?:\/div|\/summary|svg)/.exec(html)?.[1];
const typeOf = (html) => /data-callout="([^"]*)"/.exec(html)?.[1];

test('renders the five GitHub alert types', () => {
  const expected = { NOTE: 'Note', TIP: 'Tip', IMPORTANT: 'Important', WARNING: 'Warning', CAUTION: 'Caution' };
  for (const [marker, title] of Object.entries(expected)) {
    const html = render(`> [!${marker}]\n> Something to know.\n`);
    assert.equal(typeOf(html), marker.toLowerCase(), marker);
    assert.equal(titleOf(html), title, marker);
    assert.match(html, /<p>Something to know\.<\/p>/, marker);
    assert.doesNotMatch(html, /\[!/, `${marker}: the marker is removed`);
    assert.doesNotMatch(html, /<blockquote/, marker);
  }
});

test('marker is not case sensitive and may be followed by spaces', () => {
  assert.equal(typeOf(render('> [!note]\n> x')), 'note');
  assert.equal(typeOf(render('> [!NoTe]  \n> x')), 'note');
});

test('uses a custom title, which may be all there is', () => {
  const html = render('> [!tip] Callouts can have custom titles\n> Like this one.\n');
  assert.equal(titleOf(html), 'Callouts can have custom titles');
  assert.match(html, /<p>Like this one\.<\/p>/);

  const titleOnly = render('> [!tip] Title-only callout\n');
  assert.equal(titleOf(titleOnly), 'Title-only callout');
  assert.doesNotMatch(titleOnly, /<p>/);
});

test("maps Obsidian's aliases onto their types, titled as typed", () => {
  const aliases = {
    summary: 'abstract', tldr: 'abstract', hint: 'tip', check: 'success', done: 'success', help: 'question',
    faq: 'question', attention: 'warning', fail: 'failure', missing: 'failure', error: 'danger', cite: 'quote'
  };
  for (const [alias, type] of Object.entries(aliases)) {
    assert.equal(canonicalType(alias), type, alias);
  }
  const html = render('> [!tldr]\n> Short.');
  assert.equal(typeOf(html), 'abstract');
  assert.equal(titleOf(html), 'Tldr');
});

test("keeps GitHub's meaning of important and caution", () => {
  assert.equal(canonicalType('important'), 'important');
  assert.equal(canonicalType('caution'), 'caution');
});

test('shows an unknown type as a note', () => {
  const html = render('> [!custom-thing]\n> x');
  assert.equal(typeOf(html), 'note');
  assert.equal(titleOf(html), 'Custom-thing');
});

test('every type has its own name and is reachable', () => {
  assert.deepEqual([...CALLOUT_TYPES].sort(), [
    'abstract', 'bug', 'caution', 'danger', 'example', 'failure', 'important', 'info', 'note', 'question',
    'quote', 'success', 'tip', 'todo', 'warning'
  ]);
  for (const type of CALLOUT_TYPES) assert.equal(canonicalType(type), type);
});

test('plus and minus make a callout foldable, open or closed', () => {
  const open = render('> [!faq]+ Open one\n> Body');
  assert.match(open, /<details class="callout[^"]*" data-callout="question" open>/);
  assert.match(open, /<summary class="callout-title">/);

  const closed = render('> [!faq]- Closed one\n> Body');
  assert.match(closed, /<details class="callout[^"]*" data-callout="question">/);
  assert.equal(titleOf(closed), 'Closed one');

  assert.doesNotMatch(render('> [!faq] Plain\n> Body'), /<details/);
});

test('callouts nest', () => {
  const html = render('> [!question] Can callouts be nested?\n> Yes.\n>\n> > [!todo] Like this\n> > > [!example] And this\n');
  assert.deepEqual(Array.from(html.matchAll(/data-callout="(\w+)"/g), (m) => m[1]), ['question', 'todo', 'example']);
});

test('the body keeps its Markdown', () => {
  const html = render('> [!warning]\n> **Careful** with [links](https://example.com)\n>\n> - one\n> - two\n>\n> ```js\n> const a = 1;\n> ```\n');
  assert.match(html, /<strong>Careful<\/strong>/);
  assert.match(html, /<a href="https:\/\/example.com">links<\/a>/);
  assert.match(html, /<li>two<\/li>/);
  assert.match(html, /<pre><code class="language-js">const a = 1;/);
});

test('the title keeps inline Markdown', () => {
  const html = render('> [!tip] Use `code`, **bold** and [a link](https://example.com)\n> x');
  assert.equal(titleOf(html), 'Use <code>code</code>, <strong>bold</strong> and <a href="https://example.com">a link</a>');
});

test('escapes the title', () => {
  const html = render('> [!note] <img src=x onerror=alert(1)> & "more"\n> x');
  assert.equal(titleOf(html), '&lt;img src=x onerror=alert(1)&gt; &amp; &quot;more&quot;');
  assert.doesNotMatch(html, /<img/);
});

test('leaves other block quotes alone', () => {
  for (const source of [
    '> A plain quote.\n',
    '> text first [!note]\n> more\n',
    '> first paragraph\n>\n> [!note]\n> second paragraph\n',
    '> [!note]text without a space\n',
    '> [!]\n> x\n',
    '[!note]\nnot quoted\n'
  ]) {
    assert.doesNotMatch(render(source), /class="callout/, source);
  }
  assert.match(render('> A plain quote.\n'), /<blockquote>/);
});

test('has an icon on every title', () => {
  for (const type of CALLOUT_TYPES) {
    const html = render(`> [!${type}]\n> x`);
    assert.match(html, /<svg[^>]*class="callout-icon"[^>]*>.*<\/svg>/, type);
  }
  assert.match(render('> [!note]-\n> x'), /class="callout-fold"/);
});

// ---------------------------------------------------------------- styles

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

function declarations(selector) {
  const start = css.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `${selector} not found`);
  const block = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries(Array.from(block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g), (m) => [m[1], m[2]]));
}

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (rgb) => {
  const [r, g, b] = rgb.map((x) => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

test('every type is styled and readable in both themes', () => {
  const surfaces = { light: [255, 255, 255], dark: [29, 33, 31] };
  const palettes = { light: declarations(':root'), dark: declarations(':root[data-theme="dark"]') };
  for (const type of CALLOUT_TYPES) {
    assert.match(css, new RegExp(`\\.callout\\[data-callout="${type}"\\]\\s*\\{[^}]*--callout-color: var\\(--callout-[\\w-]+\\)`), type);
  }
  const colours = [...new Set(Array.from(css.matchAll(/--callout-color: var\(--(callout-[\w-]+)\)/g), (m) => m[1]))];
  assert.ok(colours.length >= 6);
  for (const [theme, surface] of Object.entries(surfaces)) {
    for (const name of colours) {
      const colour = channels(palettes[theme][name]);
      // The callout background is the colour mixed into the page at 10%.
      const background = surface.map((value, i) => Math.round(value * 0.9 + colour[i] * 0.1));
      const ratio = contrast(colour, background);
      assert.ok(ratio >= 4.5, `${theme} --${name} on its tint is ${ratio.toFixed(2)}`);
    }
  }
});
