// Markdown in, HTML out: raw HTML goes through the filter wherever it appears.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import MarkdownIt from 'markdown-it';
import { tex } from '@mdit/plugin-tex';
import katex from 'katex';
import { callouts } from './callouts.js';
import { resolveLocalReference } from './links.js';
import { stripHtmlComments, safeHtml } from './safeHtml.js';
import { inspectOutput } from './safeHtml.testing.js';

const BASE = '/Users/me/notes';
const resolveImage = (src, env) => {
  const resolved = resolveLocalReference(src, env.baseDirectory);
  return /^file:\/\//i.test(resolved) ? `mdasset://localhost${decodeURIComponent(new URL(resolved).pathname)}?v=${env.assetVersion}` : resolved;
};

// What App.jsx's own link_open and image rules do to Markdown links and images.
function appRules(md) {
  const link = md.renderer.rules.link_open || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    tokens[idx].attrSet('href', resolveLocalReference(tokens[idx].attrGet('href'), env.baseDirectory));
    tokens[idx].attrSet('rel', 'noreferrer');
    return link(tokens, idx, options, env, self);
  };
  const image = md.renderer.rules.image;
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    tokens[idx].attrSet('src', resolveImage(tokens[idx].attrGet('src'), env));
    return image(tokens, idx, options, env, self);
  };
}

function createRenderer(...plugins) {
  const md = new MarkdownIt({ html: true, linkify: true, typographer: true });
  md.use(callouts).use(tex, {
    delimiters: 'all',
    mathFence: true,
    render: (content, displayMode) => katex.renderToString(content, { displayMode, throwOnError: false, strict: 'ignore', trust: false })
  });
  plugins.forEach((plugin) => md.use(plugin));
  md.use(safeHtml, { resolveLink: (href, env) => resolveLocalReference(href, env.baseDirectory), resolveImage });
  return md;
}
const md = createRenderer(appRules);
const render = (source) => md.render(source, { baseDirectory: BASE, assetVersion: '7' });

const CALLOUT_CLASSES = ['callout', 'callout-title', 'callout-title-text', 'callout-body', 'callout-icon', 'callout-fold'];
const APP_TAGS = ['svg', 'path', 'circle', 'line', 'rect', 'polyline', 'polygon', 'ellipse', 'g'];
const problemsIn = (html) => inspectOutput(html, { appTags: APP_TAGS, appClasses: CALLOUT_CLASSES, appAttributes: ['data-callout'] });

// Open and end tags must pair up, so nothing closes (or fails to close) an
// element it did not open.
function assertBalanced(html) {
  const stack = [];
  for (const [, closing, name] of html.matchAll(/<(\/?)([a-z][a-z0-9]*)[^>]*?(\/?)>/g)) {
    if (['br', 'hr', 'img', 'source', 'path', 'circle', 'line', 'rect', 'polyline', 'polygon', 'ellipse', 'input'].includes(name)) continue;
    if (!closing) stack.push(name);
    else assert.equal(stack.pop(), name, `unbalanced near </${name}> in ${html}`);
  }
  assert.deepEqual(stack, [], `unclosed tags in ${html}`);
}

test('HTML comments never show: block, multi-line, inline, and in headings and lists', () => {
  const html = render(
    [
      '<!-- a hidden note -->',
      '',
      'Before <!-- inline note --> after.',
      '',
      '<!--',
      'multi-line',
      '',
      'with a blank line and <b>tags</b>',
      '-->',
      '',
      '## Title <!-- heading note -->',
      '',
      '- item <!-- list note -->',
      '',
      '| a | b |',
      '| - | - |',
      '| x <!-- cell note --> | y |',
      '',
      '> quote <!-- q -->',
      '',
      '<!-- TOC -->',
      'text on the line after a comment',
      ''
    ].join('\n')
  );
  assert.doesNotMatch(html, /hidden|inline note|multi-line|heading note|list note|cell note|TOC|&lt;!--|<!--/);
  assert.match(html, /<p>Before  after\.<\/p>/);
  assert.match(html, /text on the line after a comment/);
  assert.deepEqual(problemsIn(html), []);
});

