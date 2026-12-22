// Back/forward navigation for each pane. A layout effect watches which document
// every pane shows, so tabs, closing, moving and opening are all recorded
// without each of them having to say so.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { emptyHistory, lastScroll, rememberScroll, targetIndex, travel, visit } from './history.js';
import { ANCHOR_PREFIX, headingIds } from './links.js';

const PANE_IDS = ['left', 'right'];
// Matches the scroll-margin-top of headings.
const HEADING_MARGIN = 16;
// What a link's #fragment can point at: headings, and footnotes and their references.
const TARGETS = ':is(h1, h2, h3, h4, h5, h6, li.footnote-item, sup.footnote-ref)';
// How long a restored position is held while the page's height settles.
const SETTLE_MS = 1500;

const perPane = (value) => Object.fromEntries(PANE_IDS.map((id) => [id, value()]));
const fileName = (path) => path.slice(path.lastIndexOf('/') + 1);

function paneElements(paneId) {
  const body = document.querySelector(`[data-pane-id="${paneId}"] .document-body`);
  const article = body?.querySelector('.markdown-preview');
  return article ? { body, article } : null;
}

// Looked up inside one pane: both panes can hold elements with the same id
// (headings, footnotes). Anchors written in HTML (<a name="x">, id="x") carry the
// prefix that stops a document from taking the app's own ids (see safeHtml.js).
function findHeading(article, ids) {
  for (const id of ids) {
    const heading = article.querySelector(`${TARGETS}#${CSS.escape(id)}`);
    if (heading) return heading;
    const anchor = article.querySelector(`#${CSS.escape(id.startsWith(ANCHOR_PREFIX) ? id : ANCHOR_PREFIX + id)}`);
    if (anchor) return anchor;
  }
  return null;
}

function headingTop(body, heading) {
  if (!heading) return 0;
  // A footnote reference sits in a line of text, so leave that text around it.
  const margin = heading.matches('sup') ? Math.round(body.clientHeight / 4) : HEADING_MARGIN;
  const top = heading.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - margin;
  return Math.max(0, Math.round(top));
}

// Restores a position, and re-applies it as images and diagrams finish loading,
// until the reader does something.
function holdPosition(paneId, entry) {
  const elements = paneElements(paneId);
  if (!elements) return () => {};
  const { body, article } = elements;
  const { scrollTop, anchor } = entry;
  const apply = () => {
    body.scrollTop = scrollTop ?? headingTop(body, findHeading(article, headingIds(anchor)));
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

// `show(paneId, path, options)` displays a document in a pane and resolves to
// null, or to the reason it can't.
export function usePaneNavigation({ panes, docsById, show, setStatus }) {
  const histories = useRef(perPane(emptyHistory));
  const shown = useRef(perPane(() => null));
  const pending = useRef(perPane(() => null));
  const busy = useRef(perPane(() => false));
  const holds = useRef(perPane(() => () => {}));
  const [, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((revision) => revision + 1), []);

  const restore = useCallback((paneId, entry) => {
    holds.current[paneId]();
    holds.current[paneId] = holdPosition(paneId, entry);
  }, []);

  useEffect(() => () => PANE_IDS.forEach((id) => holds.current[id]()), []);

  useLayoutEffect(() => {
    for (const paneId of PANE_IDS) {
      const pane = panes.find((candidate) => candidate.id === paneId);
      if (!pane) {
        // A closed pane forgets where it has been.
        histories.current[paneId] = emptyHistory();
        shown.current[paneId] = null;
        continue;
      }
      const path = docsById.get(pane.activeId)?.path ?? null;
      if (path === shown.current[paneId]) continue;
      shown.current[paneId] = path;
      if (path) {
        const waiting = pending.current[paneId]?.path === path ? pending.current[paneId] : null;
        pending.current[paneId] = null;
        const history = histories.current[paneId];
        const entry = waiting?.entry ?? { path, scrollTop: lastScroll(history, path) };
        if (!waiting || waiting.record) histories.current[paneId] = visit(history, entry);
        restore(paneId, entry);
      }
      refresh();
    }
  });

  const remember = useCallback((paneId) => {
    const elements = paneElements(paneId);
    if (elements) rememberScroll(histories.current[paneId], shown.current[paneId], elements.body.scrollTop);
  }, []);

  // Moves within the document a pane is showing.
  const jumpTo = useCallback((paneId, ids) => {
    const elements = paneElements(paneId);
    const path = shown.current[paneId];
    if (!elements || !path) return;
    const { body, article } = elements;
    const heading = findHeading(article, ids);
    if (ids.length && !heading) {
      setStatus(`Heading not found: ${ids[0]}`);
      return;
    }
    const top = headingTop(body, heading);
    if (Math.abs(body.scrollTop - Math.min(top, body.scrollHeight - body.clientHeight)) < 2) return;
    holds.current[paneId]();
    remember(paneId);
    const entry = heading ? { path, scrollTop: null, anchor: heading.id } : { path, scrollTop: 0 };
    histories.current[paneId] = visit(histories.current[paneId], entry);
    body.scrollTo({ top, behavior: 'smooth' });
    refresh();
  }, [refresh, remember, setStatus]);

  const followLink = useCallback(async (paneId, { path, fragment }, { newTab = false } = {}) => {
    if (path === shown.current[paneId]) {
      jumpTo(paneId, headingIds(fragment));
      return;
    }
    if (busy.current[paneId]) return;
    busy.current[paneId] = true;
    try {
      remember(paneId);
      const entry = fragment ? { path, scrollTop: null, anchor: fragment } : { path, scrollTop: 0 };
      pending.current[paneId] = { path, entry, record: true };
      const reason = await show(paneId, path, { newTab });
      if (reason) {
        pending.current[paneId] = null;
        setStatus(`Can't open ${fileName(path)}: ${reason}`);
      }
    } finally {
      busy.current[paneId] = false;
    }
  }, [jumpTo, remember, setStatus, show]);

  const step = useCallback(async (paneId, direction) => {
    if (busy.current[paneId]) return;
    busy.current[paneId] = true;
    try {
      holds.current[paneId]();
      remember(paneId);
      const from = shown.current[paneId];
      const result = await travel(histories.current[paneId], direction, from, async (entry) => {
        if (entry.path === shown.current[paneId]) return null;
        pending.current[paneId] = { path: entry.path, entry: { ...entry }, record: false };
        const reason = await show(paneId, entry.path);
        if (reason) pending.current[paneId] = null;
        return reason;
      });
      histories.current[paneId] = result.history;
      if (result.entry?.path === from) restore(paneId, { ...result.entry });
      if (result.skipped.length) {
        setStatus(result.skipped.map(({ path, reason }) => `Skipped ${fileName(path)}: ${reason}`).join(' · '));
      }
      refresh();
    } finally {
      busy.current[paneId] = false;
    }
  }, [refresh, remember, restore, setStatus, show]);

  const onScroll = useCallback((paneId, doc, scrollTop) => {
    // The editor scrolls itself; keep the reading position while editing.
    if (!doc.isEditing) rememberScroll(histories.current[paneId], doc.path, scrollTop);
  }, []);

  // Keeps a pane's history with its tabs when they move to the other side.
  const movePane = useCallback((from, to) => {
    histories.current[to] = histories.current[from];
    shown.current[to] = shown.current[from];
    histories.current[from] = emptyHistory();
    shown.current[from] = null;
  }, []);

  const canStep = (paneId, direction) =>
    targetIndex(histories.current[paneId], direction, shown.current[paneId]) !== null;

  return { canStep, followLink, jumpTo, movePane, onScroll, step };
}
