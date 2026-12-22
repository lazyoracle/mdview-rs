// The browser side of scrollSync.js: reads where the reader is in the rendered view
// or in the editor, as a source line, and puts the other one at the same line.
// It needs a real layout, so the visual test covers it (see checkEditKeepsPlace).
import { lineAtOffset, offsetOfLine } from './scrollSync.js';

// How long the view holds its place while images and diagrams change its height.
const SETTLE_MS = 1500;

// What decides how the editor wraps its lines.
const WRAPPING = [
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'wordSpacing', 'lineHeight', 'tabSize',
  'textIndent', 'wordBreak', 'overflowWrap', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'
];

// One stop per source line, measured as the editor wraps it: a hidden copy of the
// editor's text with every line in a block of its own.
function editorStops(editor) {
  const style = getComputedStyle(editor);
  const mirror = document.createElement('div');
  for (const name of WRAPPING) mirror.style[name] = style[name];
  Object.assign(mirror.style, {
    position: 'fixed',
    top: '0',
    left: '-100000px',
    visibility: 'hidden',
    boxSizing: 'border-box',
    width: `${editor.clientWidth}px`,
    whiteSpace: 'pre-wrap'
  });
  // An empty line still takes a line's height.
  const rows = editor.value.split('\n').map((line) => Object.assign(document.createElement('div'), { textContent: line || '\u200b' }));
  mirror.append(...rows);
  document.body.append(mirror);
  const stops = rows.map((row, index) => ({ top: row.offsetTop, bottom: row.offsetTop + row.offsetHeight, line: index, end: index + 1 }));
  mirror.remove();
  return stops;
}

// One stop per innermost block of the view that knows its source lines.
function previewStops(body, article) {
  const origin = body.getBoundingClientRect().top - body.scrollTop;
  const stops = [];
  for (const element of article.querySelectorAll('[data-line]')) {
    if (element.querySelector('[data-line]')) continue;
    const box = element.getBoundingClientRect();
    stops.push({ top: box.top - origin, bottom: box.bottom - origin, line: Number(element.dataset.line), end: Number(element.dataset.lineEnd) });
  }
  return stops;
}

// The source line at the top edge of what is shown (a fraction inside a long line or
// block), or null when there is nothing to go by.
export function lineInView(body) {
  const editor = body.querySelector('.editor');
  if (editor) return lineAtOffset(editorStops(editor), editor.scrollTop);
  const article = body.querySelector('.markdown-preview');
  return article ? lineAtOffset(previewStops(body, article), body.scrollTop) : null;
}

const offsetFor = (stops, line) => (line <= 0 ? 0 : offsetOfLine(stops, line));

// Where in `text` a line starts.
function indexOfLine(text, line) {
  let index = 0;
  for (let n = 0; n < line; n += 1) {
    const next = text.indexOf('\n', index);
    if (next === -1) return text.length;
    index = next + 1;
  }
  return index;
}

// Shows `line` at the top of the editor, with the caret there too: a caret left at the
// start or end of the text would scroll the editor away as soon as it takes focus.
export function showLineInEditor(body, line) {
  const editor = body.querySelector('.editor');
  if (!editor) return () => {};
  const offset = offsetFor(editorStops(editor), line);
  const index = indexOfLine(editor.value, Math.floor(line));
  editor.setSelectionRange(index, index);
  if (offset !== null) editor.scrollTop = offset;
  return () => {};
}

// Shows `line` at the top of the view, and keeps it there while images and diagrams
// change the height, until the reader does something. Returns what stops that.
export function showLineInPreview(body, line) {
  const article = body.querySelector('.markdown-preview');
  if (!article) return () => {};
  const apply = () => {
    const offset = offsetFor(previewStops(body, article), line);
    if (offset !== null) body.scrollTop = offset;
  };
  const events = ['wheel', 'pointerdown', 'keydown'];
  const observer = new ResizeObserver(apply);
  const stop = () => {
    observer.disconnect();
    window.clearTimeout(timer);
    events.forEach((type) => window.removeEventListener(type, stop, true));
  };
  const timer = window.setTimeout(stop, SETTLE_MS);
  events.forEach((type) => window.addEventListener(type, stop, true));
  apply();
  observer.observe(article);
  return stop;
}
