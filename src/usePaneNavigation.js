// Back/forward navigation for each pane. A layout effect watches which document
// every pane shows, so tabs, closing, moving and opening are all recorded
// without each of them having to say so.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { emptyHistory, lastScroll, rememberScroll, targetIndex, travel, visit } from './history.js';
import { headingIds } from './links.js';

const PANE_IDS = ['left', 'right'];
// Matches the scroll-margin-top of headings.
const HEADING_MARGIN = 16;
// How long a restored position is held while the page's height settles.
const SETTLE_MS = 1500;
const GLIDE_MS = 300;

const perPane = (value) => Object.fromEntries(PANE_IDS.map((id) => [id, value()]));
const fileName = (path) => path.slice(path.lastIndexOf('/') + 1);

function paneElements(paneId) {
  const body = document.querySelector(`[data-pane-id="${paneId}"] .document-body`);
  const article = body?.querySelector('.markdown-preview');
  return article ? { body, article } : null;
}

// Looked up inside one pane: both panes can hold headings with the same id.
function findHeading(article, ids) {
  for (const id of ids) {
    const heading = article.querySelector(`:is(h1, h2, h3, h4, h5, h6)#${CSS.escape(id)}`);
    if (heading) return heading;
  }
  return null;
}

function headingTop(body, heading) {
  if (!heading) return 0;
  const top = heading.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - HEADING_MARGIN;
  return Math.max(0, Math.round(top));
}

// Scrolls to an entry, and again as images, diagrams and off-screen blocks take
// their real height, until the reader does something. A smooth scroll re-aims on
// every frame for the same reason: the target moves while it is under way.
// WebKit pauses animation frames for covered windows, so a timer, not the last
// frame, guarantees arrival.
function holdPosition(paneId, entry, { smooth = false } = {}) {
  const elements = paneElements(paneId);
  if (!elements) return () => {};
  const { body, article } = elements;
  const { scrollTop, anchor } = entry;
  const target = () => scrollTop ?? headingTop(body, findHeading(article, headingIds(anchor)));
  const apply = () => {
    body.scrollTop = target();
  };
  const events = ['wheel', 'pointerdown', 'keydown'];
  const observer = new ResizeObserver(apply);
  let frame = 0;
  let arrived = false;
  const arrive = () => {
    if (arrived) return;
    arrived = true;
    window.cancelAnimationFrame(frame);
    apply();
    observer.observe(article);
  };
  const deadline = smooth ? window.setTimeout(arrive, GLIDE_MS + 50) : 0;
  const stop = () => {
    observer.disconnect();
    window.cancelAnimationFrame(frame);
    window.clearTimeout(deadline);
    window.clearTimeout(timer);
    events.forEach((type) => window.removeEventListener(type, stop, true));
  };
  const timer = window.setTimeout(stop, SETTLE_MS);
  events.forEach((type) => window.addEventListener(type, stop, true));

  const from = body.scrollTop;
  const started = performance.now();
  const glide = (now) => {
    if (arrived) return;
    const progress = smooth ? Math.min(1, Math.max(0, (now - started) / GLIDE_MS)) : 1;
    if (progress < 1) {
      body.scrollTop = from + (target() - from) * (1 - (1 - progress) ** 3);
      frame = window.requestAnimationFrame(glide);
      return;
    }
    arrive();
  };
  glide(started);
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

  const restore = useCallback((paneId, entry, options) => {
    holds.current[paneId]();
    holds.current[paneId] = holdPosition(paneId, entry, options);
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
    restore(paneId, entry, { smooth: true });
    refresh();
  }, [refresh, remember, restore, setStatus]);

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
