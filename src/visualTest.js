// Visual regression run, enabled by MDVIEWER_VISUAL_TEST_DIR (see
// scripts/visual-test.mjs). Mirrors mdviewer's Electron `runVisualTest`.
import { invoke } from '@tauri-apps/api/core';
import { api, emitForTest } from './api.js';
import { ACCENTS } from './accents.js';
import { pdfExportOptions } from './documentTitle.js';
import { withLightDiagrams } from './diagrams.js';
import { lineInView } from './scrollSyncDom.js';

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
  await waitFor('the left pane to show as a drop target', () => document.querySelector('[data-pane-id="left"].is-drop-target'));
  window.dispatchEvent(new PointerEvent('pointerup', point(to.x + to.width / 2, to.y + to.height / 2)));
  await waitFor('tab dragged to the left pane', () =>
    document.querySelectorAll('[data-pane-id="right"] .tab').length === 0 &&
    document.querySelectorAll('[data-pane-id="left"] .tab').length === 2);
}

const pane = (id) => document.querySelector(`[data-pane-id="${id}"]`);
const tabNames = (id) => Array.from(pane(id).querySelectorAll('.tab span'), (tab) => tab.textContent);
const activeTab = (id) => pane(id).querySelector('.tab.is-active span')?.textContent;
const body = (id) => pane(id).querySelector('.document-body');
const link = (id, text) =>
  Array.from(pane(id).querySelectorAll('.markdown-preview a')).find((anchor) => anchor.textContent === text);
const click = (element, init = {}) =>
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
const historyButton = (id, title) => pane(id).querySelector(`[title^="${title}"]`);
const press = (key) => window.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey: true, bubbles: true }));

// Distance of a heading from the top of its pane.
const offset = (id, heading) =>
  pane(id).querySelector(`#${heading}`).getBoundingClientRect().top - body(id).getBoundingClientRect().top;
const atHeading = (id, heading) => Math.abs(offset(id, heading) - 16) < 4;
const near = (id, scrollTop) => Math.abs(body(id).scrollTop - scrollTop) < 4;
const showing = (id, name) => activeTab(id) === name && pane(id).querySelector('.markdown-preview');

async function scrollTo(id, top) {
  body(id).scrollTop = top;
  body(id).dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
  await sleep(150);
}

// Tables wrap their text instead of scrolling sideways. Only a table whose whole
// words can't fit may scroll, as on GitHub: in a narrow pane that is the 12-column
// and the unbreakable-word tables, but never the one with long text.
async function checkTablesWrap() {
  const scrolling = () =>
    Array.from(document.querySelectorAll('.markdown-table-wrapper'))
      .filter((wrapper) => wrapper.scrollWidth > wrapper.clientWidth + 1)
      .map((wrapper) => `${wrapper.previousElementSibling?.textContent ?? 'table'} (${wrapper.scrollWidth} > ${wrapper.clientWidth})`);
  const show = async (name) => {
    document.querySelector('#long-text-table')?.scrollIntoView({ block: 'start' });
    await sleep(300);
    await invoke('visual_test_capture', { name });
  };
  await show('tables-wide.png');
  if (scrolling().length) throw new Error(`tables scroll sideways: ${scrolling()}`);
  document.querySelector('[title="Split View"]').click();
  await waitFor('a narrower pane', () => document.querySelector('.workspace.is-split'));
  await sleep(300);
  await show('tables-narrow.png');
  const narrow = scrolling().filter((name) => name.startsWith('Long text table'));
  document.querySelector('[title="Split View"]').click();
  await waitFor('a single pane', () => !document.querySelector('.workspace.is-split'));
  document.querySelector('.document-body').scrollTo(0, 0);
  if (narrow.length) throw new Error(`tables scroll sideways in a split pane: ${narrow}`);
}

async function checkCallouts() {
  const preview = document.querySelector('.markdown-preview');
  const types = Array.from(preview.querySelectorAll('.callout'), (callout) => callout.dataset.callout);
  for (const type of ['note', 'tip', 'important', 'warning', 'caution', 'question', 'example', 'question', 'success', 'bug']) {
    if (!types.includes(type)) throw new Error(`callouts: no ${type} callout in ${types}`);
  }
  if (preview.textContent.includes('[!')) throw new Error('callouts: a marker was left in the text');
  if (!preview.querySelector('blockquote')) throw new Error('callouts: the ordinary block quote disappeared');
  const folded = preview.querySelector('details[data-callout="question"]:not([open])');
  // A folded callout is as tall as its title (the hidden body still reports a size).
  const titleHeight = folded?.querySelector('summary').offsetHeight;
  if (!folded || folded.offsetHeight > titleHeight + 4) throw new Error('callouts: the folded callout is not folded');
  folded.querySelector('summary').click();
  await waitFor('the callout to unfold', () => folded.open && folded.offsetHeight > titleHeight + 10);
  folded.querySelector('summary').click();
  await waitFor('the callout to fold again', () => !folded.open);

  for (const theme of ['light', 'dark']) {
    await setTheme(theme);
    document.querySelector('.markdown-preview #callouts').scrollIntoView({ block: 'start' });
    await sleep(300);
    await invoke('visual_test_capture', { name: `callouts-${theme}.png` });
  }
  await setTheme('light');
  document.querySelector('.markdown-preview #callouts').scrollIntoView({ block: 'start' });
  document.querySelector('.document-body').scrollBy(0, 560);
  await sleep(300);
  await invoke('visual_test_capture', { name: 'callouts-nested.png' });
  document.querySelector('.document-body').scrollTo(0, 0);
}