test('strips comments from heading text used for the outline', () => {
  assert.equal(stripHtmlComments('Title <!-- note --> end'), 'Title  end');
  assert.equal(stripHtmlComments('Title <!-- unterminated'), 'Title ');
});

test('<details> with Markdown after a blank line renders the Markdown', () => {
  const html = render('<details>\n<summary>More</summary>\n\n**bold** and `code`\n\n- one\n- two\n\n</details>\n\nafter\n');
  assert.match(html, /^<details class="html-details">\n<summary>More<\/summary>\n<p><strong>bold<\/strong> and <code>code<\/code><\/p>\n<ul>/);
  assert.match(html, /<\/ul>\n<\/details>\n<p>after<\/p>/);
  assertBalanced(html);
  assert.deepEqual(problemsIn(html), []);
});

test('Markdown inside a single HTML block is not processed (as on GitHub)', () => {
  const html = render('<details><summary>x</summary>**not bold**</details>\n');
  assert.match(html, /<details class="html-details"><summary>x<\/summary>\*\*not bold\*\*<\/details>/);
  assert.doesNotMatch(html, /<strong>/);
});

test('<details open>, <kbd>, <sub>, <br>, <mark> and friends', () => {
  const html = render('Press <kbd>Ctrl</kbd>+<kbd>C</kbd>, H<sub>2</sub>O, <mark>marked</mark><br>next, <u>u</u> <ins>ins</ins> <abbr title="HyperText">HTML</abbr>\n\n<details open><summary>s</summary>\n\nbody\n\n</details>\n');
  assert.match(html, /Press <kbd>Ctrl<\/kbd>\+<kbd>C<\/kbd>, H<sub>2<\/sub>O, <mark>marked<\/mark><br>next/);
  assert.match(html, /<abbr title="HyperText">HTML<\/abbr>/);
  assert.match(html, /<details class="html-details" open="">/);
  assertBalanced(html);
});

test('a centred logo resolves its image like a Markdown image', () => {
  const html = render('<p align="center">\n  <img src="assets/logo.png" alt="Logo" width="120">\n</p>\n\n![Logo](assets/logo.png)\n');
  assert.match(html, /<p align="center">\n {2}<img src="mdasset:\/\/localhost\/Users\/me\/notes\/assets\/logo\.png\?v=7" alt="Logo" width="120">\n<\/p>/);
  const markdownSrc = /<p><img src="([^"]*)"/.exec(html)[1];
  assert.equal(markdownSrc, 'mdasset://localhost/Users/me/notes/assets/logo.png?v=7');
  assert.deepEqual(problemsIn(html), []);
});

test('links written in HTML resolve like Markdown links', () => {
  const html = render('<a href="other.md#sec">a</a> <a href="#top">b</a> <a href="https://example.com/x?y=1&amp;z=2">c</a> <a href="mailto:me@example.com">d</a> <a href="docs/My%20File.md">e</a> <a href="../up.md">f</a>\n');
  assert.match(html, /<a href="file:\/\/\/Users\/me\/notes\/other\.md#sec" rel="noreferrer">a<\/a>/);
  assert.match(html, /<a href="#top" rel="noreferrer">b<\/a>/);
  assert.match(html, /<a href="https:\/\/example\.com\/x\?y=1&amp;z=2" rel="noreferrer">c<\/a>/);
  assert.match(html, /<a href="mailto:me@example\.com" rel="noreferrer">d<\/a>/);
  assert.match(html, /<a href="file:\/\/\/Users\/me\/notes\/docs\/My%20File\.md" rel="noreferrer">e<\/a>/);
  assert.match(html, /<a href="file:\/\/\/Users\/me\/up\.md" rel="noreferrer">f<\/a>/);
  for (const href of ['other.md#sec', '#top', 'https://example.com/x?y=1&z=2', 'mailto:me@example.com', 'docs/My%20File.md', '../up.md', 'a b.md', 'ü.md']) {
    const fromMarkdown = /href="([^"]*)"/.exec(render(`[x](<${href}>)`))[1];
    const fromHtml = /href="([^"]*)"/.exec(render(`<a href="${href.replaceAll('&', '&amp;')}">x</a>`))[1];
    assert.equal(fromHtml.replaceAll('&amp;', '&'), fromMarkdown.replaceAll('&amp;', '&'), href);
  }
});

