// Visual regression run, enabled by MDVIEWER_VISUAL_TEST_DIR (see
// scripts/visual-test.mjs). Mirrors mdviewer's Electron `runVisualTest`.
import { invoke } from '@tauri-apps/api/core';
import { api, emitForTest } from './api.js';
import { ACCENTS } from './accents.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForContent() {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const ready =
      document.querySelector('.markdown-preview') &&
      document.querySelector('.mermaid-block svg') &&
      Array.from(document.images).every((image) => image.complete);
    if (ready) return;
    await sleep(100);
  }
  throw new Error('Visual test document did not finish rendering.');
}

async function setTheme(theme) {
  if (document.documentElement.dataset.theme !== theme) {
    document.querySelector(`[title="${theme === 'dark' ? 'Dark Mode' : 'Light Mode'}"]`)?.click();
  }
  document.querySelector('.document-body')?.scrollTo(0, 0);
  await sleep(650);
}

async function waitFor(description, predicate, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

const menuItem = (id) => document.querySelector(`.accent-menu [data-accent="${id}"]`);

async function chooseAccent(id) {
  document.querySelector('[title="Theme Colour"]')?.click();
  await waitFor(`the ${id} preset in the menu`, () => menuItem(id));
  menuItem(id).click();
  await sleep(200);
}

// The colours of a few elements that should all follow the preset.
const interfaceColours = () =>
  ['.brand', '.sidebar', '.tab.is-active'].map((selector) => {
    const style = getComputedStyle(document.querySelector(selector));
    const icon = document.querySelector(`${selector} svg`);
    return `${style.backgroundColor} ${style.borderColor} ${icon ? getComputedStyle(icon).color : ''}`;
  });

async function checkAccents() {
  const green = interfaceColours();
  for (const { id } of ACCENTS.slice(1)) {
    await chooseAccent(id);
    if (interfaceColours().some((colour, index) => colour === green[index])) {
      throw new Error(`accent: ${id} did not reach the whole interface`);
    }
    if ((await api.getSettings()).accent !== id) throw new Error(`accent: ${id} was not saved`);
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      await invoke('visual_test_capture', { name: `accent-${id}-${theme}.png` });
    }
    await setTheme('light');
  }
  await chooseAccent('green');
  if (interfaceColours().join() !== green.join()) throw new Error('accent: green did not come back');
  document.querySelector('[title="Theme Colour"]')?.click();
  await sleep(200);
  await invoke('visual_test_capture', { name: 'accent-menu.png' });
  document.body.click();
}

// Functional checks of features that screenshots cannot show.
async function runSmokeTest(outputDir) {
  if (!document.querySelector('.markdown-preview > .frontmatter:first-child th')) {
    throw new Error('frontmatter: no table at the top of the document');
  }

  const found = api.startFind('renderer', { forward: true, findNext: false });
  if (!found.matches) throw new Error('find: no matches for "renderer"');
  if (typeof CSS !== 'undefined' && 'highlights' in CSS && !CSS.highlights.has('mdview-find')) {
    throw new Error('find: highlights were not painted');
  }
  api.stopFind();

  const smokePath = `${outputDir}/smoke.md`;
  await api.writeFile(smokePath, '# Smoke one\n');
  emitForTest('files:open', [smokePath]);
  const previewHas = (text) =>
    Array.from(document.querySelectorAll('.markdown-preview h1')).some((h) => h.textContent === text);
  await waitFor('smoke.md to open', () => previewHas('Smoke one'));

  // A write from "outside" the renderer must be picked up by the watcher.
  await sleep(400);
  await invoke('visual_test_write_external', { name: 'smoke.md', content: '# Smoke two\n' });
  await waitFor('live reload after external change', () => previewHas('Smoke two'));

  document.querySelector('[title="Split View"]')?.click();
  await waitFor('split view with two panes', () => document.querySelectorAll('.workspace.is-split .pane').length === 2);
  await waitFor('a tab moved to the right pane', () => document.querySelectorAll('[data-pane-id="right"] .tab').length === 1);

  // Drag the right pane's tab back to the left pane with pointer events.
  const tab = document.querySelector('[data-pane-id="right"] .tab');
  const from = tab.getBoundingClientRect();
  const to = document.querySelector('[data-pane-id="left"] .document-body').getBoundingClientRect();
  const point = (x, y) => ({ bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: y });
  tab.dispatchEvent(new PointerEvent('pointerdown', point(from.x + 20, from.y + 10)));
  window.dispatchEvent(new PointerEvent('pointermove', point(from.x + 60, from.y + 40)));
  window.dispatchEvent(new PointerEvent('pointermove', point(to.x + to.width / 2, to.y + to.height / 2)));
  await sleep(50);
  if (!document.querySelector('[data-pane-id="left"].is-drop-target')) throw new Error('tab drag: no drop target');
  window.dispatchEvent(new PointerEvent('pointerup', point(to.x + to.width / 2, to.y + to.height / 2)));
  await waitFor('tab dragged to the left pane', () =>
    document.querySelectorAll('[data-pane-id="right"] .tab').length === 0 &&
    document.querySelectorAll('[data-pane-id="left"] .tab').length === 2);
}

export async function runVisualTestIfRequested() {
  const outputDir = await invoke('visual_test_config');
  if (!outputDir) return;
  const savedAccent = (await api.getSettings()).accent ?? 'green';
  try {
    await waitForContent();
    await chooseAccent('green');
    await setTheme('light');
    await invoke('visual_test_capture', { name: 'light.png' });
    await setTheme('dark');
    await invoke('visual_test_capture', { name: 'dark.png' });
    await setTheme('light');
    await invoke('visual_test_pdf', { name: 'print-a4.pdf' });
    await checkAccents();
    await runSmokeTest(outputDir);
    await api.setAccent(savedAccent);
    await invoke('visual_test_finish', { ok: true, message: null });
  } catch (error) {
    await api.setAccent(savedAccent);
    await invoke('visual_test_finish', { ok: false, message: `Visual test failed: ${error?.message ?? error}` });
  }
}