// Task lists, footnotes and emoji in the fixture: checkboxes that are read-only and
// read clearly, footnote links that are steps in the pane's history, and emoji that
// are replaced except in code.
async function checkTasksFootnotesEmoji() {
  const { rgba, contrast } = colourTools();
  const preview = () => pane('left').querySelector('.markdown-preview');
  const boxes = () => Array.from(preview().querySelectorAll('input.task-checkbox'));
  const section = () => preview().querySelector('#task-lists-footnotes-and-emoji');
  if (!section()) throw new Error('tasks: the fixture has no task list section');

  // Seven tasks, four of them done; none can be changed by clicking.
  if (boxes().length !== 7) throw new Error(`tasks: ${boxes().length} checkboxes, expected 7`);
  if (boxes().filter((box) => box.checked).length !== 4) throw new Error('tasks: the wrong number are checked');
  if (!boxes().every((box) => box.disabled && box.type === 'checkbox')) throw new Error('tasks: a checkbox is not a disabled checkbox');
  if (!boxes().every((box) => box.labels[0]?.textContent.trim())) throw new Error('tasks: a checkbox has no text label');
  const first = boxes()[0];
  click(first);
  click(boxes()[1]);
  if (!boxes()[0].checked || boxes()[1].checked) throw new Error(`tasks: clicking changed a checkbox (${boxes().map((box) => box.checked)})`);
  if (!preview().textContent.includes('[ ]no space')) throw new Error('tasks: "[ ]no space" is not left as text');
  if (getComputedStyle(first.closest('li')).listStyleType !== 'none') {
    throw new Error('tasks: a task item still has its bullet');
  }

  // Emoji are replaced, but not in code; unknown names and emoticons stay.
  const text = section().parentElement.textContent;
  for (const emoji of ['🎉', '👍', '✅']) if (!text.includes(emoji)) throw new Error(`emoji: no ${emoji}`);
  if (!Array.from(preview().querySelectorAll('code')).some((code) => code.textContent === ':tada:')) {
    throw new Error('emoji: the shortcode in a code span was replaced');
  }
  for (const kept of [':not_a_thing:', ':).']) if (!text.includes(kept)) throw new Error(`emoji: ${kept} was changed`);

  // Checked and unchecked look different and can be told from the page, in both themes and
  // in a non-green theme colour.
  const surface = (element) => {
    for (let node = element.parentElement; node; node = node.parentElement) {
      const colour = rgba(getComputedStyle(node).backgroundColor);
      if (colour[3] === 255) return colour;
    }
    return [255, 255, 255, 255];
  };
  const problems = [];
  for (const theme of ['light', 'dark']) {
    for (const id of ['green', 'purple']) {
      await chooseAccent(id);
      await setTheme(theme);
      const [checked, open] = [boxes().find((box) => box.checked), boxes().find((box) => !box.checked)];
      const page = surface(checked);
      const checkedFill = rgba(getComputedStyle(checked).backgroundColor);
      const openEdge = rgba(getComputedStyle(open).borderTopColor);
      const openFill = rgba(getComputedStyle(open).backgroundColor);
      if (contrast(checkedFill, page) < 3) problems.push(`${theme} ${id}: the checked box is ${contrast(checkedFill, page).toFixed(2)} against the page`);
      if (contrast(openEdge, page) < 3) problems.push(`${theme} ${id}: the unchecked box's edge is ${contrast(openEdge, page).toFixed(2)} against the page`);
      if (openFill[3] !== 0 && contrast(openFill, checkedFill) < 1.5) problems.push(`${theme} ${id}: the boxes look alike`);
      section().scrollIntoView({ block: 'start' });
      await sleep(300);
      await invoke('visual_test_capture', { name: `tasks-${theme}-${id}.png` });
    }
  }
  await setTheme('light');
  await chooseAccent('green');
  if (problems.length) throw new Error(`tasks: ${problems.join('; ')}`);

  // Find in page looks through the checkbox labels and the notes.
  for (const phrase of ['nested open task', 'second paragraph is indented']) {
    if (!api.startFind(phrase, { forward: true, findNext: false }).matches) throw new Error(`find: no match for "${phrase}"`);
  }
  api.stopFind();

  // Footnotes: references and notes are linked, and following them is history.
  const refs = Array.from(preview().querySelectorAll('sup.footnote-ref a'), (anchor) => anchor.textContent);
  if (refs.join() !== '1,2,1') throw new Error(`footnotes: references are numbered ${refs}`);
  if (preview().querySelectorAll('.footnotes li.footnote-item').length !== 2) throw new Error('footnotes: expected two notes');
  const view = body('left');
  const inView = (element) => {
    const [rect, area] = [element.getBoundingClientRect(), view.getBoundingClientRect()];
    return rect.top >= area.top - 2 && rect.bottom <= area.bottom + 2;
  };
  const reference = () => preview().querySelector('[id="fnref:1"]');
  const note = () => preview().querySelector('[id="fn:1"]');
  section().scrollIntoView({ block: 'start' });
  view.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
  await sleep(300);
  const start = view.scrollTop;
  if (!inView(reference())) throw new Error('footnotes: the first reference is not in view from the section heading');
  const backButton = historyButton('left', 'Back');
  const forwardButton = historyButton('left', 'Forward');
  const wasDisabled = backButton.disabled;

  click(reference().querySelector('a'));
  await waitFor('the footnote to scroll into view', () => inView(note()));
  if (backButton.disabled) throw new Error('footnotes: following a reference is not a step in the history');
  await invoke('visual_test_capture', { name: 'footnotes-jump.png' });

  click(note().querySelector('a.footnote-backref'));
  await waitFor('the ↩ link to return to the reference', () => inView(reference()) && !inView(note()));
  click(backButton);
  await waitFor('Back to return to the footnote', () => inView(note()) && !inView(reference()));
  click(backButton);
  await waitFor('Back to return to where the reader was', () => near('left', start));
  if (backButton.disabled !== wasDisabled) throw new Error('footnotes: the history before the first jump changed');
  click(forwardButton);
  await waitFor('Forward to reach the footnote', () => inView(note()) && !inView(reference()));
  click(forwardButton);
  await waitFor('Forward to reach the reference', () => inView(reference()) && !inView(note()));

  // The same document in both panes: a jump in one leaves the other where it was.
  const tab = pane('left').querySelector('.tab.is-active');
  tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 80 }));
  await waitFor('the tab menu', () => document.querySelector('.tab-context-menu'));
  Array.from(document.querySelectorAll('.tab-context-menu button')).find((button) => button.textContent === 'Split Right').click();
  await waitFor('the document in both panes', () => pane('right') && showing('right', activeTab('left')));
  await scrollTo('left', 0);
  await scrollTo('right', 0);
  const rightRef = pane('right').querySelector('[id="fnref:1"]');
  rightRef.scrollIntoView({ block: 'center' });
  body('right').dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
  await sleep(300);
  const leftBefore = body('left').scrollTop;
  click(rightRef.querySelector('a'));
  await waitFor('the right pane to reach its footnote', () => {
    const [rect, area] = [pane('right').querySelector('[id="fn:1"]').getBoundingClientRect(), body('right').getBoundingClientRect()];
    return rect.top >= area.top - 2 && rect.bottom <= area.bottom + 2;
  });
  if (Math.abs(body('left').scrollTop - leftBefore) > 2) throw new Error('footnotes: a jump in the right pane moved the left pane');
  document.querySelector('[title="Split View"]').click();
  await waitFor('a single pane', () => !document.querySelector('.workspace.is-split'));
  await setTheme('light');
}

async function checkDiagramsSurviveRerender() {
  document.querySelector('[title="Help"]')?.click();
  await sleep(200);
  if (!document.querySelector('.mermaid-block svg')) throw new Error('a re-render threw away the Mermaid diagram');
  document.body.click();
  await sleep(100);
}

async function checkNavigation(outputDir) {
  const filler = Array.from({ length: 60 }, (_, i) => `Filler line ${i}.`).join('\n\n');
  const code = Array.from({ length: 30 }, () => `\`\`\`js\n${'const a = 1;\n'.repeat(12)}\`\`\``).join('\n\n');
  await api.writeFile(
    `${outputDir}/nav-a.md`,
    `# Nav A\n\n[to target](#target) [to b](nav-b.md#part) [spaces](<nav with spaces.md>) [gone](nav-gone.md)\n\n${filler}\n\n${code}\n\n## Target\n\n${filler}\n`
  );
  await api.writeFile(`${outputDir}/nav-b.md`, `# Nav B\n\n[home](nav-a.md)\n\n${filler}\n\n## Part\n\n${filler}\n`);
  await api.writeFile(`${outputDir}/nav with spaces.md`, '# Spaces\n');

  // Start from one unsplit pane.
  document.querySelector('[title="Close Empty Pane"]')?.click();
  emitForTest('files:open', [`${outputDir}/nav-a.md`]);
  await waitFor('nav-a.md to open', () => showing('left', 'nav-a.md'));
  const tabCount = tabNames('left').length;

  // In-document link, then back and forward with the buttons.
  await scrollTo('left', 40);
  click(link('left', 'to target'));
  await waitFor('the anchor link to reach its heading', () => atHeading('left', 'target'));
  click(historyButton('left', 'Back'));
  await waitFor('back to restore the position', () => near('left', 40));
  click(historyButton('left', 'Forward'));
  await waitFor('forward to return to the heading', () => atHeading('left', 'target'));

  // A link to another document replaces the tab and lands on its section.
  await scrollTo('left', 80);
  click(link('left', 'to b'));
  await waitFor('nav-b.md#part', () => showing('left', 'nav-b.md') && atHeading('left', 'part'));
  if (tabNames('left').length !== tabCount) throw new Error(`link opened a new tab: ${tabNames('left')}`);
  press('[');
  await waitFor('⌘[ to return to nav-a.md where it was', () => showing('left', 'nav-a.md') && near('left', 80));
  press(']');
  await waitFor('⌘] to return to nav-b.md', () => showing('left', 'nav-b.md') && atHeading('left', 'part'));
  window.dispatchEvent(new MouseEvent('mouseup', { button: 3, bubbles: true }));
  await waitFor('the mouse back button', () => showing('left', 'nav-a.md'));

  click(link('left', 'spaces'));
  await waitFor('a link with spaces', () => showing('left', 'nav with spaces.md'));
  press('[');
  await waitFor('back from the spaced file', () => showing('left', 'nav-a.md'));

  click(link('left', 'gone'));
  await waitFor('a status for the missing file', () =>
    document.querySelector('.statusbar').textContent.includes("Can't open nav-gone.md: file not found"));
  if (activeTab('left') !== 'nav-a.md') throw new Error('a missing link changed the document');

  // ⌘-click keeps the current tab.
  click(link('left', 'to b'), { metaKey: true });
  await waitFor('⌘-click to open a second tab', () => showing('left', 'nav-b.md'));
  if (tabNames('left').length !== tabCount + 1) throw new Error(`⌘-click: ${tabNames('left')}`);
  press('[');
  await waitFor('back to the first tab', () => showing('left', 'nav-a.md'));

  // A tab with unsaved edits is never replaced.
  const clickAction = (label) =>
    Array.from(pane('left').querySelectorAll('.document-actions button'))
      .find((button) => button.textContent.trim() === label)
      .click();
  clickAction('Edit');
  await waitFor('the editor', () => pane('left').querySelector('.editor'));
  const editor = pane('left').querySelector('.editor');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(editor, `${editor.value}\nunsaved\n`);
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  await sleep(100);
  clickAction('View');
  await waitFor('the preview', () => link('left', 'spaces'));
  click(link('left', 'spaces'));
  await waitFor('the link to open beside the edited tab', () => showing('left', 'nav with spaces.md'));
  if (!tabNames('left').includes('nav-a.md')) throw new Error('an edited tab was replaced');
  press('[');
  await waitFor('back to the edited document', () => showing('left', 'nav-a.md'));
  clickAction('Revert');

  // Closing a tab, then going back, reopens it.
  press(']');
  await waitFor('forward to the spaced file', () => showing('left', 'nav with spaces.md'));
  pane('left').querySelector('.tab.is-active svg').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await waitFor('the tab to close', () => !tabNames('left').includes('nav with spaces.md'));
  press('[');
  await waitFor('back to reopen the closed file', () => showing('left', 'nav with spaces.md'));

  // A file that was deleted is skipped. History here ends: nav-a, spaces.
  pane('left').querySelector('.tab.is-active svg').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await waitFor('the tab to close again', () => !tabNames('left').includes('nav with spaces.md'));
  await invoke('visual_test_remove', { name: 'nav with spaces.md' });
  press('[');
  await waitFor('a message naming the deleted file', () =>
    document.querySelector('.statusbar').textContent.includes('Skipped nav with spaces.md: file not found'));
  if (!activeTab('left')) throw new Error('skipping a deleted file left the pane empty');

  // Each pane has its own history, and anchors stay in their own pane.
  emitForTest('files:open', [`${outputDir}/nav-a.md`]);
  await waitFor('nav-a.md', () => showing('left', 'nav-a.md'));
  const tab = pane('left').querySelector('.tab.is-active');
  tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 80 }));
  await waitFor('the tab menu', () => document.querySelector('.tab-context-menu'));
  Array.from(document.querySelectorAll('.tab-context-menu button'))
    .find((button) => button.textContent === 'Split Right')
    .click();
  await waitFor('nav-a.md in both panes', () => pane('right') && showing('right', 'nav-a.md'));
  if (!historyButton('right', 'Back').disabled) throw new Error('a new pane already had history');
  await scrollTo('left', 0);
  await scrollTo('right', 0);
  click(link('right', 'to target'));
  await waitFor('the right pane to reach the heading', () => atHeading('right', 'target'));
  if (!near('left', 0)) throw new Error('an anchor in the right pane scrolled the left pane');
  await invoke('visual_test_capture', { name: 'navigation-split.png' });
  click(historyButton('right', 'Back'));
  await waitFor('the right pane to go back', () => near('right', 0));
  if (!near('left', 0)) throw new Error('going back in the right pane moved the left pane');
}

