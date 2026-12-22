import assert from 'node:assert/strict';
import { test } from 'node:test';
import MarkdownIt from 'markdown-it';
import { emoji } from './emoji.js';

const md = new MarkdownIt({ html: false, linkify: true, typographer: true }).use(emoji);
const render = (source) => md.render(source);

test("replaces GitHub's shortcode names", () => {
  assert.equal(render(':tada:'), '<p>🎉</p>\n');
  assert.equal(render('Done :+1: :white_check_mark: :warning: :rocket:'), '<p>Done 👍 ✅ ⚠️ 🚀</p>\n');
  assert.equal(render('a:smile:b'), '<p>a😄b</p>\n');
});

test('works in headings, emphasis, links and lists', () => {
  assert.match(render('# Party :tada:'), /<h1>Party 🎉<\/h1>/);
  assert.match(render('**bold :fire:**'), /<strong>bold 🔥<\/strong>/);
  assert.match(render('[go :rocket:](https://example.com)'), />go 🚀<\/a>/);
  assert.match(render('- :heart: item'), /<li>❤️ item<\/li>/);
});

test('leaves code spans and code blocks alone', () => {
  assert.equal(render('`:tada:`'), '<p><code>:tada:</code></p>\n');
  assert.match(render('```\n:tada:\n```'), /:tada:/);
  assert.doesNotMatch(render('```\n:tada:\n```'), /🎉/);
  assert.doesNotMatch(render('    :tada:'), /🎉/);
});

test('leaves unknown shortcodes and text emoticons alone', () => {
  assert.equal(render(':not_a_thing:'), '<p>:not_a_thing:</p>\n');
  assert.equal(render('a :) b :( c :D d ;) e :-) f <3 g :P'), '<p>a :) b :( c :D d ;) e :-) f &lt;3 g :P</p>\n');
  assert.equal(render('12:30:45 and ratio 1:2:3'), '<p>12:30:45 and ratio 1:2:3</p>\n');
});

test('does not touch the text of a URL', () => {
  assert.match(render('see https://example.com/a:tada:b'), /href="https:\/\/example.com\/a:tada:b"/);
});
