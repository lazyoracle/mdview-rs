import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyHistory, lastScroll, rememberScroll, targetIndex, travel, visit } from './history.js';

const at = (path, scrollTop = 0, anchor) => ({ path, scrollTop, ...(anchor ? { anchor } : {}) });
const build = (...paths) => paths.reduce((history, path) => visit(history, at(path)), emptyHistory());
const paths = (history) => history.entries.map((entry) => entry.path);
const always = async () => null;
const missing = (...gone) => async (entry) => (gone.includes(entry.path) ? 'file no longer exists' : null);

test('records each place in order', () => {
  const history = build('/a', '/b', '/c');

  assert.deepEqual(paths(history), ['/a', '/b', '/c']);
  assert.equal(history.index, 2);
});

test('goes back and forward', async () => {
  const back = await travel(build('/a', '/b'), -1, '/b', always);
  assert.equal(back.entry.path, '/a');

  const forward = await travel(back.history, 1, '/a', always);
  assert.equal(forward.entry.path, '/b');
});

test('has nowhere to go past either end', async () => {
  const history = build('/a', '/b');

  assert.equal(targetIndex(history, 1, '/b'), null);
  assert.equal(targetIndex(build('/a'), -1, '/a'), null);
  assert.equal((await travel(build('/a'), -1, '/a', always)).entry, null);
});

test('going somewhere new after going back discards the forward history', async () => {
  const { history } = await travel(build('/a', '/b', '/c'), -1, '/c', always);

  assert.deepEqual(paths(visit(history, at('/d'))), ['/a', '/b', '/d']);
});

test('does not record the same place twice in a row', () => {
  assert.equal(visit(build('/a'), at('/a')).entries.length, 1);
  assert.equal(visit(build('/a'), at('/a', 400)).entries.length, 2);
  assert.equal(visit(build('/a'), at('/a', null, 'intro')).entries.length, 2);
});

test('keeps at most 100 entries', () => {
  const history = build(...Array.from({ length: 130 }, (_, i) => `/${i}`));

  assert.equal(history.entries.length, 100);
  assert.equal(history.entries[0].path, '/30');
  assert.equal(history.index, 99);
});

test('skips files that are gone, in either direction, and forgets them', async () => {
  const back = await travel(build('/a', '/b', '/c', '/d'), -1, '/d', missing('/b', '/c'));
  assert.equal(back.entry.path, '/a');
  assert.deepEqual(back.skipped, [
    { path: '/c', reason: 'file no longer exists' },
    { path: '/b', reason: 'file no longer exists' }
  ]);
  assert.deepEqual(paths(back.history), ['/a', '/d']);
  assert.equal(back.history.index, 0);

  const forward = await travel({ ...build('/a', '/b', '/c'), index: 0 }, 1, '/a', missing('/b'));
  assert.equal(forward.entry.path, '/c');
  assert.equal(forward.history.index, 1);
});

test('stays put when nothing further back still exists', async () => {
  const result = await travel(build('/a', '/b'), -1, '/b', missing('/a'));

  assert.equal(result.entry, null);
  assert.deepEqual(paths(result.history), ['/b']);
  assert.equal(result.history.index, 0);
});

test('does not stop twice on one place once the entry between is gone', async () => {
  const result = await travel(build('/a', '/b', '/a', '/c'), -1, '/c', missing('/b'));
  assert.deepEqual(paths(result.history), ['/a', '/b', '/a', '/c']);

  const further = await travel(result.history, -1, '/a', missing('/b'));
  assert.deepEqual(paths(further.history), ['/a', '/c']);
  assert.equal(further.entry, null);
});

test('an emptied pane goes back to what it was last showing', async () => {
  const result = await travel(build('/a', '/b'), -1, null, always);

  assert.equal(result.entry.path, '/b');
  assert.equal(result.history.index, 1);
});

test('remembers the scroll position of the place being shown only', () => {
  const history = build('/a', '/b');

  rememberScroll(history, '/a', 999);
  assert.equal(history.entries[1].scrollTop, 0);
  rememberScroll(history, '/b', 250);
  assert.equal(history.entries[1].scrollTop, 250);
});

test('finds where a document was last left', () => {
  const history = build('/a', '/b');
  rememberScroll(history, '/b', 70);

  assert.equal(lastScroll(history, '/b'), 70);
  assert.equal(lastScroll(history, '/a'), 0);
  assert.equal(lastScroll(history, '/never'), 0);
});
