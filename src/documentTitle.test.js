import assert from 'node:assert/strict';
import { test } from 'node:test';
import { documentTitle, pdfExportOptions, pdfFileName, printOptions } from './documentTitle.js';

test('a frontmatter title wins over the first heading', () => {
  assert.equal(documentTitle('---\ntitle: From frontmatter\n---\n# From heading\n', 'notes.md'), 'From frontmatter');
});

test('a quoted frontmatter title is unquoted', () => {
  assert.equal(documentTitle('---\ntitle: "Plan: v2"\n---\n# Heading\n', 'notes.md'), 'Plan: v2');
});

test('the first top-level heading is used when there is no frontmatter title', () => {
  assert.equal(documentTitle('Intro text\n\n# Project plan\n\nBody\n\n# Second\n', 'notes.md'), 'Project plan');
  assert.equal(documentTitle('---\ndate: 2026-01-01\n---\n# Project plan\n', 'notes.md'), 'Project plan');
});

test('inline Markdown is removed from the heading', () => {
  assert.equal(documentTitle('# **Bold** and `code` and [link](https://x.test) and *it*\n', 'n.md'), 'Bold and code and link and it');
  assert.equal(documentTitle('# ![logo](a.png) Brand ~~old~~\n', 'n.md'), 'logo Brand old');
  assert.equal(documentTitle('Two\nlines\n===\n', 'n.md'), 'Two lines');
});

test('setext and closed ATX top-level headings count', () => {
  assert.equal(documentTitle('Setext title\n============\n', 'n.md'), 'Setext title');
  assert.equal(documentTitle('# Closed #\n', 'n.md'), 'Closed');
});

test('only level-1 headings count', () => {
  assert.equal(documentTitle('## Not it\n\n### Nor this\n', 'notes.md'), 'notes');
  assert.equal(documentTitle('## Not it\n\n# It\n', 'notes.md'), 'It');
});

test('a # inside a fenced or indented code block is not a heading', () => {
  assert.equal(documentTitle('```sh\n# a comment\n```\n\n# Real\n', 'notes.md'), 'Real');
  assert.equal(documentTitle('```sh\n# a comment\n```\n', 'notes.md'), 'notes');
  assert.equal(documentTitle('    # indented code\n', 'notes.md'), 'notes');
});

test('an empty or blank frontmatter title falls through to the heading', () => {
  assert.equal(documentTitle('---\ntitle:\n---\n# Heading\n', 'notes.md'), 'Heading');
  assert.equal(documentTitle('---\ntitle: "   "\n---\n# Heading\n', 'notes.md'), 'Heading');
  assert.equal(documentTitle('---\ntitle: [a, b]\n---\n# Heading\n', 'notes.md'), 'Heading');
});

test('an empty heading falls through to the file name', () => {
  assert.equal(documentTitle('# \n\ntext\n', 'notes.md'), 'notes');
});

test('the file name is used without its Markdown extension', () => {
  assert.equal(documentTitle('no heading', 'notes.md'), 'notes');
  assert.equal(documentTitle('no heading', 'Notes.MARKDOWN'), 'Notes');
  assert.equal(documentTitle('no heading', 'v1.2 plan.md'), 'v1.2 plan');
  assert.equal(documentTitle('no heading', 'old.mkd'), 'old');
  assert.equal(documentTitle('no heading', '/some/dir/notes.md'), 'notes');
  assert.equal(documentTitle('no heading', 'README'), 'README');
  assert.equal(documentTitle('', 'empty.md'), 'empty');
  assert.equal(documentTitle(undefined, 'empty.md'), 'empty');
});

test('invalid frontmatter does not break the title', () => {
  assert.equal(documentTitle('---\ntitle: [unclosed\n---\n# Heading\n', 'notes.md'), 'Heading');
});

test('the PDF file name is the Markdown name with .pdf', () => {
  assert.equal(pdfFileName('notes.md'), 'notes.pdf');
  assert.equal(pdfFileName('Notes.MARKDOWN'), 'Notes.pdf');
  assert.equal(pdfFileName('v1.2 plan.md'), 'v1.2 plan.pdf');
  assert.equal(pdfFileName('/dir/notes.md'), 'notes.pdf');
  assert.equal(pdfFileName(''), 'markdown.pdf');
  assert.equal(pdfFileName(undefined), 'markdown.pdf');
});

test('export options carry the file name and the title', () => {
  assert.deepEqual(pdfExportOptions({ name: 'notes.md', content: '# Project plan\n' }), {
    defaultPath: 'notes.pdf',
    title: 'Project plan'
  });
});

test('the Print panel is named after the file', () => {
  assert.deepEqual(printOptions({ name: 'v1.2 plan.md', content: '# Project plan\n' }), { title: 'v1.2 plan' });
  assert.equal(printOptions(undefined), undefined);
});
