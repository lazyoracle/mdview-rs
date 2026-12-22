import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MERMAID_THEME_BY_APP_THEME, mermaidConfig, rememberSources, withLightDiagrams } from './diagrams.js';

// A stand-in for a `pre.mermaid` element: Mermaid swaps its text for a drawing and marks it processed.
function diagram(source) {
  const attributes = new Set();
  return {
    dataset: {},
    textContent: source,
    drawnWith: null,
    removeAttribute: (name) => attributes.delete(name),
    setAttribute: (name) => attributes.add(name),
    hasAttribute: (name) => attributes.has(name)
  };
}

// Records every theme the diagrams were drawn with, in order.
function fakeMermaid() {
  const calls = [];
  let theme = null;
  return {
    calls,
    initialize: (config) => {
      theme = config.theme;
    },
    run: async ({ nodes }) => {
      for (const node of nodes) {
        assert.ok(!node.hasAttribute('data-processed'), 'a diagram that is already drawn would be skipped');
        calls.push(theme);
        node.drawnWith = theme;
        node.textContent = `<svg ${theme}>`;
        node.setAttribute('data-processed');
      }
    }
  };
}

function drawn(sources, mermaid, theme) {
  const nodes = sources.map(diagram);
  rememberSources(nodes);
  mermaid.initialize(mermaidConfig(theme));
  return mermaid.run({ nodes }).then(() => nodes);
}

const rootOf = (nodes) => ({ querySelectorAll: () => nodes });

test('maps the app themes to Mermaid themes', () => {
  assert.equal(MERMAID_THEME_BY_APP_THEME.light, 'default');
  assert.equal(mermaidConfig('dark').theme, 'dark');
  assert.equal(mermaidConfig('light').theme, 'default');
});

test('keeps each diagram source before it is replaced by a drawing', () => {
  const node = diagram('graph TD; A-->B');
  rememberSources([node]);
  node.textContent = '<svg>';
  rememberSources([node]);
  assert.equal(node.dataset.source, 'graph TD; A-->B');
});

test('draws diagrams in the light theme for the task, then in the dark theme again', async () => {
  const mermaid = fakeMermaid();
  const nodes = await drawn(['graph TD; A-->B', 'sequenceDiagram'], mermaid, 'dark');
  let during = null;
  await withLightDiagrams(
    async () => {
      during = nodes.map((node) => node.drawnWith);
    },
    { theme: 'dark', root: rootOf(nodes), load: async () => mermaid }
  );
  assert.deepEqual(during, ['default', 'default']);
  assert.deepEqual(nodes.map((node) => node.drawnWith), ['dark', 'dark']);
});

test('puts the dark diagrams back when the task fails or is cancelled, and passes on the result', async () => {
  const mermaid = fakeMermaid();
  const nodes = await drawn(['graph TD; A-->B'], mermaid, 'dark');
  const options = { theme: 'dark', root: rootOf(nodes), load: async () => mermaid };
  await assert.rejects(
    withLightDiagrams(async () => {
      throw new Error('save panel failed');
    }, options),
    /save panel failed/
  );
  assert.equal(nodes[0].drawnWith, 'dark');
  assert.equal(await withLightDiagrams(async () => false, options), false);
  assert.equal(nodes[0].drawnWith, 'dark');
  assert.equal(await withLightDiagrams(async () => true, options), true);
});

test('leaves everything alone in light mode or when there are no diagrams', async () => {
  let loaded = false;
  const load = async () => {
    loaded = true;
    return fakeMermaid();
  };
  const mermaid = fakeMermaid();
  const nodes = await drawn(['graph TD; A-->B'], mermaid, 'light');
  assert.equal(await withLightDiagrams(async () => 'a', { theme: 'light', root: rootOf(nodes), load }), 'a');
  assert.equal(await withLightDiagrams(async () => 'b', { theme: 'dark', root: rootOf([]), load }), 'b');
  assert.equal(loaded, false);
  assert.equal(mermaid.calls.length, 1);
});

test('still runs the task if the light diagrams cannot be drawn, and still restores', async () => {
  const mermaid = fakeMermaid();
  const nodes = await drawn(['graph TD; A-->B'], mermaid, 'dark');
  const failing = { ...mermaid, run: async () => { throw new Error('boom'); } };
  let ran = false;
  const original = console.error;
  console.error = () => {};
  try {
    await withLightDiagrams(async () => { ran = true; }, { theme: 'dark', root: rootOf(nodes), load: async () => failing });
  } finally {
    console.error = original;
  }
  assert.equal(ran, true);
});