// Dragging a tab along its own tab bar reorders it; dragging it elsewhere still moves it.
// Dragging a tab to either end of an overflowing tab bar scrolls it.
async function checkTabEdgeScroll(outputDir) {
  const names = Array.from({ length: 12 }, (_, i) => `edge-scroll-tab-${String(i + 1).padStart(2, '0')}.md`);
  for (const name of names) await api.writeFile(`${outputDir}/${name}`, `# ${name}\n`);
  emitForTest('files:open', names.map((name) => `${outputDir}/${name}`));
  await waitFor('the edge-scroll files to open', () => ['left', 'right'].some((id) => names.every((name) => tabNames(id).includes(name))));
  const home = ['left', 'right'].find((id) => tabNames(id).includes(names[0]));
  const strip = () => pane(home).querySelector('.tabs');
  const names_ = () => tabNames(home).filter((name) => name.startsWith('edge-scroll-tab-'));
  const tabEl = (name) => Array.from(strip().querySelectorAll('.tab')).find((tab) => tab.querySelector('span').textContent === name);
  const pointer = (x, y) => ({ bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: y });
  const move = (x, y) => window.dispatchEvent(new PointerEvent('pointermove', pointer(x, y)));
  const activeBefore = activeTab(home);
  if (strip().scrollWidth < strip().clientWidth + 150) throw new Error('edge scroll: the tab bar does not overflow');

  const box = () => strip().getBoundingClientRect();
  const middleY = () => box().y + box().height / 2;
  const press = (name) => {
    const tab = tabEl(name).getBoundingClientRect();
    tabEl(name).dispatchEvent(new PointerEvent('pointerdown', pointer(tab.x + tab.width / 2, middleY())));
    move(tab.x + tab.width / 2 + 8, middleY());
  };
  const release = (x, y) => window.dispatchEvent(new PointerEvent('pointerup', pointer(x, y)));
  const markers = () => strip().querySelectorAll('.tab.insert-before, .tab.insert-after');
  const atEnd = () => strip().scrollLeft >= strip().scrollWidth - strip().clientWidth - 1;

  // Pushing the pointer into the right edge scrolls right, with the marker following.
  strip().scrollLeft = 0;
  await sleep(100);
  press(names[0]);
  const rightEdge = box().right - 6;
  move(rightEdge, middleY());
  await waitFor('the tab bar to scroll right', () => strip().scrollLeft > 150, 4000);
  // The marker appears once the pointer is past the dragged tab's own neighbours.
  await waitFor('a marker where the tab would land', () => markers().length === 1, 4000);
  await invoke('visual_test_capture', { name: 'tab-edge-scroll.png' });

  // Moving back to the middle stops it. "Stopped scrolling" cannot be waited for, so
  // this is a fixed settle: the move updates the pointer synchronously, and the
  // timer would have scrolled again within these 300 ms had it kept going.
  move(box().x + box().width / 2, middleY());
  await sleep(150);
  const parked = strip().scrollLeft;
  await sleep(300);
  if (strip().scrollLeft !== parked) throw new Error(`edge scroll: kept scrolling from ${parked} to ${strip().scrollLeft}`);

  // Off the tab bar vertically, the edge does not scroll (another absence, so a fixed settle).
  const body = pane(home).querySelector('.document-body').getBoundingClientRect();
  move(rightEdge, body.y + body.height / 2);
  await sleep(300);
  if (strip().scrollLeft !== parked) throw new Error('edge scroll: scrolled while the pointer was over the document');

  // Held at the right edge it reaches the end of the bar; dropped there it goes last,
  // and the bar stays put after the drop. (Timers can run slowly in a background
  // window, so the wait is generous.)
  move(rightEdge, middleY());
  await waitFor('the tab bar to reach its end', atEnd, 20000);
  await waitFor('a marker at the end', () => markers().length === 1).catch(() => {
    throw new Error(`edge scroll: expected a marker at the end, saw ${markers().length}`);
  });
  release(rightEdge, middleY());
  await waitFor('the first tab to land last', () => tabNames(home).pop() === names[0]);
  const dropped = strip().scrollLeft;
  await sleep(300);
  if (strip().scrollLeft !== dropped) throw new Error('edge scroll: kept scrolling after the drop');
  if (activeTab(home) !== activeBefore) throw new Error(`edge scroll: the active tab changed to ${activeTab(home)}`);

  // And the left edge scrolls back to the start, where a drop puts the tab first.
  const farRight = strip().scrollLeft;
  const visible = Array.from(strip().querySelectorAll('.tab')).find((tab) => tab.getBoundingClientRect().x > box().x + 60);
  const visibleName = visible.querySelector('span').textContent;
  if (tabNames(home)[0] === visibleName) throw new Error('edge scroll: no tab to bring to the front');
  press(visibleName);
  move(box().x + 6, middleY());
  await waitFor('the tab bar to scroll back left', () => strip().scrollLeft < farRight - 100, 20000);
  await waitFor('the tab bar to reach its start', () => strip().scrollLeft === 0, 20000);
  await waitFor('a marker at the start', () => markers().length === 1).catch(() => {
    throw new Error(`edge scroll: expected a marker at the start, saw ${markers().length}`);
  });
  release(box().x + 6, middleY());
  await waitFor('that tab to land first', () => tabNames(home)[0] === visibleName);
  if (activeTab(home) !== activeBefore) throw new Error(`edge scroll: the active tab changed to ${activeTab(home)}`);
}

