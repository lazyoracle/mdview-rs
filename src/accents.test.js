import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ACCENTS, accentSwatch, applyAccent } from './accents.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const css = read('./styles.css');

// The green theme as it was before presets existed.
const GREEN = {
  light: {
    bg: '#f4f5f2', 'surface-2': '#eceee8', 'surface-3': '#fbfbf9', 'surface-4': '#f8f9f6', 'editor-bg': '#fffefb',
    'code-bg': '#eef1eb', 'pre-bg': '#f8faf6', 'quote-bg': '#f5faf7', 'quote-text': '#455149', line: '#d8dbd1',
    'line-strong': '#b7beb1', text: '#242821', muted: '#677061', accent: '#2f7d64', 'accent-soft': '#dceee7',
    'accent-strong': '#155c48', 'accent-line': '#83b7a4', 'quote-line': '#7faa9d', link: '#1b6f8f'
  },
  dark: {
    bg: '#151816', surface: '#1d211f', 'surface-2': '#272d29', 'surface-3': '#181c1a', 'surface-4': '#202622',
    'editor-bg': '#191d1b', 'code-bg': '#29302c', 'pre-bg': '#161a18', 'quote-bg': '#1d2a25', 'quote-text': '#c3d1c9',
    line: '#3b443e', 'line-strong': '#58645c', text: '#e5ebe6', muted: '#aab5ae', accent: '#70b79d',
    'accent-soft': '#294438', 'accent-strong': '#b7e2d0', link: '#83c6dd'
  }
};

function declarations(selector) {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries(Array.from(block.matchAll(/--([\w-]+):\s*([^;]+);/g), (m) => [m[1], m[2].trim()]));
}

const light = declarations(':root');
const themes = { light, dark: { ...light, ...declarations(':root[data-theme="dark"]') } };

function oklchToRgb(l, c, h) {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S
  ].map((x) => {
    const v = Math.min(1, Math.max(0, x));
    return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  });
}

// Resolves a declaration the way the browser would with the accent's properties set.
function resolve(value, properties) {
  if (value.startsWith('#')) {
    const hex = value.length === 4 ? value.replace(/[0-9a-f]/gi, '$&$&') : value;
    return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  }
  let text = value;
  const variable = /var\((--[\w-]+),\s*([^()]*)\)/;
  while (variable.test(text)) text = text.replace(variable, (_, name, fallback) => properties[name] ?? fallback);
  const match = /^oklch\(([\d.]+) calc\(([\d.]+) \* ([\d.]+)\) ([\d.]+)\)$/.exec(text);
  assert.ok(match, `not a tintable colour: ${value}`);
  return oklchToRgb(+match[1], match[2] * match[3], +match[4]);
}

function propertiesFor(id) {
  const properties = {};
  applyAccent(
    { setProperty: (name, value) => { properties[name] = value; }, removeProperty: (name) => { delete properties[name]; } },
    id
  );
  return properties;
}

const hex = (rgb) => `#${rgb.map((x) => x.toString(16).padStart(2, '0')).join('')}`;

function contrast(first, second) {
  const luminance = (rgb) => {
    const [r, g, b] = rgb.map((x) => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [high, low] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

test('offers the six presets, green first', () => {
  assert.deepEqual(ACCENTS.map((accent) => accent.id), ['green', 'blue', 'purple', 'rose', 'orange', 'graphite']);
});

test('green keeps its exact colours', () => {
  for (const [theme, expected] of Object.entries(GREEN)) {
    for (const [name, value] of Object.entries(expected)) {
      assert.equal(hex(resolve(themes[theme][name], propertiesFor('green'))), value, `${theme} --${name}`);
    }
  }
});

test('every preset changes the accent and the backgrounds', () => {
  for (const theme of Object.keys(themes)) {
    for (const name of ['bg', 'surface-2', 'accent', 'line']) {
      const colours = ACCENTS.map((accent) => hex(resolve(themes[theme][name], propertiesFor(accent.id))));
      assert.equal(new Set(colours).size, ACCENTS.length, `${theme} --${name}: ${colours}`);
    }
  }
});

test('every preset keeps text readable', () => {
  const pairs = [['text', 'surface'], ['muted', 'surface'], ['link', 'surface'], ['accent-strong', 'accent-soft']];
  for (const { id } of ACCENTS) {
    for (const [theme, vars] of Object.entries(themes)) {
      for (const [foreground, background] of pairs) {
        const colour = (name) => resolve(vars[name], propertiesFor(id));
        const ratio = contrast(colour(foreground), colour(background));
        assert.ok(ratio >= 4.5, `${id} ${theme}: --${foreground} on --${background} is ${ratio.toFixed(2)}`);
      }
    }
  }
});

test('switching back to green, or to an unknown preset, clears the overrides', () => {
  const properties = {};
  const style = {
    setProperty: (name, value) => { properties[name] = value; },
    removeProperty: (name) => { delete properties[name]; }
  };

  assert.equal(applyAccent(style, 'graphite'), 'graphite');
  assert.ok(Object.keys(properties).length);
  assert.equal(applyAccent(style, 'plaid'), 'green');
  assert.deepEqual(properties, {});
});

test('each preset has a distinct swatch', () => {
  assert.equal(new Set(ACCENTS.map(accentSwatch)).size, ACCENTS.length);
});

test('the backend accepts exactly the same presets', () => {
  const list = /const ACCENTS: \[&str; \d+\] =\s*\[([^\]]*)\]/.exec(read('../src-tauri/src/settings.rs'));
  assert.ok(list, 'ACCENTS not found in settings.rs');
  assert.deepEqual(Array.from(list[1].matchAll(/"(\w+)"/g), (m) => m[1]), ACCENTS.map((accent) => accent.id));
});

test('no green is hard-coded in the stylesheet', () => {
  assert.doesNotMatch(css, /#83b7a4|#7faa9d/i);
});
