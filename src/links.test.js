import assert from 'node:assert/strict';
import { test } from 'node:test';
import MarkdownIt from 'markdown-it';
import { headingIds, linkLabel, parseFileUrl, resolveLocalReference, slugify } from './links.js';

// The href exactly as the renderer receives it from markdown-it.
function follow(markdown) {
  const href = new MarkdownIt().parseInline(markdown, {})[0].children[0].attrGet('href');
  return parseFileUrl(resolveLocalReference(href, '/docs'));
}

test('keeps the section of a link to another document', () => {
  assert.deepEqual(follow('[x](other.md#setup)'), { path: '/docs/other.md', fragment: 'setup' });
  assert.deepEqual(follow('[x](../up.md)'), { path: '/up.md', fragment: '' });
});

test('opens file names that need encoding', () => {
  assert.equal(follow('[x](<my notes.md>)').path, '/docs/my notes.md');
  assert.equal(follow('[x](my%20notes.md)').path, '/docs/my notes.md');
  assert.equal(follow('[x](café.md)').path, '/docs/café.md');
  assert.equal(follow('[x](100%.md)').path, '/docs/100%.md');
  assert.equal(follow('[x](c%23.md#a)').path, '/docs/c#.md');
});

test('leaves web addresses and in-page links alone', () => {
  for (const href of ['https://example.com/a%20b', 'mailto:a@b.c', '#here']) {
    assert.equal(resolveLocalReference(href, '/docs'), href);
  }
});

test('matches a section written as an id or as the heading text', () => {
  assert.deepEqual(headingIds('caf%C3%A9'), ['café']);
  assert.deepEqual(headingIds('My%20Heading'), ['My Heading', 'my-heading']);
  assert.deepEqual(headingIds(''), []);
  assert.equal(slugify('  Release  Checklist! '), 'release-checklist');
});

// What the status bar shows for a link under the pointer.
function shown(markdown) {
  const href = new MarkdownIt().parseInline(markdown, {})[0].children[0].attrGet('href');
  return linkLabel(resolveLocalReference(href, '/docs'));
}

test('shows where a link goes', () => {
  assert.equal(shown('[x](https://example.com/a?b=1#c)'), 'https://example.com/a?b=1#c');
  assert.equal(shown('[x](mailto:a@b.c)'), 'mailto:a@b.c');
  assert.equal(shown('[x](#setup)'), '#setup');
});

test('shows the path of a link to a local file, with its section', () => {
  assert.equal(shown('[x](other.md)'), '/docs/other.md');
  assert.equal(shown('[x](../up.md#setup)'), '/up.md#setup');
  assert.equal(shown('[x](<my notes.md#a>)'), '/docs/my notes.md#a');
  assert.equal(shown('[x](café.md)'), '/docs/café.md');
});

test('shows nothing for a link without an address', () => {
  assert.equal(linkLabel(''), '');
  assert.equal(linkLabel(null), '');
});
