// Find-in-page for WKWebView, replacing Electron's webContents.findInPage.
// Matches are painted with the CSS Custom Highlight API (Safari 17.2+), with a
// selection-based fallback for older systems. Rendered documents are searched;
// in edit mode the editor's text is searched instead.

const ALL = 'mdview-find';
const CURRENT = 'mdview-find-current';
const SKIP_SELECTOR = '.katex-mathml, script, style';

let state = { query: '', matchCase: false, index: -1 };

const supportsHighlights = () => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function';

function previewRoots() {
  const active = document.querySelector('.pane.is-active .markdown-preview');
  const others = Array.from(document.querySelectorAll('.markdown-preview')).filter((root) => root !== active);
  return active ? [active, ...others] : others;
}

function collectRanges(query, matchCase) {
  const needle = matchCase ? query : query.toLocaleLowerCase();
  const ranges = [];
  for (const root of previewRoots()) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.parentElement?.closest(SKIP_SELECTOR) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const haystack = matchCase ? node.data : node.data.toLocaleLowerCase();
      let from = haystack.indexOf(needle);
      while (from !== -1) {
        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, from + needle.length);
        ranges.push(range);
        from = haystack.indexOf(needle, from + needle.length);
      }
    }
  }
  return ranges;
}

function clearMarks() {
  if (supportsHighlights()) {
    CSS.highlights.delete(ALL);
    CSS.highlights.delete(CURRENT);
  }
}

function findInEditor(editor, query, matchCase, forward) {
  const text = matchCase ? editor.value : editor.value.toLocaleLowerCase();
  const needle = matchCase ? query : query.toLocaleLowerCase();
  let at = forward
    ? text.indexOf(needle, editor.selectionEnd)
    : text.lastIndexOf(needle, Math.max(0, editor.selectionStart - 1));
  if (at === -1) at = forward ? text.indexOf(needle) : text.lastIndexOf(needle);
  if (at === -1) return { matches: 0, active: 0 };
  editor.setSelectionRange(at, at + needle.length);
  // Scroll the match into view without moving focus out of the search box.
  const lineHeight = parseFloat(getComputedStyle(editor).lineHeight) || 20;
  const line = editor.value.slice(0, at).split('\n').length - 1;
  editor.scrollTop = Math.max(0, line * lineHeight - editor.clientHeight / 2);
  return { matches: 1, active: 1 };
}

export function startFind(text, options = {}) {
  const query = String(text ?? '');
  if (!query) {
    stopFind();
    return { matches: 0, active: 0 };
  }
  const forward = options.forward !== false;
  const matchCase = Boolean(options.matchCase);

  const editor = document.querySelector('.pane.is-active .editor');
  if (editor) {
    clearMarks();
    state = { query, matchCase, index: -1 };
    return findInEditor(editor, query, matchCase, forward);
  }

  const ranges = collectRanges(query, matchCase);
  if (!ranges.length) {
    clearMarks();
    state = { query, matchCase, index: -1 };
    return { matches: 0, active: 0 };
  }

  const sameSearch = state.query === query && state.matchCase === matchCase && state.index >= 0;
  let index;
  if (sameSearch && options.findNext) {
    index = (state.index + (forward ? 1 : -1) + ranges.length) % ranges.length;
  } else {
    index = forward ? 0 : ranges.length - 1;
  }
  state = { query, matchCase, index };

  const current = ranges[index];
  if (supportsHighlights()) {
    CSS.highlights.set(ALL, new Highlight(...ranges));
    CSS.highlights.set(CURRENT, new Highlight(current));
  } else {
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(current);
  }
  current.startContainer.parentElement?.scrollIntoView({ block: 'center', inline: 'nearest' });
  return { matches: ranges.length, active: index + 1 };
}

export function stopFind() {
  state = { query: '', matchCase: false, index: -1 };
  clearMarks();
  if (!supportsHighlights()) window.getSelection()?.removeAllRanges();
}
