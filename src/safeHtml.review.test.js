// Security review of the raw-HTML filter (PR #26). Each test names the attack it covers.
// The HTML parser can close an element the filter still thinks is open (a nested <table>, a heading
// inside a heading, ...). The filter's output is balanced as TEXT, but then an end tag closes the
// wrong element, and a stray </div> escapes one of the app's own wrappers (callout body, table
// wrapper). `parserProblems` (safeHtml.review.lint.js) models those parser rules; it agreed with
// WebKit on every one of 200k+ outputs (see the review notes).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check, generateDocument, prng, renderLikeApp } from './safeHtml.review.helpers.js';
import { parserProblems } from './safeHtml.review.lint.js';

const render = (source) => renderLikeApp(source).html;
const assertParserSafe = (source) => {
  const html = render(source);
  assert.deepEqual(parserProblems(html), [], `${JSON.stringify(source)} -> ${html}`);
  assert.deepEqual(check(html), [], `${JSON.stringify(source)} -> ${html}`);
  return html;
};

test('a <table> directly inside a raw table cannot close that table (and the wrapper after it)', () => {
  assertParserSafe('<table><table></table></table>\n');
  assertParserSafe('> [!NOTE]\n> <table><table></table></table>\n>\n> after the table\n\nlast\n');
  assertParserSafe('<table><div><table></table></div></table>\n');
  assertParserSafe('<table><tr><table></table></tr></table>\n');
  assertParserSafe('<table><tbody><tr><td>ok</td></tr><table></table></tbody></table>\n');
  assertParserSafe('- item\n  <table><table><table><table></table></table></table></table>\n\n  inside item\n');
  assertParserSafe('> [!NOTE] title <table><table></table></table> more\n> body\n');
});

test('a Markdown table (or a container with one) after an unclosed raw <table> cannot close it either', () => {
  assertParserSafe('<table>\n\n| a |\n|---|\n| b |\n\nafter\n');
  assertParserSafe('> [!NOTE]\n> <table>\n>\n> | a |\n> |---|\n> | b |\n>\n> after\n\nlast\n');
  assertParserSafe('<table>\n\n> | a |\n> |---|\n> | b |\n\nafter\n');
  assertParserSafe('<table>\n\n- | a |\n  |---|\n  | b |\n\nafter\n');
  assertParserSafe('<table><tr>\n\n| a |\n|---|\n| b |\n\n</tr></table>\n');
});

test('a table inside a cell or a caption is still a table', () => {
  const html = assertParserSafe('<table><tr><td><table><tr><td>x</td></tr></table></td></tr></table>\n\n<table><caption><table><tr><td>y</td></tr></table></caption></table>\n');
  assert.equal((html.match(/<table>/g) ?? []).length, 4);
  const markdown = assertParserSafe('<table><tr><td>\n\n| a |\n|---|\n| b |\n\n</td></tr></table>\n');
  assert.equal((markdown.match(/<table>/g) ?? []).length, 2);
});

test('a heading inside a heading cannot make </hN> close an outer element', () => {
  assertParserSafe('<h1><div><h2>\n\n# h\n\n');
  assertParserSafe('> [!NOTE]\n> <h1><div><h2>\n>\n> # h\n\nlast\n');
  assertParserSafe('<h1><h2>x</h2></h1>\n');
  assertParserSafe('<h1><div><h2>x</h2></div></h1>\n');
  assertParserSafe('<h2>\n\n## md heading\n\n');
  assertParserSafe('# md <h2>x</h2> <h3>y\n');
});

test('<li>, <dd> and <dt> never close an open item through a <div> or <p>', () => {
  assertParserSafe('<ul><li><div><li>x</li></div></li></ul>\n');
  assertParserSafe('<dl><dd><p><dt>x</dt></p></dd></dl>\n');
});

test('random structure: no output lets the parser close what the filter still has open', () => {
  const OPEN = ['table', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'caption', 'div', 'p', 'a href=x', 'li', 'ul', 'ol', 'dl', 'dd', 'dt', 'details', 'summary', 'h1', 'h2', 'blockquote', 'pre', 'b', 'span', 'picture', 'img src=a.png'];
  const CLOSE = ['table', 'tr', 'td', 'th', 'thead', 'tbody', 'caption', 'div', 'p', 'a', 'li', 'ul', 'dl', 'dd', 'details', 'h1', 'blockquote', 'pre', 'b', 'span'];
  const MD = ['\n\n', '\n\n| a |\n|---|\n| b |\n\n', '\n\n> q\n\n', '\n\n- i\n\n', '\n\ntext *em*\n\n', '\n\n# h\n\n', '\n\n> [!NOTE]\n> n\n\n', '\n'];
  const r = prng(4242);
  for (let n = 0; n < 25000; n += 1) {
    const parts = [];
    for (let k = 1 + r.int(9); k > 0; k -= 1) {
      const kind = r.int(10);
      parts.push(kind < 4 ? `<${r.pick(OPEN)}>` : kind < 7 ? `</${r.pick(CLOSE)}>` : kind < 8 ? 'x' : r.pick(MD));
    }
    const body = parts.join('');
    const wrap = r.int(4);
    const source = wrap === 0 ? body : wrap === 1 ? `> [!NOTE]\n> ${body.split('\n').join('\n> ')}` : wrap === 2 ? `- item\n\n  ${body.split('\n').join('\n  ')}` : `> ${body.split('\n').join('\n> ')}`;
    const html = render(source);
    const problems = parserProblems(html);
    assert.deepEqual(problems, [], `${JSON.stringify(source)} -> ${html}`);
  }
});

test('hostile documents: the output is nothing but allowed markup (second, independent checker)', () => {
  const r = prng(777);
  for (let n = 0; n < 3000; n += 1) {
    const source = generateDocument(r);
    const html = render(source);
    assert.deepEqual(check(html), [], `${JSON.stringify(source)} -> ${html}`);
  }
});

// WebKit takes 6 s for 2000 cells with rowspan=100 and over a minute for 2000 cells with
// colspan=rowspan=999 (measured in the app's WebView): a file of a few dozen KB could freeze the
// viewer. The spans a document may ask for are limited as a whole.
test('colspan and rowspan are limited per document, so a table cannot freeze the page', () => {
  const extras = (html) =>
    [...html.matchAll(/ (?:colspan|rowspan)="(\d+)"/g)].reduce((sum, match) => sum + Number(match[1]) - 1, 0);
  const heavy = `<table><tr>${'<td colspan="999" rowspan="999">x</td>'.repeat(2000)}</tr></table>\n`;
  const html = render(heavy);
  assert.ok(extras(html) <= 5000, `extra span ${extras(html)}`);
  assert.equal((html.match(/<td/g) ?? []).length, 2000);
  assert.ok(extras(render(`<table><tr>${'<td rowspan="100">x</td>'.repeat(2000)}</tr></table>\n`)) <= 5000);
  // Ordinary tables keep their spans.
  const small = render('<table><tr><th colspan="2">h</th></tr><tr><td rowspan="3">a</td><td>b</td></tr></table>\n');
  assert.match(small, /<th colspan="2">/);
  assert.match(small, /<td rowspan="3">/);
});
