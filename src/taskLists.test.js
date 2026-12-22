import assert from 'node:assert/strict';
import { test } from 'node:test';
import MarkdownIt from 'markdown-it';
import { callouts } from './callouts.js';
import { taskLists } from './taskLists.js';

const md = new MarkdownIt({ html: false, linkify: true, typographer: true }).use(callouts).use(taskLists);
const render = (source) => md.render(source);
const boxes = (html) => [...html.matchAll(/<input [^>]*type="checkbox"[^>]*>/g)].map((match) => match[0]);
const isChecked = (box) => / checked(?=[ >])/.test(box);

test('renders [ ] as an unchecked and [x] / [X] as checked disabled checkboxes', () => {
  const html = render('- [ ] todo\n- [x] done\n- [X] done too\n');
  const found = boxes(html);
  assert.deepEqual(found.map(isChecked), [false, true, true]);
  for (const box of found) assert.match(box, / disabled(?=[ >])/);
  assert.doesNotMatch(html, /\[[ xX]\]/, 'the markers are removed');
  assert.match(html, /class="contains-task-list"/);
  assert.equal(html.match(/<li class="task-list-item"/g).length, 3);
});

test('the item text is the checkbox label', () => {
  const html = render('- [x] buy **milk**\n');
  assert.match(html, /<label class="task-label"><input [^>]*checked[^>]*>buy <strong>milk<\/strong><\/label>/);
});

test('works in numbered lists, nested lists, and loose and tight lists', () => {
  const ordered = render('1. [x] one\n2. [ ] two\n');
  assert.deepEqual(boxes(ordered).map(isChecked), [true, false]);
  assert.match(ordered, /<ol class="contains-task-list">/);

  const nested = render('- [ ] parent\n  - [x] child\n  - plain child\n- plain\n');
  assert.deepEqual(boxes(nested).map(isChecked), [false, true]);
  assert.equal(nested.match(/<li class="task-list-item"/g).length, 2);
  // The plain item beside the tasks is an ordinary item, and so is its list.
  assert.match(nested, /<li>plain child<\/li>/);

  const loose = render('- [x] one\n\n- [ ] two\n\n  more text\n');
  assert.deepEqual(boxes(loose).map(isChecked), [true, false]);
  assert.match(loose, /<p>more text<\/p>/);
});

test('works inside block quotes and callouts', () => {
  const quote = render('> - [x] quoted\n> - [ ] too\n');
  assert.deepEqual(boxes(quote).map(isChecked), [true, false]);
  const callout = render('> [!TIP]\n> - [x] in a callout\n> - [ ] and one more\n');
  assert.match(callout, /data-callout="tip"/);
  assert.deepEqual(boxes(callout).map(isChecked), [true, false]);
});

test('stays text unless the marker starts the item and a space follows', () => {
  for (const source of ['- a [ ] b\n', '- [ ]no space\n', '- [x]\n', '- [] empty\n', '- [y] other\n', '- [  ] two spaces\n', '[ ] not in a list\n']) {
    const html = render(source);
    assert.equal(boxes(html).length, 0, source);
    assert.doesNotMatch(html, /task-list/, source);
  }
  assert.match(render('- [ ]no space\n'), /\[ \]no space/);
});

test('only the first paragraph of an item can hold the marker', () => {
  assert.equal(boxes(render('- ```\n  [ ] code\n  ```\n')).length, 0);
  assert.equal(boxes(render('- text\n\n  [ ] later paragraph\n')).length, 0);
  assert.equal(boxes(render('- `[ ] code span`\n')).length, 0);
});

test('keeps links, emphasis and multi-line text in the item', () => {
  const html = render('- [ ] see [the docs](https://example.com)\n  and more\n');
  assert.match(html, /<a href="https:\/\/example.com">the docs<\/a>/);
  assert.equal(boxes(html).length, 1);
  assert.match(html, /and more<\/label>/);
});

test('plain lists are untouched', () => {
  const html = render('- one\n- two\n');
  assert.equal(html, '<ul>\n<li>one</li>\n<li>two</li>\n</ul>\n');
});
