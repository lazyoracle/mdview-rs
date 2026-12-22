import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ACCENTS, applyAccent } from './accents.js';

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
const githubCss = readFileSync(new URL('../node_modules/highlight.js/styles/github.css', import.meta.url), 'utf8');

// What src/styles.css used to get from github.css (the light theme), pinned so the light look cannot drift.
const LIGHT = {
  text: '#24292e', keyword: '#d73a49', entity: '#6f42c1', constant: '#005cc5', string: '#032f62', variable: '#e36209',
  comment: '#6a737d', tag: '#22863a', bullet: '#735c0f', inserted: '#22863a', 'inserted-bg': '#f0fff4',
  deleted: '#b31d28', 'deleted-bg': '#ffeef0'
};

function declarations(selector) {
  const start = css.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `${selector} not found`);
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

// `.hljs-*` rules as { classes: ['keyword', ...], body } from a stylesheet, without comments.
function tokenRules(source) {
  const rules = [];
  for (const [, selectors, body] of source.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors.includes('.hljs-')) continue;
    // The last class of each selector is the token it colours (`.hljs-meta .hljs-keyword` colours a keyword).
    const classes = selectors.split(',').map((selector) => /\.hljs-([\w]+)(?:\.[\w]+)*\s*$/.exec(selector.trim())?.[1]);
    rules.push({ classes: classes.filter(Boolean), body: body.trim() });
  }
  return rules;
}

const colourOf = (body) => /(?:^|;|\s)color:\s*([^;]+)/.exec(body)?.[1].trim();
const used = tokenRules(css);

// Plain text, then every token colour and the pair of a changed line, against the block's background.
const colourPairs = (vars) => [
  ...Object.keys(LIGHT).filter((name) => !name.endsWith('-bg')).map((name) => [`hl-${name}`, 'pre-bg']),
  ['hl-inserted', 'hl-inserted-bg'],
  ['hl-deleted', 'hl-deleted-bg']
].filter(([, background]) => vars[background]);

test('the code block colours match what github.css gave in the light theme', () => {
  for (const [name, expected] of Object.entries(LIGHT)) {
    assert.equal(hex(resolve(light[`hl-${name}`], {})), expected, `--hl-${name}`);
  }
});

test('code in dark mode is readable in every preset', () => {
  const failures = [];
  for (const { id } of ACCENTS) {
    const properties = propertiesFor(id);
    for (const [foreground, background] of colourPairs(themes.dark)) {
      const ratio = contrast(resolve(themes.dark[foreground], properties), resolve(themes.dark[background], properties));
      if (ratio < 4.5) failures.push(`${id}: --${foreground} on --${background} is ${ratio.toFixed(2)}`);
    }
  }
  assert.deepEqual(failures, []);
});

test('code in light mode keeps github.css colours, and stays at least legible', () => {
  // github.css's keyword red and built-in orange are under 4.5:1 on white; they are kept so the light look does not change.
  const failures = [];
  for (const { id } of ACCENTS) {
    const properties = propertiesFor(id);
    for (const [foreground, background] of colourPairs(themes.light)) {
      const ratio = contrast(resolve(themes.light[foreground], properties), resolve(themes.light[background], properties));
      if (ratio < 3) failures.push(`${id}: --${foreground} on --${background} is ${ratio.toFixed(2)}`);
    }
  }
  assert.deepEqual(failures, []);
});

test('the code block text comes from the palette, not from a light-only theme', () => {
  assert.doesNotMatch(readFileSync(new URL('./App.jsx', import.meta.url), 'utf8'), /highlight\.js\/styles/);
  const block = /\.markdown-preview pre\.hljs \{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.match(block, /color:\s*var\(--hl-text\)/);
});

test('every token github.css colours has a colour here, from the palette', () => {
  const wanted = new Set(tokenRules(githubCss).filter((rule) => colourOf(rule.body)).flatMap((rule) => rule.classes));
  assert.ok(wanted.size > 10, 'github.css was not parsed');
  const have = new Map(used.filter((rule) => colourOf(rule.body)).flatMap((rule) => rule.classes.map((name) => [name, colourOf(rule.body)])));
  for (const name of wanted) {
    assert.ok(have.has(name), `.hljs-${name} has no colour`);
  }
  for (const [name, value] of have) {
    assert.match(value, /^var\(--hl-[\w-]+\)$/, `.hljs-${name} colour is not a palette variable`);
    assert.ok(themes.dark[value.slice(6, -1)], `.hljs-${name} uses an undefined ${value}`);
  }
});

test('tokens github.css colours keep their colour role', () => {
  const role = new Map(used.flatMap((rule) => rule.classes.map((name) => [name, colourOf(rule.body)])));
  const expected = {
    keyword: 'keyword', title: 'entity', attr: 'constant', number: 'constant', string: 'string', regexp: 'string',
    built_in: 'variable', symbol: 'variable', comment: 'comment', name: 'tag', bullet: 'bullet', addition: 'inserted',
    deletion: 'deleted', subst: 'text', section: 'constant'
  };
  for (const [name, colour] of Object.entries(expected)) {
    assert.equal(role.get(name), `var(--hl-${colour})`, `.hljs-${name}`);
  }
  const marked = (name) => used.find((rule) => rule.classes.includes(name) && /background/.test(rule.body))?.body ?? '';
  assert.match(marked('addition'), /background-color:\s*var\(--hl-inserted-bg\)/);
  assert.match(marked('deletion'), /background-color:\s*var\(--hl-deleted-bg\)/);
});

test('printing uses the light palette whatever the theme', () => {
  const print = css.slice(css.indexOf('@media print'));
  const start = print.indexOf(':root,');
  const block = print.slice(start, print.indexOf('\n  }', start));
  for (const name of Object.keys(LIGHT)) {
    assert.match(block, new RegExp(`--hl-${name}:\\s*${light[`hl-${name}`]};`), `--hl-${name} in @media print`);
  }
});