async function checkTabReorder(outputDir) {
  for (const letter of ['a', 'b', 'c']) await api.writeFile(`${outputDir}/order-${letter}.md`, `# Order ${letter}\n`);
  if (!pane('right')) {
    document.querySelector('[title="Split View"]')?.click();
    await waitFor('split view', () => pane('right'));
  }
  const target = (letter) => `order-${letter}.md`;
  emitForTest('files:open', ['a', 'b', 'c'].map((letter) => `${outputDir}/${target(letter)}`));
  await waitFor('the three order files to open', () =>
    ['left', 'right'].some((id) => ['a', 'b', 'c'].every((letter) => tabNames(id).includes(target(letter)))));
  const home = ['left', 'right'].find((id) => tabNames(id).includes(target('a')));
  const other = home === 'left' ? 'right' : 'left';
  const order = () => tabNames(home).filter((name) => name.startsWith('order-')).map((name) => name.slice(6, 7)).join('');
  const tabEl = (letter) =>
    Array.from(pane(home).querySelectorAll('.tab')).find((tab) => tab.querySelector('span').textContent === target(letter));
  const marked = () =>
    Array.from(pane(home).querySelectorAll('.tab.insert-before, .tab.insert-after'), (tab) =>
      `${tab.classList.contains('insert-before') ? 'before' : 'after'} ${tab.querySelector('span').textContent}`);
  const pointer = (x, y) => ({ bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: y });
  const centre = (letter) => {
    const box = tabEl(letter).getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  // Press on a tab, then move to where `where()` says (called once the drag has
  // started, so it can scroll first) and optionally release there.
  const dragTab = async (letter, where, release = true) => {
    tabEl(letter).scrollIntoView({ block: 'nearest', inline: 'center' });
    const start = centre(letter);
    tabEl(letter).dispatchEvent(new PointerEvent('pointerdown', pointer(start.x, start.y)));
    window.dispatchEvent(new PointerEvent('pointermove', pointer(start.x + 8, start.y)));
    const to = where();
    window.dispatchEvent(new PointerEvent('pointermove', pointer(to.x, to.y ?? start.y)));
    // The insertion marker and drop-target outline are drawn by a React re-render
    // that can land well after this returns, so callers wait for the thing they
    // assert on rather than this helper sleeping for a fixed time.
    if (release) window.dispatchEvent(new PointerEvent('pointerup', pointer(to.x, to.y ?? start.y)));
    return to;
  };

  if (order() !== 'abc' || activeTab(home) !== target('c')) throw new Error(`reorder: unexpected start ${order()} / ${activeTab(home)}`);
  // An inactive tab past its neighbour: the marker sits before the tab it lands in front of.
  const to = await dragTab('a', () => ({ x: centre('b').x + 12 }), false);
  await waitFor('the marker before c', () => marked().join() === `before ${target('c')}`).catch(() => {
    throw new Error(`reorder: marker was [${marked()}]`);
  });
  if (pane(home).classList.contains('is-drop-target')) throw new Error('reorder: the pane was outlined as a drop target');
  await invoke('visual_test_capture', { name: 'tab-reorder.png' });
  window.dispatchEvent(new PointerEvent('pointerup', pointer(to.x, to.y ?? centre('a').y)));
  await waitFor('a to move past b', () => order() === 'bac');
  if (activeTab(home) !== target('c')) throw new Error(`reorder: the active tab changed to ${activeTab(home)}`);
  await waitFor('the marker to clear after the drop', () => !marked().length).catch(() => {
    throw new Error('reorder: the marker stayed after the drop');
  });

  // The active tab to the front of the group: left of the first tab it passes.
  await dragTab('c', () => ({ x: tabEl('b').getBoundingClientRect().x + 4 }));
  await waitFor('c to move before b', () => order() === 'cba');
  if (activeTab(home) !== target('c')) throw new Error(`reorder: moving the active tab changed it to ${activeTab(home)}`);

  // Dropping where it already is changes nothing, and neither does a tiny movement; that is a click.
  await dragTab('b', () => ({ x: centre('b').x + 3 }));
  // Nothing appears when nothing moves, so there is no signal to wait for: a fixed
  // settle, long enough for a wrongly applied reorder to have rendered.
  await sleep(250);
  if (order() !== 'cba') throw new Error(`reorder: a drop in place changed the order to ${order()}`);
  tabEl('a').scrollIntoView({ block: 'nearest', inline: 'center' });
  const press0 = centre('a');
  tabEl('a').dispatchEvent(new PointerEvent('pointerdown', pointer(press0.x, press0.y)));
  window.dispatchEvent(new PointerEvent('pointermove', pointer(press0.x + 2, press0.y)));
  window.dispatchEvent(new PointerEvent('pointerup', pointer(press0.x + 2, press0.y)));
  click(tabEl('a'));
  await waitFor('a click on a tab to activate it', () => activeTab(home) === target('a'));
  if (order() !== 'cba') throw new Error(`reorder: a click changed the order to ${order()}`);

  // To the far end of the tab bar.
  await dragTab('c', () => {
    pane(home).querySelector('.tab:last-child').scrollIntoView({ block: 'nearest', inline: 'end' });
    const strip = pane(home).querySelector('.tabs').getBoundingClientRect();
    const last = pane(home).querySelector('.tab:last-child').getBoundingClientRect();
    return { x: Math.min(last.right + 4, strip.right - 2) };
  });
  await waitFor('c to move to the end', () => Array.from(pane(home).querySelectorAll('.tab span')).pop().textContent === target('c'));
  if (order() !== 'bac') throw new Error(`reorder: expected bac, got ${order()}`);
  if (activeTab(home) !== target('a')) throw new Error(`reorder: the active tab changed to ${activeTab(home)}`);

  // Dragging to the other pane still moves the tab there.
  const middleOfOther = () => {
    const box = pane(other).querySelector('.document-body').getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  await dragTab('b', middleOfOther, false);
  await waitFor('the other pane to show as a drop target', () => pane(other).classList.contains('is-drop-target'));
  // Drawn from the same drag state as the outline, so it is settled by now.
  if (marked().length) throw new Error('reorder: a marker showed while dragging to the other pane');
  window.dispatchEvent(new PointerEvent('pointerup', pointer(middleOfOther().x, middleOfOther().y)));
  await waitFor('b to move to the other pane', () =>
    tabNames(other).includes(target('b')) && !tabNames(home).includes(target('b')));
  if (activeTab(other) !== target('b')) throw new Error('reorder: the moved tab was not activated');
}

function dragBy(handle, dx) {
  const box = handle.getBoundingClientRect();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const init = (clientX) => ({ bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX, clientY: y });
  handle.dispatchEvent(new PointerEvent('pointerdown', init(x)));
  window.dispatchEvent(new PointerEvent('pointermove', init(x + dx)));
  window.dispatchEvent(new PointerEvent('pointerup', init(x + dx)));
}

async function checkPanelControls() {
  const width = (selector) => document.querySelector(selector).getBoundingClientRect().width;
  const paneWidths = () => ['left', 'right'].map((id) => pane(id).getBoundingClientRect().width);
  const near = (a, b, tolerance = 2) => Math.abs(a - b) <= tolerance;

  // Resizing the three columns: sidebar, left pane, right pane.
  if (!document.querySelector('.workspace.is-split')) document.querySelector('[title="Split View"]').click();
  await waitFor('two panes', () => document.querySelector('.workspace.is-split') && pane('right'));
  await sleep(200);
  const sidebar = document.querySelector('.sidebar-resize-handle');
  const sidebarBefore = width('.sidebar');
  // The test must not be reading the installed app's saved layout.
  if (!near(sidebarBefore, 260, 2)) throw new Error(`panels: the sidebar starts at ${sidebarBefore}px, not the default`);
  dragBy(sidebar, 60);
  await sleep(150);
  if (width('.sidebar') < sidebarBefore + 50) throw new Error('panels: the sidebar did not resize');
  sidebar.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  await sleep(150);
  if (!near(width('.sidebar'), 260, 2)) throw new Error('panels: double-click did not reset the sidebar');

  const handle = document.querySelector('.split-resize-handle');
  if (!handle) throw new Error('panels: no handle between the document panes');
  let [left, right] = paneWidths();
  if (!near(left, right, 3)) throw new Error(`panels: panes start uneven: ${left} / ${right}`);
  dragBy(handle, 120);
  await sleep(150);
  let after = paneWidths();
  if (after[0] < left + 100 || after[1] > right - 100) throw new Error(`panels: dragging right did not resize: ${after}`);
  const stored = Number(window.localStorage.getItem('mdviewer.splitRatio'));
  if (!near(stored, after[0] / (after[0] + after[1]), 0.01)) throw new Error(`panels: ratio not saved: ${stored}`);
  await invoke('visual_test_capture', { name: 'panels-resized.png' });

  dragBy(handle, 5000);
  await sleep(150);
  after = paneWidths();
  if (after[1] < 275) throw new Error(`panels: the right pane shrank to ${after[1]}px`);
  const clipped = Array.from(pane('right').querySelectorAll('.document-actions button')).filter(
    (button) => button.getBoundingClientRect().right > pane('right').getBoundingClientRect().right + 1
  );
  if (clipped.length) throw new Error(`panels: ${clipped.length} toolbar buttons are clipped in a narrow pane`);
  await invoke('visual_test_capture', { name: 'panels-narrow.png' });
  dragBy(handle, -5000);
  await sleep(150);
  after = paneWidths();
  if (after[0] < 275) throw new Error(`panels: the left pane shrank to ${after[0]}px`);

  handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  await sleep(150);
  after = paneWidths();
  if (!near(after[0], after[1], 3)) throw new Error(`panels: double-click did not even the panes: ${after}`);
  // Panes of equal width have equal toolbars, whatever width each had before.
  const toolbarHeight = (id) => pane(id).querySelector('.document-toolbar').getBoundingClientRect().height;
  if (!near(toolbarHeight('left'), toolbarHeight('right'), 2)) {
    throw new Error(`panels: toolbars differ after resizing: ${toolbarHeight('left')} / ${toolbarHeight('right')}`);
  }
  handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await sleep(150);
  if (paneWidths()[0] <= after[0] + 5) throw new Error('panels: the arrow key did not resize');
  handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

  // The outline folds away, leaving the recent files.
  const toggle = document.querySelector('.outline-toggle');
  if (!toggle) throw new Error('panels: no outline toggle');
  if (toggle.getAttribute('aria-expanded') !== 'true' || !document.querySelector('.outline')) throw new Error('panels: outline starts closed');
  toggle.click();
  await waitFor('the outline to fold', () => !document.querySelector('.outline') && toggle.getAttribute('aria-expanded') === 'false');
  if (!document.querySelector('.recent-list')) throw new Error('panels: folding the outline hid the recent list');
  if (window.localStorage.getItem('mdviewer.outlineCollapsed') !== 'true') throw new Error('panels: outline state not saved');
  await invoke('visual_test_capture', { name: 'panels-outline-collapsed.png' });
  toggle.click();
  await waitFor('the outline to open', () => document.querySelector('.outline'));

  // A cross on each recent file removes it from the list, not from disk.
  const rows = () => Array.from(document.querySelectorAll('.recent-list .recent-item'));
  const count = rows().length;
  if (count < 3) throw new Error(`panels: expected several recent files, saw ${count}`);
  const row = rows()[1];
  const remove = row.querySelector('.recent-remove');
  const removedPath = row.querySelector('.recent-open').title;
  if (!remove || !removedPath) throw new Error('panels: a recent file has no cross or path');
  if (getComputedStyle(remove).opacity !== '0') throw new Error('panels: the cross shows without hovering');
  // Hover and focus can't be simulated (a background window has no focus), so read the rules.
  const rules = Array.from(document.styleSheets).flatMap((sheet) => Array.from(sheet.cssRules));
  const reveals = (selector) => rules.some((rule) => rule.selectorText?.includes(selector) && rule.style?.opacity === '1');
  if (!reveals('.recent-item:hover .recent-remove') || !reveals('.recent-item:focus-within .recent-remove')) {
    throw new Error('panels: the cross is not revealed on hover and focus');
  }
  remove.style.opacity = '1';
  await sleep(250);
  await invoke('visual_test_capture', { name: 'panels-recent-cross.png' });
  remove.style.opacity = '';
  remove.click();
  await waitFor('the entry to go', () => rows().length === count - 1);
  if (rows().some((item) => item.querySelector('.recent-open').title === removedPath)) throw new Error('panels: wrong entry removed');
  if ((await api.getSettings()).recentFiles.includes(removedPath)) throw new Error('panels: the removal was not saved');
  const other = rows().find((item) => item.querySelector('.recent-open span').textContent === 'smoke.md').querySelector('.recent-open');
  other.click();
  await waitFor('a remaining recent file to open', () => activeTab('left') === 'smoke.md' || activeTab('right') === 'smoke.md');
}

// Hovering (or tabbing to) a link shows where it goes in the status bar, and
// leaving it brings back what was there.
async function checkLinkPreview(outputDir) {
  await api.writeFile(
    `${outputDir}/link-preview.md`,
    [
      '# Link preview',
      '',
      '[web](https://example.com/a?b=1#c) [mail](mailto:me@example.com) [here](#link-preview)',
      '[file](link-target.md) [section](link-target.md#part) [`code`](<link target.md>)',
      '',
      '> [!NOTE]',
      '> A [callout link](https://example.org/callout).',
      '',
      '| Link |',
      '| --- |',
      '| [in a table](https://example.org/table) |',
      ''
    ].join('\n')
  );
  await api.writeFile(`${outputDir}/link-target.md`, '# Target\n\n## Part\n');
  emitForTest('files:open', [`${outputDir}/link-preview.md`]);
  await waitFor('link-preview.md to open', () => ['left', 'right'].some((id) => pane(id) && showing(id, 'link-preview.md')));
  const id = ['left', 'right'].find((paneId) => pane(paneId) && showing(paneId, 'link-preview.md'));
  const message = () => document.querySelector('.statusbar span').textContent;
  await sleep(300);
  const before = message();
  const preview = (text) => link(id, text);
  const over = (element) => element.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  const out = (element) => element.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));

  const expectations = [
    ['web', 'https://example.com/a?b=1#c'],
    ['mail', 'mailto:me@example.com'],
    ['here', '#link-preview'],
    ['file', /^\/.*\/link-target\.md$/],
    ['section', /^\/.*\/link-target\.md#part$/],
    ['code', /^\/.*\/link target\.md$/],
    ['callout link', 'https://example.org/callout'],
    ['in a table', 'https://example.org/table']
  ];
  for (const [text, expected] of expectations) {
    const anchor = preview(text);
    if (!anchor) throw new Error(`link preview: no "${text}" link`);
    // The pointer may be over an element inside the link, such as its code span.
    const target = anchor.firstElementChild ?? anchor;
    over(target);
    await waitFor(`the address of "${text}"`, () => (expected instanceof RegExp ? expected.test(message()) : message() === expected));
    out(target);
    await waitFor(`the status to return after "${text}"`, () => message() === before);
  }

  // Moving straight from one link to another, and tabbing to a link.
  over(preview('web'));
  out(preview('web'));
  over(preview('mail'));
  await waitFor('the second link to replace the first', () => message() === 'mailto:me@example.com');
  over(pane(id).querySelector('.markdown-preview h1'));
  await waitFor('leaving the link for plain text', () => message() === before);
  preview('web').dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  await waitFor('keyboard focus to show the address', () => message() === 'https://example.com/a?b=1#c');
  preview('web').dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  await waitFor('losing focus to restore the status', () => message() === before);

  // The address is not left behind when the link is clicked and the document changes.
  over(preview('section'));
  click(preview('section'));
  await waitFor('the status to clear once the document is replaced', () => showing(id, 'link-target.md') && !message().startsWith('/'));
}

// Colours are read back by painting them on a canvas, because computed styles
// may come back as oklch(). Returns rgba() reading and WCAG contrast ratio.
function colourTools() {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const rgba = (value) => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = '#000';
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    return Array.from(context.getImageData(0, 0, 1, 1).data);
  };
  const luminance = ([r, g, b]) => {
    const [lr, lg, lb] = [r, g, b].map((x) => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
  };
  const contrast = (first, second) => {
    const [high, low] = [luminance(first), luminance(second)].sort((a, b) => b - a);
    return (high + 0.05) / (low + 0.05);
  };
  return { rgba, contrast };
}

// Syntax-highlighted code must be readable in every theme and colour: each piece of
// text in a code block against the block's own background.
async function checkCodeContrast() {
  const { rgba, contrast } = colourTools();
  // The preview is re-rendered when the theme changes, so the blocks are looked up each time.
  const blocksNow = () => Array.from(document.querySelectorAll('.markdown-preview pre.hljs'));
  if (!blocksNow().some((block) => block.querySelector('code .hljs-keyword'))) throw new Error('code colours: no highlighted code block');

  // The light theme keeps GitHub's colours, some of which are a little under 4.5:1.
  const minimum = { light: 3, dark: 4.5 };
  const problems = [];
  let measured = 0;
  for (const theme of ['light', 'dark']) {
    for (const id of ['green', 'purple', 'graphite']) {
      await chooseAccent(id);
      await setTheme(theme);
      for (const block of blocksNow()) {
        const background = rgba(getComputedStyle(block).backgroundColor);
        if (background[3] !== 255) throw new Error(`code colours: the ${theme} ${id} block background is not opaque`);
        for (const element of block.querySelectorAll('code, code span[class^="hljs-"]')) {
          if (!element.textContent.trim()) continue;
          const colour = rgba(getComputedStyle(element).color);
          const ratio = contrast(colour, background);
          measured += 1;
          if (ratio < minimum[theme]) {
            problems.push(`${theme} ${id}: "${element.textContent.trim().slice(0, 20)}" (${element.className || 'code'}) is ${ratio.toFixed(2)}, rgb(${colour.slice(0, 3)}) on rgb(${background.slice(0, 3)})`);
          }
        }
      }
      document.querySelector('.markdown-preview #code-block').scrollIntoView({ block: 'start' });
      await sleep(300);
      await invoke('visual_test_capture', { name: `code-${theme}-${id}.png` });
    }
  }
  await setTheme('light');
  await chooseAccent('green');
  document.querySelector('.document-body').scrollTo(0, 0);
  if (measured < 40) throw new Error(`code colours: only ${measured} pieces of text were measured`);
  if (problems.length) throw new Error(`code colours: ${problems.length} unreadable: ${problems.slice(0, 6).join('; ')}`);
}

// A PDF carries its document's name and title, and no author. The names come
// from the same function the Export PDF command uses; the save panel and the
// Print panel themselves cannot be driven from here.
async function checkPdfMetadata(outputDir) {
  const windowTitle = document.title;
  const cases = [
    {
      name: 'pdf-frontmatter.md',
      content: '---\ntitle: Frontmatter wins\n---\n\n# The heading\n\nText.\n',
      title: 'Frontmatter wins'
    },
    {
      name: 'pdf-heading.md',
      content: '# **Bold** and `code` and [a link](https://example.com)\n\n## Second\n\nText.\n',
      title: 'Bold and code and a link'
    },
    {
      name: 'pdf-blank-title.md',
      content: '---\ntitle:\n---\n\n```sh\n# a comment, not a heading\n```\n\n# Real title \u00e9\u4e2d\n',
      title: 'Real title \u00e9\u4e2d'
    },
    { name: 'pdf no heading v1.2.md', content: 'Just text, no heading.\n\n## Only a second-level one\n', title: 'pdf no heading v1.2' }
  ];
  for (const { name, content, title } of cases) {
    await api.writeFile(`${outputDir}/${name}`, content);
    emitForTest('files:open', [`${outputDir}/${name}`]);
    await waitFor(`${name} to open`, () =>
      Array.from(document.querySelectorAll('.tab.is-active span')).some((tab) => tab.textContent === name));
    const options = pdfExportOptions({ name, content });
    const expectedFile = `${name.replace(/\.md$/, '')}.pdf`;
    if (options.defaultPath !== expectedFile) throw new Error(`pdf: the suggested name was ${options.defaultPath}, not ${expectedFile}`);
    const pdf = `meta-${name.replace(/\.md$/, '').replace(/ /g, '-')}.pdf`;
    await invoke('visual_test_pdf', { name: pdf, title: options.title });
    const info = await invoke('visual_test_pdf_info', { name: pdf });
    if (info.title !== title) throw new Error(`pdf: ${name} had the title ${JSON.stringify(info.title)}, not ${JSON.stringify(title)}`);
    if (info.author) throw new Error(`pdf: ${name} has an author: ${JSON.stringify(info.author)}`);
  }
  if (document.title !== windowTitle) throw new Error(`pdf: the window title became ${document.title}`);
}

// What the diagrams look like: the computed colours of every shape and piece of text in them.
// Diagrams drawn with the same Mermaid theme have the same set, whichever theme the app is in.
function diagramColours() {
  const looks = new Set();
  for (const svg of document.querySelectorAll('.markdown-preview .mermaid-block svg')) {
    for (const element of svg.querySelectorAll('rect, polygon, path, line, circle, text, .nodeLabel, .edgeLabel, .messageText')) {
      const style = getComputedStyle(element);
      // An SVG shape's `color` is only inherited from the page, so it says nothing about the diagram.
      looks.add(`${element.tagName}|${style.fill}|${style.stroke}|${element instanceof SVGElement ? '' : style.color}`);
    }
  }
  return Array.from(looks).sort().join('\n');
}

// A PDF or print from dark mode must show light-theme diagrams, and the screen must go back
// to dark ones afterwards, also when the save panel is cancelled or the export fails.
async function checkPrintDiagrams() {
  const diagramCount = () => document.querySelectorAll('.markdown-preview .mermaid-block svg').length;
  await setTheme('light');
  await waitFor('light diagrams', () => diagramCount() >= 2);
  const light = diagramColours();
  await setTheme('dark');
  await waitFor('dark diagrams', () => diagramCount() >= 2);
  const dark = diagramColours();
  if (dark === light) throw new Error('print diagrams: the dark and light diagrams look the same, so nothing can be checked');

  let during = null;
  await withLightDiagrams(async () => {
    during = diagramColours();
  });
  if (during !== light) {
    const unexpected = during.split('\n').filter((look) => !light.split('\n').includes(look));
    throw new Error(`print diagrams: while printing from dark mode the diagrams are not drawn in the light theme (${unexpected.length} differ, e.g. ${unexpected.slice(0, 3).join(' ; ')})`);
  }
  if (diagramColours() !== dark) throw new Error('print diagrams: the diagrams are not dark again after printing');

  // Cancel on the save panel: the command returns false. A failure: it throws.
  if ((await withLightDiagrams(async () => false)) !== false) throw new Error('print diagrams: the result of the print was lost');
  if (diagramColours() !== dark) throw new Error('print diagrams: the diagrams are not dark again after cancelling');
  await withLightDiagrams(async () => {
    throw new Error('export failed');
  }).catch(() => {});
  if (diagramColours() !== dark) throw new Error('print diagrams: the diagrams are not dark again after a failed export');

  // A normal theme switch afterwards still draws in the right theme.
  await setTheme('light');
  await waitFor('light diagrams after printing', () => diagramCount() >= 2);
  if (diagramColours() !== light) throw new Error('print diagrams: switching to light mode after printing drew the wrong theme');
  await setTheme('dark');
  await waitFor('dark diagrams after printing', () => diagramCount() >= 2);
  if (diagramColours() !== dark) throw new Error('print diagrams: switching to dark mode after printing drew the wrong theme');
  await setTheme('light');
}

// Raw HTML (safeHtml.js): only a safe subset reaches the page, it looks like the rest of
// the document, and its links and images behave like Markdown's. Mermaid's own SVGs are
// left out of the scans: they carry a <style> of their own.
const FORBIDDEN_ELEMENTS = 'script, iframe, frame, frameset, style, object, embed, applet, form, link, meta, base, textarea, select, button, video, audio';
const URL_ATTRIBUTES = ['href', 'src', 'srcset', 'action', 'formaction', 'data', 'srcdoc', 'xlink:href'];

function rawHtmlProblems(article) {
  const problems = [];
  for (const element of article.querySelectorAll('*')) {
    if (element.closest('.mermaid-block')) continue;
    const tag = element.tagName.toLowerCase();
    if (element.matches(FORBIDDEN_ELEMENTS)) problems.push(`<${tag}>`);
    for (const { name, value } of element.attributes) {
      if (/^on/i.test(name) || name === 'srcdoc' || name === 'formaction') problems.push(`<${tag} ${name}>`);
      const dangerous = /^[\s\u0000-\u001f]*(?:javascript|vbscript|data:(?!image\/(?:png|jpeg|gif|webp)))/i;
      if (URL_ATTRIBUTES.includes(name) && dangerous.test(value.replace(/[\t\n\r]/g, ''))) problems.push(`<${tag} ${name}="${value.slice(0, 30)}">`);
    }
  }
  return problems;
}

// Everything after a heading, up to the next heading of its level (or the end).
function sectionAfter(heading) {
  const nodes = [];
  for (let node = heading.nextElementSibling; node && node.tagName !== heading.tagName; node = node.nextElementSibling) nodes.push(node);
  return nodes;
}

const statusText = () => document.querySelector('.statusbar span').textContent;
const hover = (element) => element.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
const unhover = (element) => element.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
// A heading near the end of a document cannot be scrolled to the top: reaching the end counts.
const reached = (id, heading) =>
  atHeading(id, heading) || (body(id).scrollTop > 100 && body(id).scrollTop >= body(id).scrollHeight - body(id).clientHeight - 2);
const imageLoaded = (image) => image && image.complete && image.naturalWidth > 0;

async function checkRawHtml(outputDir) {
  // 1. The fixture's own section.
  const fixture = () => ['left', 'right'].find((id) => pane(id) && showing(id, 'visual-test.md'));
  if (!fixture()) {
    const tab = Array.from(document.querySelectorAll('.tab')).find((element) => element.textContent.trim() === 'visual-test.md');
    if (tab) tab.click();
    else emitForTest('files:open', [`${outputDir}/../../docs/examples/visual-test.md`]);
    await waitFor('the visual test document', fixture);
  }
  const id = fixture();
  const article = pane(id).querySelector('.markdown-preview');
  const section = sectionAfter(article.querySelector('#raw-html'));
  const sectionText = section.map((node) => node.textContent).join('\n');
  const sectionHtml = section.map((node) => node.outerHTML).join('\n');

  const problems = rawHtmlProblems(article);
  if (problems.length) throw new Error(`raw HTML: the page has ${problems.join(', ')}`);
  if (/hidden note|block comment|<!--/.test(sectionText + sectionHtml)) throw new Error('raw HTML: an HTML comment is visible');
  if (!section.some((node) => node.querySelector?.('kbd') && node.textContent.includes('Ctrl'))) throw new Error('raw HTML: no <kbd>');
  if (parseFloat(getComputedStyle(article.querySelector('kbd')).borderBottomWidth) < 2) throw new Error('raw HTML: <kbd> is not drawn as a key');

  const closed = article.querySelector('details.html-details:not([open])');
  if (!closed || !closed.querySelector('strong') || closed.querySelectorAll('li').length !== 2 || !closed.querySelector('pre')) {
    throw new Error('raw HTML: the closed <details> does not hold rendered Markdown');
  }
  const summaryHeight = closed.querySelector('summary').offsetHeight;
  if (closed.offsetHeight > summaryHeight + 6) throw new Error('raw HTML: the closed <details> is not folded');
  closed.querySelector('summary').click();
  await waitFor('the <details> to open', () => closed.open && closed.offsetHeight > summaryHeight + 30);
  closed.querySelector('summary').click();
  await waitFor('the <details> to close again', () => !closed.open && closed.offsetHeight <= summaryHeight + 6);
  if (!article.querySelector('details.html-details[open]')) throw new Error('raw HTML: <details open> is not open');

  const centred = article.querySelector('img[alt="Centred screenshot"]');
  await waitFor('the centred image to load', () => imageLoaded(centred));
  if (!centred.src.startsWith('mdasset://')) throw new Error(`raw HTML: the image did not go through mdasset: ${centred.src}`);
  const paragraph = centred.closest('p[align="center"]');
  if (!paragraph || !/center/.test(getComputedStyle(paragraph).textAlign)) throw new Error('raw HTML: the paragraph is not centred');
  const imageBox = centred.getBoundingClientRect();
  const paragraphBox = paragraph.getBoundingClientRect();
  if (Math.abs(imageBox.x + imageBox.width / 2 - (paragraphBox.x + paragraphBox.width / 2)) > 3) throw new Error('raw HTML: the image is not centred');
  const picture = article.querySelector('picture img');
  await waitFor('the picture to load', () => imageLoaded(picture));
  if (!article.querySelector('picture source')?.getAttribute('srcset').startsWith('mdasset://')) throw new Error('raw HTML: <source srcset> was not resolved');

  const rawTable = article.querySelector('#raw-html ~ .markdown-table-wrapper');
  if (!rawTable || rawTable.scrollWidth > rawTable.clientWidth + 1) throw new Error('raw HTML: the raw table is not wrapped like a Markdown table');
  if (!/right/.test(getComputedStyle(rawTable.querySelector('td[align="right"]')).textAlign)) throw new Error('raw HTML: a cell is not right-aligned');

  await scrollTo(id, 0);
  click(link(id, 'a link to this section'));
  await waitFor('the raw #link to reach its heading', () => reached(id, 'raw-html'));

  for (const theme of ['light', 'dark']) {
    await setTheme(theme);
    pane(id).querySelector('#raw-html').scrollIntoView({ block: 'start' });
    await sleep(500);
    await invoke('visual_test_capture', { name: `raw-html-${theme}.png` });
    body(id).scrollBy(0, 520);
    await sleep(300);
    await invoke('visual_test_capture', { name: `raw-html-${theme}-2.png` });
  }
  await setTheme('light');

  // 2. Links and images written in HTML behave like Markdown's.
  const filler = Array.from({ length: 60 }, (_, i) => `Filler line ${i}.`).join('\n\n');
  const linksDocument = (extra) =>
    [
      '# Raw links',
      '',
      '<a href="raw-links-target.md#part">raw file</a> [md file](raw-links-target.md#part)',
      '<a href="https://example.com/raw?x=1&amp;y=2">raw web</a> [md web](https://example.com/raw?x=1&y=2)',
      '<a href="#raw-links-end">raw jump</a> [md jump](#raw-links-end) <a href="mailto:me@example.com">raw mail</a> <a href="#raw-anchor">raw anchor</a>',
      '',
      '<p align="center"><img src="../../docs/screenshot.png" alt="Raw relative image" width="80"></p>',
      '',
      '![md image](../../docs/screenshot.png)',
      '',
      filler,
      '',
      '<a name="raw-anchor"></a>The anchor.',
      '',
      filler,
      '',
      '## Raw links end',
      extra,
      ''
    ].join('\n');
  await api.writeFile(`${outputDir}/raw-links.md`, linksDocument(''));
  await api.writeFile(`${outputDir}/raw-links-target.md`, `# Raw target\n\n${filler}\n\n## Part\n\n${filler}\n`);
  emitForTest('files:open', [`${outputDir}/raw-links.md`]);
  await waitFor('raw-links.md to open', () => ['left', 'right'].some((paneId) => pane(paneId) && showing(paneId, 'raw-links.md')));
  const links = ['left', 'right'].find((paneId) => pane(paneId) && showing(paneId, 'raw-links.md'));
  await sleep(300);
  const before = statusText();
  for (const [raw, markdown] of [['raw file', 'md file'], ['raw web', 'md web'], ['raw jump', 'md jump']]) {
    const [rawLink, markdownLink] = [link(links, raw), link(links, markdown)];
    if (!rawLink || !markdownLink) throw new Error(`raw HTML: no "${raw}" or "${markdown}" link`);
    hover(rawLink);
    await waitFor(`the address of "${raw}"`, () => statusText() !== before);
    const rawAddress = statusText();
    unhover(rawLink);
    await waitFor('the status to return', () => statusText() === before);
    hover(markdownLink);
    await waitFor(`the address of "${markdown}"`, () => statusText() !== before);
    if (statusText() !== rawAddress) throw new Error(`raw HTML: "${raw}" shows ${rawAddress}, "${markdown}" shows ${statusText()}`);
    unhover(markdownLink);
    await waitFor('the status to return', () => statusText() === before);
  }
  hover(link(links, 'raw mail'));
  await waitFor('the address of the mail link', () => statusText() === 'mailto:me@example.com');
  unhover(link(links, 'raw mail'));

  const rawImage = pane(links).querySelector('img[alt="Raw relative image"]');
  const markdownImage = pane(links).querySelector('img[alt="md image"]');
  await waitFor('the relative images to load', () => imageLoaded(rawImage) && imageLoaded(markdownImage));
  if (rawImage.src !== markdownImage.src || !rawImage.src.startsWith('mdasset://')) throw new Error(`raw HTML: ${rawImage.src} is not ${markdownImage.src}`);
  // The asset version changes with the file, so Refresh shows the current image.
  const version = new URL(rawImage.src).searchParams.get('v');
  await sleep(300);
  await invoke('visual_test_write_external', { name: 'raw-links.md', content: linksDocument('Changed.') });
  await waitFor('the document to reload', () => pane(links).querySelector('.markdown-preview')?.textContent.includes('Changed.'));
  const reloaded = pane(links).querySelector('img[alt="Raw relative image"]');
  await waitFor('the reloaded image', () => imageLoaded(reloaded));
  if (new URL(reloaded.src).searchParams.get('v') === version) throw new Error('raw HTML: the image was not re-requested after a reload');

  // <a name> anchors, and in-page links, jump within the pane.
  await scrollTo(links, 0);
  click(link(links, 'raw anchor'));
  await waitFor('the raw anchor to scroll into view', () => {
    const anchor = pane(links).querySelector('#user-content-raw-anchor');
    return anchor && body(links).scrollTop > 100 && anchor.getBoundingClientRect().top - body(links).getBoundingClientRect().top < 40;
  });
  await scrollTo(links, 0);
  click(link(links, 'raw jump'));
  await waitFor('the raw #link to reach its heading', () => reached(links, 'raw-links-end'));
  await scrollTo(links, 0);

  // A relative link to another document replaces the tab like a Markdown link does.
  const tabCount = tabNames(links).length;
  click(link(links, 'raw file'));
  await waitFor('the raw link to open raw-links-target.md at its section', () => showing(links, 'raw-links-target.md') && atHeading(links, 'part'));
  if (tabNames(links).length !== tabCount) throw new Error(`raw HTML: a link opened a new tab: ${tabNames(links)}`);
  press('[');
  await waitFor('back to raw-links.md', () => showing(links, 'raw-links.md'));

  // 3. A hostile document: none of it may run, and none of it may reach the page.
  const payloads = [
    `<img src=x onerror="window.__pwned='img'">`,
    `<img src="x" onerror='window.__pwned="img2"'>`,
    '<img src=x onerror=`window.__pwned="img3"`>',
    `<img/src/onerror="window.__pwned='img4'">`,
    `<svg onload="window.__pwned='svg'"><script>window.__pwned='svg-script'</script></svg>`,
    `<script>window.__pwned='script'</script>`,
    `<scr<script>ipt>window.__pwned='split'</scr</script>ipt>`,
    `<a href="javascript:window.__pwned='a'">js link</a>`,
    `<a href="  JaVa&#x09;Script:window.__pwned='a2'">obfuscated link</a>`,
    `<a href="&#106;avascript:window.__pwned='a3'">entity link</a>`,
    `<a href="data:text/html,<script>window.__pwned='data'</script>">data link</a>`,
    `<a href="x" onclick="window.__pwned='onclick'" onmouseover="window.__pwned='hover'">handlers</a>`,
    `<iframe srcdoc="<script>parent.__pwned='srcdoc'</script>"></iframe>`,
    `<iframe src="javascript:window.__pwned='iframe'"></iframe>`,
    `<object data="javascript:window.__pwned='object'"></object>`,
    `<embed src="javascript:window.__pwned='embed'">`,
    `<form action="javascript:window.__pwned='form'"><button formaction="javascript:window.__pwned='formaction'">go</button></form>`,
    `<style>@import url("https://example.invalid/x.css"); body { display: none }</style>`,
    '<link rel=stylesheet href="https://example.invalid/x.css">',
    `<meta http-equiv=refresh content="0;url=javascript:window.__pwned='meta'">`,
    '<base href="https://example.invalid/">',
    `<details open ontoggle="window.__pwned='toggle'"><summary>hostile details</summary>x</details>`,
    `<math><mtext><img src=x onerror="window.__pwned='math'"></mtext></math>`,
    `<input autofocus onfocus="window.__pwned='focus'">`,
    `<video><source onerror="window.__pwned='video'" src=x></video>`,
    `<div class="callout" id="app" style="position:fixed;inset:0;background:red" onclick="window.__pwned='div'">overlay</div>`,
    `<!-- <script>window.__pwned='comment'</script> -->`,
    `> [!NOTE] Title <img src=x onerror="window.__pwned='title'">\n> body <b onclick="window.__pwned='quote'">bold</b>`,
    `| <img src=x onerror="window.__pwned='cell'"> | b |\n| - | - |\n| <a href="javascript:window.__pwned='cell2'">c</a> | d |`,
    `## Heading <img src=x onerror="window.__pwned='heading'">`
  ];
  await api.writeFile(`${outputDir}/raw-hostile.md`, `# Hostile\n\n${payloads.join('\n\n')}\n\nEnd of the hostile document.\n`);
  delete window.__pwned;
  const headCount = document.head.children.length;
  const styleCount = document.querySelectorAll('style').length;
  emitForTest('files:open', [`${outputDir}/raw-hostile.md`]);
  await waitFor('raw-hostile.md to open', () => ['left', 'right'].some((paneId) => pane(paneId) && showing(paneId, 'raw-hostile.md')));
  const hostile = ['left', 'right'].find((paneId) => pane(paneId) && showing(paneId, 'raw-hostile.md'));
  await waitFor('the hostile document to render', () => pane(hostile).querySelector('.markdown-preview')?.textContent.includes('End of the hostile document.'));
  let hostileArticle = pane(hostile).querySelector('.markdown-preview');
  await sleep(1200);
  // The file watcher can re-render the article during the sleep, which leaves the first element detached.
  hostileArticle = pane(hostile).querySelector('.markdown-preview');
  await invoke('visual_test_capture', { name: 'raw-hostile.png' });
  if (window.__pwned !== undefined) throw new Error(`raw HTML: a payload ran (${window.__pwned})`);
  const found = rawHtmlProblems(hostileArticle);
  if (found.length) throw new Error(`raw HTML: the hostile document left ${found.join(', ')}`);
  if (!hostileArticle.textContent.includes('End of the hostile document.')) throw new Error('raw HTML: the hostile document was cut short');
  if (hostileArticle.querySelector('input, svg:not(.callout-icon):not(.callout-fold), math, [style]')) throw new Error('raw HTML: input, svg, math or a style attribute got through');
  if (hostileArticle.querySelectorAll('.callout').length !== 1) throw new Error('raw HTML: a document borrowed the callout class');
  if (document.querySelectorAll('#app').length > 1 || document.querySelector('[onclick], [onmouseover], [onerror], [onload]')) throw new Error('raw HTML: the app was clobbered');
  if (document.head.children.length !== headCount || document.querySelectorAll('style').length !== styleCount) throw new Error('raw HTML: the document added to the page head');
  if (hostileArticle.getBoundingClientRect().height < 200) throw new Error('raw HTML: the hostile document hid the page');
  for (const anchor of hostileArticle.querySelectorAll('a')) {
    if (/^(javascript|vbscript|data):/i.test(anchor.getAttribute('href') ?? '')) throw new Error(`raw HTML: a link to ${anchor.getAttribute('href')}`);
  }
  await sleep(300);
  if (window.__pwned !== undefined) throw new Error(`raw HTML: a payload ran late (${window.__pwned})`);
  const close = () => pane(hostile).querySelector('.tab.is-active svg').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  close();
  await waitFor('the hostile tab to close', () => !tabNames(hostile).includes('raw-hostile.md'));
}

// Swapping between the view and the editor keeps the reader's place.
async function checkEditKeepsPlace(outputDir) {
  const long = (n) => `Paragraph ${n}. ${'a wrapped line of words '.repeat(40)}`;
  const sections = Array.from({ length: 40 }, (_, i) => {
    const n = i + 1;
    return [
      `## Section ${n}`,
      '',
      n % 3 === 0 ? long(n) : `Short paragraph ${n}.`,
      '',
      n % 5 === 0 ? ['```js', ...Array.from({ length: 6 }, (_, k) => `const v${k} = ${k};`), '```', ''].join('\n') : `- item ${n}\n- item ${n + 1}\n`
    ].join('\n');
  });
  await api.writeFile(`${outputDir}/edit-place.md`, ['---', 'title: Place', 'tags: [one, two]', '---', '', '# Place', '', ...sections].join('\n'));
  emitForTest('files:open', [`${outputDir}/edit-place.md`]);
  await waitFor('edit-place.md to open', () => ['left', 'right'].some((id) => pane(id) && showing(id, 'edit-place.md')));
  const id = ['left', 'right'].find((paneId) => pane(paneId) && showing(paneId, 'edit-place.md'));
  const action = (label) => Array.from(pane(id).querySelectorAll('.document-actions button')).find((button) => button.textContent.trim() === label);
  const heading = (n) => pane(id).querySelector(`#section-${n}`);
  const fromTop = (n) => heading(n).getBoundingClientRect().top - body(id).getBoundingClientRect().top;
  const settle = async () => {
    body(id).dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
    await sleep(250);
  };

  // Where a source line is in the editor, measured on the editor itself: cut the text
  // off before the line and see how tall it is.
  const lineTop = (editor, line) => {
    const { value, scrollTop, selectionStart } = editor;
    const style = getComputedStyle(editor);
    editor.value = value.split('\n').slice(0, line).join('\n') + (line > 0 ? '\n' : '');
    const top = line === 0 ? parseFloat(style.paddingTop) : editor.scrollHeight - parseFloat(style.paddingBottom) - parseFloat(style.lineHeight);
    editor.value = value;
    editor.setSelectionRange(selectionStart, selectionStart);
    editor.scrollTop = scrollTop;
    return top;
  };
  const lineOf = (editor, text) => editor.value.split('\n').indexOf(text);

  // View -> editor: Section 25 is at the top of the view, so it is at the top of the editor.
  await sleep(300);
  body(id).scrollTop += fromTop(25);
  await settle();
  if (Math.abs(fromTop(25)) > 2) throw new Error(`edit place: could not put Section 25 at the top (${fromTop(25)})`);
  action('Edit').click();
  await waitFor('the editor', () => pane(id).querySelector('.editor'));
  await sleep(300);
  const editor = pane(id).querySelector('.editor');
  const line25 = lineOf(editor, '## Section 25');
  const wanted25 = lineTop(editor, line25);
  if (editor.scrollTop < 100 || Math.abs(editor.scrollTop - wanted25) > 3) {
    throw new Error(`edit place: the editor is at ${editor.scrollTop}, Section 25 is at ${wanted25} (line ${line25})`);
  }
  const caretLine = editor.value.slice(0, editor.selectionStart).split('\n').length - 1;
  if (caretLine !== line25) throw new Error(`edit place: the caret is on line ${caretLine}, not ${line25}`);

  // Editor -> view: Section 30 is at the top of the editor, so it is at the top of the view.
  const line30 = lineOf(editor, '## Section 30');
  editor.scrollTop = lineTop(editor, line30);
  await sleep(100);
  const editorTop30 = editor.scrollTop;
  const lineAtEditorTop = lineInView(body(id));
  action('View').click();
  await waitFor('the view', () => pane(id).querySelector('.markdown-preview'));
  await sleep(500);
  // A line a few pixels short of the heading's own is read as the blank line above it, so
  // the view may stop at the top of the heading's margin: well under one screen's worth.
  const margin = heading(30) ? parseFloat(getComputedStyle(heading(30)).marginTop) : 0;
  if (!heading(30) || fromTop(30) < -4 || fromTop(30) > margin + 6) {
    throw new Error(
      `edit place: Section 30 is ${heading(30) && fromTop(30)}px from the top of the view (scrollTop ${body(id).scrollTop}); ` +
        `the editor was at ${editorTop30} for line ${line30} and the app read it as line ${lineAtEditorTop}, ` +
        `the view says the heading is line ${heading(30)?.dataset.line}, and it now reads the top of the view as line ${lineInView(body(id))}`
    );
  }

  // Both ways at the very top, with frontmatter above the first block.
  body(id).scrollTop = 0;
  await settle();
  action('Edit').click();
  await waitFor('the editor again', () => pane(id).querySelector('.editor'));
  await sleep(300);
  if (pane(id).querySelector('.editor').scrollTop > 2) throw new Error(`edit place: the top of the view became ${pane(id).querySelector('.editor').scrollTop} in the editor`);
  action('View').click();
  await waitFor('the view again', () => pane(id).querySelector('.markdown-preview'));
  await sleep(300);
  if (body(id).scrollTop > 2) throw new Error(`edit place: the top of the editor became ${body(id).scrollTop} in the view`);

  // A long way down and back: the same section is still at the top.
  body(id).scrollTop += fromTop(38);
  await settle();
  action('Edit').click();
  await waitFor('the editor for the round trip', () => pane(id).querySelector('.editor'));
  await sleep(300);
  action('View').click();
  await waitFor('the view for the round trip', () => pane(id).querySelector('.markdown-preview'));
  await waitFor('Section 38 back at the top', () => heading(38) && Math.abs(fromTop(38)) < 60);
}

export async function runVisualTestIfRequested() {
  const outputDir = await invoke('visual_test_config');
  if (!outputDir) return;
  try {
    await waitForContent();
    await setTheme('light');
    await invoke('visual_test_capture', { name: 'light.png' });
    await setTheme('dark');
    await invoke('visual_test_capture', { name: 'dark.png' });
    // Exported from dark mode, the PDF is still printed on white paper.
    await withLightDiagrams(() => invoke('visual_test_pdf', { name: 'print-a4-dark.pdf' }));
    await setTheme('light');
    await invoke('visual_test_pdf', { name: 'print-a4.pdf' });
    await checkTablesWrap();
    await checkCallouts();
    await checkTasksFootnotesEmoji();
    await checkCodeContrast();
    await checkDiagramsSurviveRerender();
    await checkPrintDiagrams();
    await checkAccents();
    await runSmokeTest(outputDir);
    await checkNavigation(outputDir);
    await checkTabReorder(outputDir);
    await checkTabEdgeScroll(outputDir);
    await checkPanelControls();
    await checkLinkPreview(outputDir);
    await checkPdfMetadata(outputDir);
    await checkRawHtml(outputDir);
    await checkEditKeepsPlace(outputDir);
    await invoke('visual_test_finish', { ok: true, message: null });
  } catch (error) {
    await invoke('visual_test_finish', { ok: false, message: `Visual test failed: ${error?.message ?? error}` });
  }
}