test('raw tables look like Markdown tables and are wrapped', () => {
  const html = render('<table>\n<tr><th>A</th><th>B</th></tr>\n<tr><td>1</td><td>2</td></tr>\n</table>\n');
  assert.match(html, /^<div class="markdown-table-wrapper"><table>\n<tr><th>A<\/th><th>B<\/th><\/tr>\n<tr><td>1<\/td><td>2<\/td><\/tr>\n<\/table><\/div>/);
  assertBalanced(html);
});

test('a stray end tag cannot close the app\'s own wrappers', () => {
  const html = render('> [!NOTE]\n> text\n>\n> </div></div></details></div>\n>\n> more\n\n| a | b |\n| - | - |\n| </div></table> | y |\n\n</div>\n\nend\n');
  assertBalanced(html);
  assert.match(html, /<div class="callout-body">\n<p>text<\/p>\n<p>more<\/p>\n<\/div><\/div>/);
  assert.match(html, /<td>[^<]*<\/td>/);
  assert.deepEqual(problemsIn(html), []);
});

test('an end tag in another container does not close a tag opened outside it', () => {
  const html = render('<div>\n\n> </div>\n\n- <span>\n\n  </div>\n\nx\n');
  assertBalanced(html);
  assert.match(html, /^<div>\n<blockquote><\/blockquote>\n/);
  assert.match(html, /<p>x<\/p>\n<\/div>$/);
});

test('an unclosed tag is closed where its container ends, and never leaks', () => {
  const callout = render('> [!NOTE]\n> <details>\n> <summary>x</summary>\n>\n> inside\n\nafter the callout\n');
  assertBalanced(callout);
  assert.match(callout, /<details class="html-details">[\s\S]*inside[\s\S]*<\/details><\/div><\/div>\n<p>after the callout<\/p>/);

  const item = render('- <details>\n  <summary>x</summary>\n\n  inside\n\n- next item\n');
  assertBalanced(item);
  assert.match(item, /<\/details>\n?<\/li>\n<li>/);

  const paragraph = render('one <b>bold\n\ntwo <i>it\n\nthree\n');
  assertBalanced(paragraph);
  assert.match(paragraph, /<p>one <b>bold<\/b><\/p>\n<p>two <i>it<\/i><\/p>\n<p>three<\/p>/);

  const top = render('<details>\n<summary>x</summary>\n\nnever closed\n');
  assertBalanced(top);
  assert.match(top, /never closed<\/p>\n<\/details>$/);
  // The next document is not affected by the previous one.
  assert.equal(render('plain\n'), '<p>plain</p>\n');
  assert.equal(render('</details>\n\nplain\n'), '<p>plain</p>\n');
});

test('heading, link text, table cells, list items and block quotes are filtered', () => {
  const html = render(
    [
      '# H <img src=x onerror=alert(1)> <kbd>k</kbd>',
      '',
      '[link <script>alert(1)</script> text <b>b</b>](https://example.com)',
      '',
      '| h <svg onload=alert(1)> | <a href="javascript:alert(1)">x</a> |',
      '| - | - |',
      '| <iframe src=x></iframe>c | <span style="x">d</span> |',
      '',
      '- item <object data=x></object> <i>i</i>',
      '1. <form action=x><button>go</button></form>',
      '',
      '> quote <style>@import url(x)</style> <u>u</u>',
      '',
      '*em <b>b* c</b>',
      '',
      '![alt <b>x</b> "q" <script>](a.png "title <i>")',
      '',
      '<div class="callout" id="app" onclick="alert(1)" style="color:red">raw</div>',
      ''
    ].join('\n')
  );
  assert.deepEqual(problemsIn(html), [], html);
  assert.doesNotMatch(html, /<(?:script|iframe|object|form|button|style|svg)/);
  assert.match(html, /<kbd>k<\/kbd>/);
  assert.match(html, /<div id="user-content-app">raw<\/div>/);
  assertBalanced(html);
});

test('callout titles are filtered too', () => {
  const html = render('> [!NOTE] Title <b>bold</b> <script>alert(1)</script> <img src=x onerror=alert(1)> <!-- c -->\n> body\n\n> [!TIP]- Fold <details> <a href="javascript:alert(1)">x</a>\n> body\n');
  assert.deepEqual(problemsIn(html), [], html);
  assert.doesNotMatch(html, /<script|onerror|javascript|<!--/);
  assert.match(html, /<span class="callout-title-text">Title <b>bold<\/b>/);
  assertBalanced(html);
});

test('code and math keep their text as text', () => {
  const html = render('```html\n<script>alert(1)</script><img src=x onerror=alert(1)>\n```\n\n    <script>alert(2)</script>\n\n`<b onclick=x>`\n\n```mermaid\ngraph TD; A["<script>alert(3)</script>"]\n```\n\n$a<script>alert(4)</script>$\n');
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /&lt;script&gt;alert\(1\)/);
  assert.match(html, /&lt;script&gt;alert\(2\)/);
  assert.match(html, /<code>&lt;b onclick=x&gt;<\/code>/);
});

test('the content of a dropped element is dropped across Markdown blocks until it closes', () => {
  const html = render('before\n\n<iframe src="x">\n\nsome **markdown**\n\n</iframe>\n\nafter\n');
  assert.doesNotMatch(html, /markdown|iframe/);
  assert.match(html, /<p>before<\/p>\n<p>after<\/p>/);
  assert.match(render('<script>\nalert(1)\n</script>\n\nok\n'), /^<p>ok<\/p>\n$/);
  assert.equal(render('a <style>x{}</style> b\n'), '<p>a  b</p>\n');
});

test('HTML written by the app\'s own plugins is left alone, the document\'s is not', () => {
  const checkboxes = (md) => {
    md.core.ruler.push('checkboxes', (state) => {
      for (const token of state.tokens) {
        if (token.type !== 'inline' || !token.content.startsWith('[ ] ')) continue;
        const html = new state.Token('html_inline', '', 0);
        html.content = '<input class="task-list-item-checkbox" type="checkbox" disabled="">';
        token.children[0].content = token.children[0].content.slice(4);
        token.children.unshift(html);
      }
    });
  };
  const withPlugin = createRenderer(checkboxes);
  const html = withPlugin.render('[ ] task <input type="checkbox" onclick="alert(1)">\n', { baseDirectory: BASE });
  assert.equal(html, '<p><input class="task-list-item-checkbox" type="checkbox" disabled="">task </p>\n');
});

test('an unfiltered fragment from the document is shown as text, never as HTML', () => {
  const tokens = md.parse('<div onclick=x>\ny\n</div>\n\nand <i>z</i>\n', {});
  const block = tokens.find((token) => token.type === 'html_block');
  assert.equal(md.renderer.rules.html_block(tokens, tokens.indexOf(block)), '&lt;div onclick=x&gt;\ny\n&lt;/div&gt;\n');
  const inline = tokens.find((token) => token.type === 'inline').children.find((token) => token.type === 'html_inline');
  assert.equal(md.renderer.rules.html_inline([inline], 0), '&lt;i&gt;');
});

test('a document without raw HTML renders exactly as before', () => {
  const plain = new MarkdownIt({ html: false, linkify: true, typographer: true }).use(callouts).use(appRules);
  const source = '# T\n\n> [!NOTE] x\n> y\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n- [link](a.md)\n';
  assert.equal(render(source), plain.render(source, { baseDirectory: BASE, assetVersion: '7' }));
});
