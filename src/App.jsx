import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import MarkdownIt from 'markdown-it';
import { tex } from '@mdit/plugin-tex';
import katex from 'katex';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import cpp from 'highlight.js/lib/languages/cpp';
import css from 'highlight.js/lib/languages/css';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdownLanguage from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FilePlus2,
  FolderOpen,
  HelpCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Moon,
  Palette,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sun,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import 'katex/dist/katex.min.css';
import './styles.css';
import { api, assetUrl } from './api.js';
import { callouts } from './callouts.js';
import { pdfExportOptions, printOptions } from './documentTitle.js';
import { emoji } from './emoji.js';
import { footnotes } from './footnotes.js';
import { renderFrontmatter } from './frontmatter.js';
import { safeHtml, stripHtmlComments } from './safeHtml.js';
import { lineInView, showLineInEditor, showLineInPreview } from './scrollSyncDom.js';
import { linesBefore, sourceLines } from './sourceLines.js';
import { clampSplitRatio, ratioFromPointer, savedNumber } from './layout.js';
import { headingIds, linkLabel, parseFileUrl, resolveLocalReference, slugify } from './links.js';
import { taskLists } from './taskLists.js';
import { usePaneNavigation } from './usePaneNavigation.js';
import { TICK_MS, edgeScroll, insertionSlot, moveItem, scrollDistance, slotChangesOrder } from './tabOrder.js';
import { ACCENTS, accentSwatch, applyAccent } from './accents.js';
import { loadMermaid, mermaidConfig, rememberSources, withLightDiagrams } from './diagrams.js';
import { runVisualTestIfRequested } from './visualTest.js';

const APP_NAME = 'MDView';
const TAB_DRAG_THRESHOLD = 5;
const MARKDOWN_EXTENSIONS = ['.md', '.markdown', '.mdown', '.mkd', '.mkdn'];
const SIDEBAR_WIDTH_STORAGE_KEY = 'mdviewer.sidebarWidth';
const SIDEBAR_DEFAULT_WIDTH = 260;
const SIDEBAR_MIN_WIDTH = 190;
const SIDEBAR_MAX_WIDTH = 460;
const SIDEBAR_KEYBOARD_STEP = 16;
const SPLIT_RATIO_STORAGE_KEY = 'mdviewer.splitRatio';
const SPLIT_KEYBOARD_STEP = 0.02;
const OUTLINE_COLLAPSED_STORAGE_KEY = 'mdviewer.outlineCollapsed';
const WORKSPACE_MIN_WIDTH = 320;
let assetVersionCounter = 0;

[
  ['bash', bash],
  ['sh', bash],
  ['cpp', cpp],
  ['c++', cpp],
  ['css', css],
  ['go', go],
  ['java', java],
  ['javascript', javascript],
  ['js', javascript],
  ['json', json],
  ['markdown', markdownLanguage],
  ['md', markdownLanguage],
  ['python', python],
  ['py', python],
  ['rust', rust],
  ['rs', rust],
  ['typescript', typescript],
  ['ts', typescript],
  ['xml', xml],
  ['html', xml],
  ['yaml', yaml],
  ['yml', yaml]
].forEach(([name, language]) => hljs.registerLanguage(name, language));

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function getSidebarMaxWidth() {
  if (typeof window === 'undefined') return SIDEBAR_MAX_WIDTH;
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, window.innerWidth - WORKSPACE_MIN_WIDTH));
}

function getStoredSidebarWidth() {
  if (typeof window === 'undefined') return SIDEBAR_DEFAULT_WIDTH;
  const value = savedNumber(window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY), SIDEBAR_DEFAULT_WIDTH);
  return clamp(value, SIDEBAR_MIN_WIDTH, getSidebarMaxWidth());
}

function createAssetVersion() {
  assetVersionCounter += 1;
  return `${Date.now()}-${assetVersionCounter}`;
}

function isMarkdownFile(filePath) {
  const lower = filePath.toLowerCase();
  return MARKDOWN_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

function basename(filePath) {
  const clean = filePath.replace(/\/$/, '');
  return clean.slice(clean.lastIndexOf('/') + 1);
}

function dirname(filePath) {
  const index = filePath.lastIndexOf('/');
  return index <= 0 ? '/' : filePath.slice(0, index);
}

function localPathFromFileUrl(value) {
  const fileUrl = new URL(value);
  return decodeURIComponent(fileUrl.pathname);
}

// Local images go through the uncached mdasset:// protocol; the asset version
// changes on every refresh so the webview always re-requests them. Used for
// Markdown images and for <img> and <picture> written in HTML.
function imageSource(src, env) {
  const resolvedSrc = resolveLocalReference(src, env.baseDirectory);
  if (resolvedSrc && /^file:\/\//i.test(resolvedSrc)) {
    return assetUrl(localPathFromFileUrl(resolvedSrc), env.assetVersion);
  }
  return resolvedSrc;
}

function createMarkdownRenderer() {
  const md = new MarkdownIt({
    // Raw HTML is on, but only a safe subset gets through (safeHtml.js, last in the chain).
    html: true,
    linkify: true,
    typographer: true,
    highlight(code, language) {
      if (language && hljs.getLanguage(language)) {
        try {
          return `<pre class="hljs"><code>${hljs.highlight(code, { language }).value}</code></pre>`;
        } catch {
          return '';
        }
      }
      try {
        return `<pre class="hljs"><code>${hljs.highlightAuto(code).value}</code></pre>`;
      } catch {
        return '';
      }
    }
  }).use(callouts).use(taskLists).use(footnotes).use(emoji).use(tex, {
    delimiters: 'all',
    mathFence: true,
    render(content, displayMode) {
      return katex.renderToString(content, {
        displayMode,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
        output: 'htmlAndMathml'
      });
    }
  });

  const defaultFence = md.renderer.rules.fence || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const language = token.info.trim().split(/\s+/)[0]?.toLowerCase();
    if (language === 'mermaid') {
      return `<div class="mermaid-block"><pre class="mermaid">${md.utils.escapeHtml(token.content.trim())}</pre></div>`;
    }
    return defaultFence(tokens, idx, options, env, self);
  };

  const defaultTableOpen = md.renderer.rules.table_open || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.table_open = (tokens, idx, options, env, self) => {
    return `<div class="markdown-table-wrapper">${defaultTableOpen(tokens, idx, options, env, self)}`;
  };

  const defaultTableClose = md.renderer.rules.table_close || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.table_close = (tokens, idx, options, env, self) => {
    return `${defaultTableClose(tokens, idx, options, env, self)}</div>`;
  };

  const defaultHeadingOpen = md.renderer.rules.heading_open || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.heading_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const inline = tokens[idx + 1];
    const text = stripHtmlComments(inline?.content ?? '');
    const baseSlug = slugify(text);
    const count = env.headingCounts.get(baseSlug) ?? 0;
    env.headingCounts.set(baseSlug, count + 1);
    const id = count ? `${baseSlug}-${count + 1}` : baseSlug;
    token.attrSet('id', id);
    env.headings.push({ id, text, level: Number(token.tag.replace('h', '')) || 1 });
    return defaultHeadingOpen(tokens, idx, options, env, self);
  };

  const defaultImage = md.renderer.rules.image || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    token.attrSet('src', imageSource(token.attrGet('src'), env));
    return defaultImage(tokens, idx, options, env, self);
  };

  const defaultLinkOpen = md.renderer.rules.link_open || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const href = token.attrGet('href');
    token.attrSet('href', resolveLocalReference(href, env.baseDirectory));
    token.attrSet('rel', 'noreferrer');
    return defaultLinkOpen(tokens, idx, options, env, self);
  };

  // After the rules above, so it wraps the final code renderer; before the filter, which comes last.
  md.use(sourceLines);

  // Last, so it sees what every other rule and plugin produced.
  return md.use(safeHtml, {
    resolveLink: (href, env) => resolveLocalReference(href, env.baseDirectory),
    resolveImage: imageSource
  });
}

const markdown = createMarkdownRenderer();

function renderMarkdown(content, filePath, assetVersion) {
  const env = {
    baseDirectory: dirname(filePath),
    headings: [],
    headingCounts: new Map(),
    assetVersion
  };
  const frontmatter = renderFrontmatter(content || '');
  env.lineOffset = linesBefore(content || '', frontmatter.body);
  const html = frontmatter.html + markdown.render(frontmatter.body, env);
  return { html, headings: env.headings };
}

function describeError(error) {
  const message = String(error?.message ?? error);
  return /os error 2\b/.test(message) ? 'file not found' : message;
}

async function loadDocument(filePath) {
  const loaded = await api.readFile(filePath);
  const assetVersion = createAssetVersion();
  const rendered = renderMarkdown(loaded.content, loaded.path, assetVersion);
  return {
    id: `${loaded.path}:${Date.now()}:${Math.random().toString(36).slice(2)}`,
    path: loaded.path,
    name: loaded.name,
    directory: loaded.directory,
    content: loaded.content,
    savedContent: loaded.content,
    mtimeMs: loaded.mtimeMs,
    assetVersion,
    html: rendered.html,
    headings: rendered.headings,
    isEditing: false,
    dirty: false,
    externalChanged: false,
    deleted: false,
    error: null
  };
}

function createInitialPanes() {
  return [
    { id: 'left', title: 'Left', tabs: [], activeId: null },
    { id: 'right', title: 'Right', tabs: [], activeId: null }
  ];
}

function ToolbarButton({ title, onClick, disabled, active, children }) {
  return (
    <button
      className={`icon-button ${active ? 'is-active' : ''}`}
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

function App() {
  const [documents, setDocuments] = useState([]);
  const [panes, setPanes] = useState(createInitialPanes);
  const [activePaneId, setActivePaneId] = useState('left');
  const [showSplit, setShowSplit] = useState(false);
  const [showSidebar, setShowSidebar] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(getStoredSidebarWidth);
  const [splitRatio, setSplitRatio] = useState(() =>
    clamp(savedNumber(window.localStorage.getItem(SPLIT_RATIO_STORAGE_KEY), 0.5), 0.1, 0.9)
  );
  const workspaceRef = useRef(null);
  const [outlineCollapsed, setOutlineCollapsed] = useState(
    () => window.localStorage.getItem(OUTLINE_COLLAPSED_STORAGE_KEY) === 'true'
  );
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const [theme, setTheme] = useState('light');
  const [accent, setAccent] = useState('green');
  const [accentMenuOpen, setAccentMenuOpen] = useState(false);
  const [recentFiles, setRecentFiles] = useState([]);
  const [status, setStatus] = useState('Ready');
  // Where the link under the pointer (or keyboard focus) goes; shown in place of the status.
  const [hoveredLink, setHoveredLink] = useState('');
  const [searchText, setSearchText] = useState('');
  const searchInputRef = useRef(null);
  const [tabMenu, setTabMenu] = useState(null);
  const [helpMenuOpen, setHelpMenuOpen] = useState(false);
  const [tabDrag, setTabDrag] = useState(null);

  const docsById = useMemo(() => new Map(documents.map((doc) => [doc.id, doc])), [documents]);
  const docsByPath = useMemo(() => new Map(documents.map((doc) => [doc.path, doc])), [documents]);
  const activePane = panes.find((pane) => pane.id === activePaneId) ?? panes[0];
  const activeDoc = activePane?.activeId ? docsById.get(activePane.activeId) : null;
  const visiblePanes = showSplit ? panes : [panes[0]];
  const watchedPathKey = documents.map((doc) => doc.path).join('\0');

  const updateDocument = useCallback((id, updater) => {
    setDocuments((current) => current.map((doc) => (doc.id === id ? updater(doc) : doc)));
  }, []);

  const setActiveTab = useCallback((paneId, docId) => {
    setActivePaneId(paneId);
    setPanes((current) => current.map((pane) => (pane.id === paneId ? { ...pane, activeId: docId } : pane)));
  }, []);

  const ensurePaneHasTab = useCallback((paneId, docId) => {
    setPanes((current) =>
      current.map((pane) => {
        if (pane.id !== paneId) return pane;
        return {
          ...pane,
          tabs: pane.tabs.includes(docId) ? pane.tabs : [...pane.tabs, docId],
          activeId: docId
        };
      })
    );
    setActivePaneId(paneId);
  }, []);

  const refreshRecentFiles = useCallback(async () => {
    const settings = await api.getSettings();
    setRecentFiles(settings.recentFiles ?? []);
  }, []);

  const openPaths = useCallback(async (filePaths, targetPaneId = activePaneId) => {
    const uniquePaths = [...new Set((filePaths ?? []).filter(Boolean))];
    for (const filePath of uniquePaths) {
      const existing = docsByPath.get(filePath);
      if (existing) {
        const containingPane = panes.find((pane) => pane.tabs.includes(existing.id));
        ensurePaneHasTab(containingPane?.id ?? targetPaneId, existing.id);
        continue;
      }

      try {
        const doc = await loadDocument(filePath);
        setDocuments((current) => [...current, doc]);
        ensurePaneHasTab(targetPaneId, doc.id);
        setStatus(`Opened ${doc.name}`);
      } catch (error) {
        setStatus(`Open failed: ${describeError(error)}`);
      }
    }
    refreshRecentFiles();
  }, [activePaneId, docsByPath, ensurePaneHasTab, panes, refreshRecentFiles]);

  // Shows a document in a pane for link and history navigation. Unlike
  // openPaths it stays in that pane, and reuses the current tab unless that
  // tab holds unsaved work.
  const latest = useRef({ panes, documents });
  latest.current = { panes, documents };

  const showInPane = useCallback(async (paneId, filePath, { newTab = false } = {}) => {
    const replacedId = newTab ? null : latest.current.panes.find((pane) => pane.id === paneId)?.activeId;
    let doc = latest.current.documents.find((candidate) => candidate.path === filePath);
    if (doc?.deleted && !doc.dirty) return 'file not found';
    if (!doc) {
      try {
        doc = await loadDocument(filePath);
      } catch (error) {
        return describeError(error);
      }
      setDocuments((current) => [...current, doc]);
      refreshRecentFiles();
    }
    const replaced = latest.current.documents.find((candidate) => candidate.id === replacedId);
    const replaceable = replaced && !replaced.dirty && !replaced.isEditing;
    setPanes((current) => {
      const next = current.map((pane) => {
        if (pane.id !== paneId) return pane;
        if (pane.tabs.includes(doc.id)) return { ...pane, activeId: doc.id };
        const tabs = replaceable && pane.tabs.includes(replaced.id)
          ? pane.tabs.map((id) => (id === replaced.id ? doc.id : id))
          : [...pane.tabs, doc.id];
        return { ...pane, tabs, activeId: doc.id };
      });
      if (replaceable && !next.some((pane) => pane.tabs.includes(replaced.id))) {
        setDocuments((currentDocs) => currentDocs.filter((candidate) => candidate.id !== replaced.id));
      }
      return next;
    });
    setActivePaneId(paneId);
    return null;
  }, [refreshRecentFiles]);

  const nav = usePaneNavigation({ panes: visiblePanes, docsById, show: showInPane, setStatus });

  const openDialog = useCallback(async () => {
    const filePaths = await api.openFilesDialog();
    if (filePaths.length) openPaths(filePaths, activePaneId);
  }, [activePaneId, openPaths]);

  const reloadDocument = useCallback(async (docId, force = false) => {
    const doc = docsById.get(docId);
    if (!doc) return;
    if (doc.dirty && !force) {
      updateDocument(docId, (current) => ({ ...current, externalChanged: true }));
      return;
    }
    try {
      const loaded = await api.readFile(doc.path);
      const assetVersion = createAssetVersion();
      const rendered = renderMarkdown(loaded.content, loaded.path, assetVersion);
      updateDocument(docId, (current) => ({
        ...current,
        content: loaded.content,
        savedContent: loaded.content,
        mtimeMs: loaded.mtimeMs,
        assetVersion,
        html: rendered.html,
        headings: rendered.headings,
        dirty: false,
        externalChanged: false,
        deleted: false,
        error: null
      }));
      setStatus(`Refreshed ${loaded.name}`);
      refreshRecentFiles();
    } catch (error) {
      updateDocument(docId, (current) => ({ ...current, error: error.message }));
      setStatus(`Refresh failed: ${error.message}`);
    }
  }, [docsById, refreshRecentFiles, updateDocument]);

  const saveDocument = useCallback(async (docId = activeDoc?.id) => {
    const doc = docsById.get(docId);
    if (!doc) return;
    try {
      const saved = await api.writeFile(doc.path, doc.content);
      const assetVersion = createAssetVersion();
      const rendered = renderMarkdown(saved.content, saved.path, assetVersion);
      updateDocument(doc.id, (current) => ({
        ...current,
        content: saved.content,
        savedContent: saved.content,
        mtimeMs: saved.mtimeMs,
        assetVersion,
        html: rendered.html,
        headings: rendered.headings,
        dirty: false,
        externalChanged: false,
        deleted: false,
        error: null
      }));
      setStatus(`Saved ${saved.name}`);
      refreshRecentFiles();
    } catch (error) {
      setStatus(`Save failed: ${error.message}`);
    }
  }, [activeDoc?.id, docsById, refreshRecentFiles, updateDocument]);

  const closeTab = useCallback((paneId = activePaneId, docId = activeDoc?.id) => {
    if (!docId) return;
    const docStillReferenced = (nextPanes) => nextPanes.some((pane) => pane.tabs.includes(docId));
    setPanes((current) => {
      const next = current.map((pane) => {
        if (pane.id !== paneId) return pane;
        const nextTabs = pane.tabs.filter((id) => id !== docId);
        const nextActive = pane.activeId === docId ? nextTabs[nextTabs.length - 1] ?? null : pane.activeId;
        return { ...pane, tabs: nextTabs, activeId: nextActive };
      });
      if (!docStillReferenced(next)) {
        setDocuments((currentDocs) => currentDocs.filter((doc) => doc.id !== docId));
      }
      return next;
    });
  }, [activeDoc?.id, activePaneId]);

  const closeEmptyPane = useCallback((paneId) => {
    if (paneId === 'left') nav.movePane('right', 'left');
    setPanes((currentPanes) => {
      const [left, right] = currentPanes;
      if (paneId === 'left' && left.tabs.length === 0) {
        return [
          { ...left, tabs: right.tabs, activeId: right.activeId ?? right.tabs[0] ?? null },
          { ...right, tabs: [], activeId: null }
        ];
      }
      if (paneId === 'right' && right.tabs.length === 0) {
        return [
          left,
          { ...right, tabs: [], activeId: null }
        ];
      }
      return currentPanes;
    });
    setShowSplit(false);
    setActivePaneId('left');
  }, [nav.movePane]);

  const splitTabToPane = useCallback((docId, targetPaneId) => {
    if (!docId) return;
    setShowSplit(true);
    setPanes((current) =>
      current.map((pane) => {
        if (pane.id !== targetPaneId) return pane;
        return {
          ...pane,
          tabs: pane.tabs.includes(docId) ? pane.tabs : [...pane.tabs, docId],
          activeId: docId
        };
      })
    );
    setActivePaneId(targetPaneId);
  }, []);

  const moveTabToPane = useCallback((docId, fromPaneId, targetPaneId) => {
    if (!docId || !fromPaneId || !targetPaneId) return;
    if (fromPaneId === targetPaneId) {
      setActiveTab(targetPaneId, docId);
      return;
    }

    setShowSplit(true);
    setPanes((current) =>
      current.map((pane) => {
        if (pane.id === fromPaneId) {
          const nextTabs = pane.tabs.filter((id) => id !== docId);
          return {
            ...pane,
            tabs: nextTabs,
            activeId: pane.activeId === docId ? nextTabs[nextTabs.length - 1] ?? null : pane.activeId
          };
        }
        if (pane.id === targetPaneId) {
          return {
            ...pane,
            tabs: pane.tabs.includes(docId) ? pane.tabs : [...pane.tabs, docId],
            activeId: docId
          };
        }
        return pane;
      })
    );
    setActivePaneId(targetPaneId);
  }, [setActiveTab]);

  // Moves a tab within its pane to just before `beforeId` (null: to the end).
  // The pane's active tab stays as it is.
  const reorderTab = useCallback((paneId, docId, beforeId) => {
    setPanes((current) =>
      current.map((pane) => {
        const from = pane.tabs.indexOf(docId);
        if (pane.id !== paneId || from < 0) return pane;
        const slot = beforeId === null ? pane.tabs.length : pane.tabs.indexOf(beforeId);
        return slot < 0 ? pane : { ...pane, tabs: moveItem(pane.tabs, from, slot) };
      })
    );
  }, []);

  // Tabs are dragged with pointer events rather than HTML5 drag and drop: on
  // macOS the native file-drop handler (which supplies real paths for files
  // dropped from Finder) intercepts every AppKit drag session in the webview.
  const beginTabDrag = useCallback((event, paneId, docId, name) => {
    if (event.button !== 0) return;
    const startX = event.clientX;
    const startY = event.clientY;
    let dragging = false;
    const paneAt = (x, y) => document.elementFromPoint(x, y)?.closest('[data-pane-id]')?.dataset.paneId ?? null;
    const stripOf = () => document.querySelector(`[data-pane-id="${paneId}"] .tabs`);
    // Over the dragged tab's own tab bar the drag reorders: where the tab
    // would land, as the tab it goes before (null: at the end). Past either end
    // of the strip (over the arrows or the new-tab button) it lands at that end.
    const reorderAt = (x, y) => {
      const strip = stripOf();
      const box = strip?.closest('.tabbar')?.getBoundingClientRect();
      if (!box || x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
      const tabs = Array.from(strip.querySelectorAll('.tab'));
      const ids = tabs.map((tab) => tab.dataset.docId);
      const from = ids.indexOf(docId);
      const slot = insertionSlot(tabs.map((tab) => tab.getBoundingClientRect()), x);
      return { changes: slotChangesOrder(from, slot), beforeId: ids[slot] ?? null };
    };

    let pointer = { x: startX, y: startY };
    let scrollTimer = 0;
    const update = () => {
      const reorder = reorderAt(pointer.x, pointer.y);
      setTabDrag({
        docId,
        paneId,
        name,
        x: pointer.x,
        y: pointer.y,
        targetPaneId: reorder ? null : paneAt(pointer.x, pointer.y),
        insert: reorder?.changes ? { paneId, beforeId: reorder.beforeId } : null
      });
    };
    // Near an end of the tab bar the strip scrolls, and the landing spot is
    // worked out again since the tabs move under a still pointer.
    let lastTick = 0;
    const scrollStep = () => {
      const now = performance.now();
      const elapsed = now - lastTick;
      lastTick = now;
      const strip = stripOf();
      const bar = strip?.closest('.tabbar')?.getBoundingClientRect();
      if (!strip || !bar || pointer.y < bar.top || pointer.y > bar.bottom) return;
      const step = edgeScroll(pointer.x, strip.getBoundingClientRect());
      const before = strip.scrollLeft;
      strip.scrollLeft += scrollDistance(step, elapsed);
      if (step && strip.scrollLeft !== before) update();
    };

    const handleMove = (moveEvent) => {
      if (!dragging && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < TAB_DRAG_THRESHOLD) return;
      if (!dragging) {
        lastTick = performance.now();
        scrollTimer = window.setInterval(scrollStep, TICK_MS);
      }
      dragging = true;
      document.body.classList.add('is-dragging-tab');
      pointer = { x: moveEvent.clientX, y: moveEvent.clientY };
      update();
    };
    const finish = (upEvent) => {
      window.clearInterval(scrollTimer);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      document.body.classList.remove('is-dragging-tab');
      if (!dragging) return;
      setTabDrag(null);
      // Swallow the click that follows the drop.
      const swallow = (clickEvent) => clickEvent.stopPropagation();
      window.addEventListener('click', swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      if (upEvent.type !== 'pointerup') return;
      const reorder = reorderAt(upEvent.clientX, upEvent.clientY);
      if (reorder) {
        if (reorder.changes) reorderTab(paneId, docId, reorder.beforeId);
        return;
      }
      const targetPaneId = paneAt(upEvent.clientX, upEvent.clientY);
      if (targetPaneId) moveTabToPane(docId, paneId, targetPaneId);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }, [moveTabToPane, reorderTab]);

  const toggleSplit = useCallback(() => {
    setShowSplit((current) => {
      const next = !current;
      if (next) {
        const left = panes[0];
        const right = panes[1];
        if (!right.activeId && left.tabs.length > 1) {
          const docToMove = left.activeId ?? left.tabs[left.tabs.length - 1];
          setPanes((currentPanes) =>
            currentPanes.map((pane) => {
              if (pane.id === 'left') {
                const nextTabs = pane.tabs.filter((id) => id !== docToMove);
                return { ...pane, tabs: nextTabs, activeId: nextTabs[nextTabs.length - 1] ?? null };
              }
              return { ...pane, tabs: pane.tabs.includes(docToMove) ? pane.tabs : [...pane.tabs, docToMove], activeId: docToMove };
            })
          );
          setActivePaneId('right');
        }
      } else {
        setPanes((currentPanes) => {
          const [left, right] = currentPanes;
          const mergedTabs = [...left.tabs, ...right.tabs.filter((id) => !left.tabs.includes(id))];
          return [
            { ...left, tabs: mergedTabs, activeId: left.activeId ?? right.activeId ?? mergedTabs[0] ?? null },
            { ...right, tabs: [], activeId: null }
          ];
        });
        setActivePaneId('left');
      }
      return next;
    });
  }, [panes]);

  const moveActiveToOtherPane = useCallback(() => {
    if (!activeDoc) return;
    const fromId = activePaneId;
    const toId = fromId === 'left' ? 'right' : 'left';
    moveTabToPane(activeDoc.id, fromId, toId);
  }, [activeDoc, activePaneId, moveTabToPane]);

  const updateZoom = useCallback((nextZoom) => {
    const clampedZoom = clamp(nextZoom, 0.55, 2.4);
    setZoom(clampedZoom);
    api.setZoom(clampedZoom);
  }, []);

  const checkForUpdates = useCallback(async () => {
    setHelpMenuOpen(false);
    try {
      await api.checkForUpdates();
    } catch (error) {
      setStatus(`Update check failed: ${error.message}`);
    }
  }, []);

  const toggleTheme = useCallback(() => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    api.setTheme(nextTheme);
  }, [theme]);

  const chooseAccent = useCallback((nextAccent) => {
    setAccent(nextAccent);
    setAccentMenuOpen(false);
    api.setAccent(nextAccent);
  }, []);

  const updateSplitRatio = useCallback((nextRatio) => {
    setSplitRatio(clampSplitRatio(nextRatio, workspaceRef.current?.getBoundingClientRect().width ?? 0));
  }, []);

  const handleSplitResizeStart = useCallback((event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const rect = workspaceRef.current.getBoundingClientRect();
    const handlePointerMove = (moveEvent) => updateSplitRatio(ratioFromPointer(moveEvent.clientX, rect));
    const handlePointerUp = () => {
      document.body.classList.remove('is-resizing-split');
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
    document.body.classList.add('is-resizing-split');
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
  }, [updateSplitRatio]);

  const handleSplitResizeKeyDown = useCallback((event) => {
    const moves = { ArrowLeft: splitRatio - SPLIT_KEYBOARD_STEP, ArrowRight: splitRatio + SPLIT_KEYBOARD_STEP, Home: 0, End: 1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    updateSplitRatio(moves[event.key]);
  }, [splitRatio, updateSplitRatio]);

  const removeRecentFile = useCallback(async (filePath) => {
    try {
      const settings = await api.removeRecentFile(filePath);
      setRecentFiles(settings.recentFiles ?? []);
    } catch (error) {
      setStatus(`Could not remove from Recent: ${describeError(error)}`);
    }
  }, []);

  const updateSidebarWidth = useCallback((nextWidth) => {
    setSidebarWidth(clamp(nextWidth, SIDEBAR_MIN_WIDTH, getSidebarMaxWidth()));
  }, []);

  const handleSidebarResizeStart = useCallback((event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;

    const handlePointerMove = (moveEvent) => {
      updateSidebarWidth(startWidth + moveEvent.clientX - startX);
    };
    const handlePointerUp = () => {
      document.body.classList.remove('is-resizing-sidebar');
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };

    document.body.classList.add('is-resizing-sidebar');
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
  }, [sidebarWidth, updateSidebarWidth]);

  const handleSidebarResizeKeyDown = useCallback((event) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      updateSidebarWidth(sidebarWidth - SIDEBAR_KEYBOARD_STEP);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      updateSidebarWidth(sidebarWidth + SIDEBAR_KEYBOARD_STEP);
    } else if (event.key === 'Home') {
      event.preventDefault();
      updateSidebarWidth(SIDEBAR_MIN_WIDTH);
    } else if (event.key === 'End') {
      event.preventDefault();
      updateSidebarWidth(getSidebarMaxWidth());
    }
  }, [sidebarWidth, updateSidebarWidth]);

  const handleWheel = useCallback((event) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const delta = event.deltaY > 0 ? -0.08 : 0.08;
    updateZoom(zoom + delta);
  }, [updateZoom, zoom]);

  const handleDocumentChange = useCallback((docId, content) => {
    updateDocument(docId, (doc) => {
      return {
        ...doc,
        content,
        dirty: content !== doc.savedContent
      };
    });
  }, [updateDocument]);

  const toggleDocumentEdit = useCallback((docId) => {
    updateDocument(docId, (doc) => {
      if (doc.isEditing) {
        const assetVersion = createAssetVersion();
        const rendered = renderMarkdown(doc.content, doc.path, assetVersion);
        return { ...doc, assetVersion, html: rendered.html, headings: rendered.headings, isEditing: false };
      }
      return { ...doc, isEditing: true };
    });
  }, [updateDocument]);

  const handlePreviewClick = useCallback((event, paneId) => {
    // Task list checkboxes are read-only; a click that gets past `disabled` must not toggle one.
    if (event.target.closest('input.task-checkbox')) {
      event.preventDefault();
      return;
    }
    const anchor = event.target.closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href');
    if (!href) return;
    event.preventDefault();

    if (href.startsWith('#')) {
      nav.jumpTo(paneId, headingIds(href.slice(1)));
      return;
    }

    if (href.startsWith('file://')) {
      const target = parseFileUrl(href);
      if (isMarkdownFile(target.path)) {
        nav.followLink(paneId, target, { newTab: event.metaKey });
      } else {
        api.openPathOrUrl(href);
      }
      return;
    }

    api.openPathOrUrl(href);
  }, [nav.followLink, nav.jumpTo]);

  const runFind = useCallback((direction = 1, findNext = false) => {
    if (!searchText.trim()) {
      api.stopFind();
      return;
    }
    api.startFind(searchText, { forward: direction > 0, findNext });
  }, [searchText]);

  useEffect(() => {
    api.getSettings().then((settings) => {
      setZoom(settings.zoom ?? 1);
      setTheme(settings.theme === 'dark' ? 'dark' : 'light');
      setAccent(settings.accent ?? 'green');
      setRecentFiles(settings.recentFiles ?? []);
    });
    api.loadUserCss().then((css) => {
      if (!css) return;
      const style = document.createElement('style');
      style.id = 'mdviewer-user-css';
      style.textContent = css;
      document.head.appendChild(style);
    });
    api.rendererReady().then(runVisualTestIfRequested);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    applyAccent(document.documentElement.style, accent);
  }, [accent]);

  useEffect(() => {
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth));
  }, [sidebarWidth]);

  useEffect(() => {
    window.localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, String(splitRatio));
  }, [splitRatio]);

  useEffect(() => {
    window.localStorage.setItem(OUTLINE_COLLAPSED_STORAGE_KEY, String(outlineCollapsed));
  }, [outlineCollapsed]);

  useEffect(() => {
    const handleResize = () => {
      setSidebarWidth((current) => clamp(current, SIDEBAR_MIN_WIDTH, getSidebarMaxWidth()));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const unsubscribers = [
      api.onOpenFiles((filePaths) => openPaths(filePaths, activePaneId)),
      api.onFileChanged(({ path: changedPath, type }) => {
        const doc = docsByPath.get(changedPath);
        if (!doc) return;
        if (type === 'unlink') {
          updateDocument(doc.id, (current) => ({ ...current, deleted: true, externalChanged: true }));
          setStatus(`File deleted: ${doc.name}`);
          return;
        }
        if (doc.dirty || doc.isEditing) {
          updateDocument(doc.id, (current) => ({ ...current, externalChanged: true }));
          setStatus(`External change detected: ${doc.name}`);
        } else {
          reloadDocument(doc.id, true);
        }
      }),
      api.onMenuOpenDialog(openDialog),
      api.onMenuSave(() => saveDocument()),
      api.onMenuCloseTab(() => closeTab()),
      api.onMenuFind(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }),
      api.onMenuPrint(() => withLightDiagrams(() => api.print(printOptions(activeDoc)))),
      api.onMenuExportPdf(() => {
        if (activeDoc) withLightDiagrams(() => api.printPdf(pdfExportOptions(activeDoc)));
      }),
      api.onMenuZoom((direction) => {
        if (direction === 'in') updateZoom(zoom + 0.1);
        else if (direction === 'out') updateZoom(zoom - 0.1);
        else updateZoom(1);
      })
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [activeDoc, activePaneId, closeTab, docsByPath, openDialog, openPaths, reloadDocument, saveDocument, updateDocument, updateZoom, zoom]);

  useEffect(() => {
    // Trackpad pinch-to-zoom (WebKit gesture events) adjusts document zoom.
    let startZoom = zoomRef.current;
    const handleGestureStart = (event) => {
      event.preventDefault();
      startZoom = zoomRef.current;
    };
    const handleGestureChange = (event) => {
      event.preventDefault();
      updateZoom(Math.round(startZoom * event.scale * 100) / 100);
    };
    window.addEventListener('gesturestart', handleGestureStart);
    window.addEventListener('gesturechange', handleGestureChange);
    return () => {
      window.removeEventListener('gesturestart', handleGestureStart);
      window.removeEventListener('gesturechange', handleGestureChange);
    };
  }, [updateZoom]);

  useEffect(() => {
    api.watchFiles(watchedPathKey ? watchedPathKey.split('\0') : []);
  }, [watchedPathKey]);

  useEffect(() => {
    if (!tabMenu) return undefined;
    const closeMenu = () => setTabMenu(null);
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') closeMenu();
    };
    window.addEventListener('click', closeMenu);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('click', closeMenu);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [tabMenu]);

  useEffect(() => {
    if (!helpMenuOpen && !accentMenuOpen) return undefined;
    const closeMenu = () => {
      setHelpMenuOpen(false);
      setAccentMenuOpen(false);
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') closeMenu();
    };
    window.addEventListener('click', closeMenu);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('click', closeMenu);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [helpMenuOpen, accentMenuOpen]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.metaKey && !event.ctrlKey && !event.altKey && (event.key === '[' || event.key === ']')) {
        event.preventDefault();
        nav.step(activePaneId, event.key === '[' ? -1 : 1);
        return;
      }
      if (!event.ctrlKey) return;
      const key = event.key.toLowerCase();
      if (key === 'o') {
        event.preventDefault();
        openDialog();
      } else if (key === 's') {
        event.preventDefault();
        saveDocument();
      } else if (key === 'f') {
        event.preventDefault();
        searchInputRef.current?.focus();
      } else if (key === 'w') {
        event.preventDefault();
        closeTab();
      } else if (key === '=' || key === '+') {
        event.preventDefault();
        updateZoom(zoom + 0.1);
      } else if (key === '-') {
        event.preventDefault();
        updateZoom(zoom - 0.1);
      } else if (key === '0') {
        event.preventDefault();
        updateZoom(1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activePaneId, closeTab, nav.step, openDialog, saveDocument, updateZoom, zoom]);

  useEffect(() => {
    // Mouse back and forward buttons act on the pane under the pointer.
    const handleButton = (event) => {
      if (event.button !== 3 && event.button !== 4) return;
      event.preventDefault();
      if (event.type !== 'mouseup') return;
      const paneId = event.target.closest?.('[data-pane-id]')?.dataset.paneId ?? activePaneId;
      nav.step(paneId, event.button === 3 ? -1 : 1);
    };
    window.addEventListener('mousedown', handleButton);
    window.addEventListener('mouseup', handleButton);
    return () => {
      window.removeEventListener('mousedown', handleButton);
      window.removeEventListener('mouseup', handleButton);
    };
  }, [activePaneId, nav.step]);

  // Files dropped from Finder are handled natively and arrive as `files:open`.

  const activeHeadings = activeDoc?.headings ?? [];

  return (
    <div className="app-shell" onWheel={handleWheel}>
      <header className="topbar">
        <div className="brand">
          <BookOpen size={20} />
          <span>{APP_NAME}</span>
        </div>
        <div className="toolbar">
          <ToolbarButton title="Open Markdown" onClick={openDialog}>
            <FolderOpen size={18} />
          </ToolbarButton>
          <ToolbarButton title="Refresh" disabled={!activeDoc} onClick={() => activeDoc && reloadDocument(activeDoc.id, true)}>
            <RefreshCw size={18} />
          </ToolbarButton>
          <ToolbarButton title="Split View" active={showSplit} onClick={toggleSplit}>
            <Columns2 size={18} />
          </ToolbarButton>
          <ToolbarButton title="Move Tab to Other Pane" disabled={!activeDoc} onClick={moveActiveToOtherPane}>
            <ChevronRight size={18} />
          </ToolbarButton>
          <ToolbarButton title={theme === 'dark' ? 'Light Mode' : 'Dark Mode'} onClick={toggleTheme}>
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </ToolbarButton>
          <div className="help-menu-wrap" onClick={(event) => event.stopPropagation()}>
            <ToolbarButton
              title="Theme Colour"
              active={accentMenuOpen}
              onClick={() => {
                setHelpMenuOpen(false);
                setAccentMenuOpen((current) => !current);
              }}
            >
              <Palette size={18} />
            </ToolbarButton>
            {accentMenuOpen && (
              <div className="help-menu accent-menu" role="menu">
                {ACCENTS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={preset.id === accent}
                    data-accent={preset.id}
                    onClick={() => chooseAccent(preset.id)}
                  >
                    <span className="accent-swatch" style={{ background: accentSwatch(preset) }} />
                    {preset.label}
                    {preset.id === accent && <Check size={15} />}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="help-menu-wrap" onClick={(event) => event.stopPropagation()}>
            <ToolbarButton
              title="Help"
              active={helpMenuOpen}
              onClick={() => {
                setAccentMenuOpen(false);
                setHelpMenuOpen((current) => !current);
              }}
            >
              <HelpCircle size={18} />
            </ToolbarButton>
            {helpMenuOpen && (
              <div className="help-menu">
                <button type="button" onClick={checkForUpdates}>
                  Check for Updates...
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="search-box">
          <Search size={16} />
          <input
            ref={searchInputRef}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') runFind(event.shiftKey ? -1 : 1, true);
              if (event.key === 'Escape') {
                setSearchText('');
                api.stopFind();
              }
            }}
            placeholder="Search"
          />
          <button type="button" title="Previous" onClick={() => runFind(-1, true)}>
            <ChevronLeft size={16} />
          </button>
          <button type="button" title="Next" onClick={() => runFind(1, true)}>
            <ChevronRight size={16} />
          </button>
        </div>
        <div className="zoom-controls">
          <ToolbarButton title="Zoom Out" onClick={() => updateZoom(zoom - 0.1)}>
            <ZoomOut size={18} />
          </ToolbarButton>
          <span>{Math.round(zoom * 100)}%</span>
          <ToolbarButton title="Zoom In" onClick={() => updateZoom(zoom + 0.1)}>
            <ZoomIn size={18} />
          </ToolbarButton>
        </div>
      </header>

      <main className="main-layout" style={{ '--sidebar-width': `${sidebarWidth}px` }}>
        <aside className={`sidebar ${showSidebar ? '' : 'is-collapsed'}`}>
          <button
            className="sidebar-toggle"
            type="button"
            title={showSidebar ? 'Hide Sidebar' : 'Show Sidebar'}
            onClick={() => setShowSidebar((current) => !current)}
          >
            {showSidebar ? <PanelLeftClose size={17} /> : <PanelLeftOpen size={17} />}
          </button>
          {showSidebar && (
            <>
              <section className="sidebar-section">
                <button
                  className="section-title section-toggle outline-toggle"
                  type="button"
                  aria-expanded={!outlineCollapsed}
                  aria-controls="outline-panel"
                  title={outlineCollapsed ? 'Show Outline' : 'Hide Outline'}
                  onClick={() => setOutlineCollapsed((current) => !current)}
                >
                  {outlineCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  <span>Outline</span>
                </button>
                {!outlineCollapsed && <nav className="outline" id="outline-panel">
                  {activeHeadings.length ? activeHeadings.map((heading) => (
                    <button
                      key={heading.id}
                      className="outline-link"
                      style={{ paddingLeft: `${8 + (heading.level - 1) * 12}px` }}
                      type="button"
                      onClick={() => nav.jumpTo(activePane.id, [heading.id])}
                    >
                      {heading.text}
                    </button>
                  )) : <div className="muted-line">No headings</div>}
                </nav>}
              </section>
              <section className="sidebar-section">
                <div className="section-title">Recent</div>
                <div className="recent-list">
                  {recentFiles.length ? recentFiles.map((filePath) => (
                    <div key={filePath} className="recent-item">
                      <button className="recent-open" type="button" title={filePath} onClick={() => openPaths([filePath], activePaneId)}>
                        <span>{basename(filePath)}</span>
                        <small>{dirname(filePath)}</small>
                      </button>
                      <button
                        className="recent-remove"
                        type="button"
                        title="Remove from Recent"
                        aria-label={`Remove ${basename(filePath)} from Recent`}
                        onClick={() => removeRecentFile(filePath)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  )) : <div className="muted-line">No recent files</div>}
                </div>
              </section>
            </>
          )}
          {showSidebar && (
            <button
              className="sidebar-resize-handle"
              type="button"
              title="Resize Sidebar"
              aria-label="Resize Sidebar"
              aria-orientation="vertical"
              aria-valuemax={getSidebarMaxWidth()}
              aria-valuemin={SIDEBAR_MIN_WIDTH}
              aria-valuenow={sidebarWidth}
              onDoubleClick={() => updateSidebarWidth(SIDEBAR_DEFAULT_WIDTH)}
              onKeyDown={handleSidebarResizeKeyDown}
              onPointerDown={handleSidebarResizeStart}
              role="separator"
            />
          )}
        </aside>

        <section
          ref={workspaceRef}
          className={`workspace ${showSplit ? 'is-split' : ''}`}
          style={showSplit ? {
            gridTemplateColumns: `minmax(min(280px, 50%), ${splitRatio * 100}fr) minmax(min(280px, 50%), ${(1 - splitRatio) * 100}fr)`
          } : undefined}
        >
          {visiblePanes.map((pane) => {
            const paneDoc = pane.activeId ? docsById.get(pane.activeId) : null;
            return (
              <Pane
                key={pane.id}
                pane={pane}
                doc={paneDoc}
                docsById={docsById}
                zoom={zoom}
                theme={theme}
                isActive={activePaneId === pane.id}
                canCloseEmptyPane={showSplit && pane.tabs.length === 0}
                onActivatePane={() => setActivePaneId(pane.id)}
                onActivateTab={(docId) => setActiveTab(pane.id, docId)}
                onCloseTab={(docId) => closeTab(pane.id, docId)}
                onCloseEmptyPane={() => closeEmptyPane(pane.id)}
                onTabPointerDown={(event, docId, name) => beginTabDrag(event, pane.id, docId, name)}
                isDropTarget={Boolean(tabDrag && tabDrag.targetPaneId === pane.id)}
                draggingDocId={tabDrag?.docId ?? null}
                tabInsert={tabDrag?.insert?.paneId === pane.id ? tabDrag.insert : null}
                onOpenTabMenu={(menu) => setTabMenu(menu)}
                onOpenDialog={openDialog}
                onChangeDocument={handleDocumentChange}
                onReload={(force) => paneDoc && reloadDocument(paneDoc.id, force)}
                onSave={() => paneDoc && saveDocument(paneDoc.id)}
                onRevert={() => paneDoc && updateDocument(paneDoc.id, (doc) => {
                  const assetVersion = createAssetVersion();
                  const rendered = renderMarkdown(doc.savedContent, doc.path, assetVersion);
                  return { ...doc, content: doc.savedContent, assetVersion, html: rendered.html, headings: rendered.headings, dirty: false };
                })}
                onToggleEdit={() => paneDoc && toggleDocumentEdit(paneDoc.id)}
                onReveal={() => paneDoc && api.revealFile(paneDoc.path)}
                onCopyPath={() => paneDoc && api.writeClipboard(paneDoc.path)}
                onPrint={() => withLightDiagrams(() => api.print(printOptions(paneDoc)))}
                onPdf={() => paneDoc && withLightDiagrams(() => api.printPdf(pdfExportOptions(paneDoc)))}
                onPreviewClick={(event) => handlePreviewClick(event, pane.id)}
                onLinkHover={setHoveredLink}
                canGoBack={nav.canStep(pane.id, -1)}
                canGoForward={nav.canStep(pane.id, 1)}
                onBack={() => nav.step(pane.id, -1)}
                onForward={() => nav.step(pane.id, 1)}
                onScroll={(scrolled, scrollTop) => nav.onScroll(pane.id, scrolled, scrollTop)}
              />
            );
          })}
          {showSplit && (
            <button
              className="split-resize-handle"
              type="button"
              title="Resize Panes"
              aria-label="Resize Panes"
              aria-orientation="vertical"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(splitRatio * 100)}
              onDoubleClick={() => updateSplitRatio(0.5)}
              onKeyDown={handleSplitResizeKeyDown}
              onPointerDown={handleSplitResizeStart}
              role="separator"
            />
          )}
        </section>
      </main>

      {tabMenu && (
        <div
          className="tab-context-menu"
          style={{ left: tabMenu.x, top: tabMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              splitTabToPane(tabMenu.docId, 'left');
              setTabMenu(null);
            }}
          >
            Split Left
          </button>
          <button
            type="button"
            onClick={() => {
              splitTabToPane(tabMenu.docId, 'right');
              setTabMenu(null);
            }}
          >
            Split Right
          </button>
          <button
            type="button"
            onClick={() => {
              moveTabToPane(tabMenu.docId, tabMenu.paneId, tabMenu.paneId === 'left' ? 'right' : 'left');
              setTabMenu(null);
            }}
          >
            Move to Other Pane
          </button>
          <button
            type="button"
            onClick={() => {
              closeTab(tabMenu.paneId, tabMenu.docId);
              setTabMenu(null);
            }}
          >
            Close
          </button>
        </div>
      )}

      {tabDrag && (
        <div className="tab-drag-ghost" style={{ left: tabDrag.x + 12, top: tabDrag.y + 10 }}>
          {tabDrag.name}
        </div>
      )}

      <footer className="statusbar">
        <span>{hoveredLink || status}</span>
        {activeDoc && <span>{activeDoc.path}</span>}
      </footer>
    </div>
  );
}

function Pane({
  pane,
  doc,
  docsById,
  zoom,
  theme,
  isActive,
  canCloseEmptyPane,
  onActivatePane,
  onActivateTab,
  onCloseTab,
  onCloseEmptyPane,
  onTabPointerDown,
  isDropTarget,
  draggingDocId,
  tabInsert,
  onOpenTabMenu,
  onOpenDialog,
  onChangeDocument,
  onReload,
  onSave,
  onRevert,
  onToggleEdit,
  onReveal,
  onCopyPath,
  onPrint,
  onPdf,
  onPreviewClick,
  onLinkHover,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  onScroll
}) {
  const paneRef = useRef(null);
  // React rewrites innerHTML whenever this object changes, which would throw
  // away rendered diagrams on every re-render.
  const previewHtml = useMemo(() => ({ __html: doc?.html }), [doc?.html]);
  const showLink = (event) => onLinkHover(linkLabel(event.target.closest?.('a')?.getAttribute('href')));
  const hideLink = () => onLinkHover('');

  // Swapping between the view and the editor keeps the place: the line at the top is
  // read before the swap and shown again once the other one has rendered.
  const placeToKeep = useRef(null);
  const toggleEdit = () => {
    placeToKeep.current = lineInView(paneRef.current.querySelector('.document-body'));
    onToggleEdit();
  };
  useLayoutEffect(() => {
    const line = placeToKeep.current;
    placeToKeep.current = null;
    const body = paneRef.current?.querySelector('.document-body');
    if (line === null || !body || !doc) return undefined;
    return doc.isEditing ? showLineInEditor(body, line) : showLineInPreview(body, line);
  }, [doc?.id, doc?.isEditing]);

  // The link that was shown is gone once the document is replaced or re-rendered.
  useEffect(() => {
    onLinkHover('');
  }, [doc?.id, doc?.html, doc?.isEditing]);

  useEffect(() => {
    if (!doc || doc.isEditing) return undefined;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      const nodes = paneRef.current?.querySelectorAll('.markdown-preview .mermaid:not([data-processed])');
      if (!nodes?.length) return;

      rememberSources(nodes);
      loadMermaid().then((mermaid) => {
        if (cancelled) return;
        mermaid.initialize(mermaidConfig(theme));
        mermaid.run({ nodes, suppressErrors: true }).catch((error) => {
          console.error('Mermaid render failed', error);
        });
      });
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [doc, doc?.html, doc?.isEditing, theme]);

  return (
    <div
      ref={paneRef}
      data-pane-id={pane.id}
      className={`pane ${isActive ? 'is-active' : ''} ${isDropTarget ? 'is-drop-target' : ''}`}
      onMouseDown={onActivatePane}
    >
      <div className="tabbar">
        <div className="history-buttons">
          <ToolbarButton title="Back (⌘[)" disabled={!canGoBack} onClick={onBack}>
            <ArrowLeft size={16} />
          </ToolbarButton>
          <ToolbarButton title="Forward (⌘])" disabled={!canGoForward} onClick={onForward}>
            <ArrowRight size={16} />
          </ToolbarButton>
        </div>
        <div className="tabs">
          {pane.tabs.map((docId, index) => {
            const tabDoc = docsById.get(docId);
            if (!tabDoc) return null;
            const insertMark = !tabInsert ? '' : tabInsert.beforeId === docId ? 'insert-before' : tabInsert.beforeId === null && index === pane.tabs.length - 1 ? 'insert-after' : '';
            return (
              <button
                key={docId}
                data-doc-id={docId}
                className={`tab ${pane.activeId === docId ? 'is-active' : ''} ${draggingDocId === docId ? 'is-dragging' : ''} ${insertMark}`}
                type="button"
                onPointerDown={(event) => onTabPointerDown(event, docId, tabDoc.name)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  onOpenTabMenu({
                    x: Math.max(8, Math.min(event.clientX, window.innerWidth - 210)),
                    y: Math.max(8, Math.min(event.clientY, window.innerHeight - 170)),
                    paneId: pane.id,
                    docId
                  });
                }}
                onClick={() => onActivateTab(docId)}
                onAuxClick={(event) => {
                  if (event.button !== 1) return;
                  event.preventDefault();
                  onCloseTab(docId);
                }}
                title={tabDoc.path}
              >
                <span>{tabDoc.name}</span>
                {tabDoc.dirty && <i aria-label="Unsaved" />}
                <X
                  size={14}
                  onClick={(event) => {
                    event.stopPropagation();
                    onCloseTab(docId);
                  }}
                />
              </button>
            );
          })}
        </div>
        <div className="pane-buttons">
          <button className="new-tab-button" type="button" title="Open Markdown" onClick={onOpenDialog}>
            <FilePlus2 size={17} />
          </button>
          {canCloseEmptyPane && (
            <button className="new-tab-button" type="button" title="Close Empty Pane" onClick={onCloseEmptyPane}>
              <X size={17} />
            </button>
          )}
        </div>
      </div>

      {doc ? (
        <>
          <div className="document-toolbar">
            <div className="document-title">
              <strong>{doc.name}</strong>
              {doc.dirty && <span>Unsaved</span>}
              {doc.externalChanged && <span className="warn">External change</span>}
              {doc.deleted && <span className="warn">Deleted</span>}
            </div>
            <div className="document-actions">
              {doc.externalChanged && (
                <button type="button" onClick={() => onReload(true)}>
                  <RotateCcw size={16} />
                  Reload
                </button>
              )}
              <button type="button" onClick={toggleEdit}>
                {doc.isEditing ? <Check size={16} /> : <Edit3 size={16} />}
                {doc.isEditing ? 'View' : 'Edit'}
              </button>
              <button type="button" disabled={!doc.dirty} onClick={onSave}>
                <Save size={16} />
                Save
              </button>
              <button type="button" disabled={!doc.dirty} onClick={onRevert}>
                <RotateCcw size={16} />
                Revert
              </button>
              <button type="button" onClick={onReveal} title="Reveal in Finder">
                <ExternalLink size={16} />
              </button>
              <button type="button" onClick={onCopyPath} title="Copy Path">
                <Copy size={16} />
              </button>
              <button type="button" onClick={onPrint} title="Print">
                <Printer size={16} />
              </button>
              <button type="button" onClick={onPdf} title="Export PDF">
                <Download size={16} />
              </button>
            </div>
          </div>

          {doc.error && <div className="error-banner">{doc.error}</div>}

          <div
            className="document-body"
            style={{ '--preview-zoom': zoom }}
            onScroll={(event) => event.target === event.currentTarget && onScroll(doc, event.currentTarget.scrollTop)}
          >
            {doc.isEditing ? (
              <textarea
                className="editor"
                value={doc.content}
                spellCheck="false"
                onChange={(event) => onChangeDocument(doc.id, event.target.value)}
              />
            ) : (
              <article
                key={`${doc.id}:${theme}:${doc.assetVersion}`}
                className="markdown-preview"
                onClick={onPreviewClick}
                onMouseOver={showLink}
                onFocus={showLink}
                onMouseOut={hideLink}
                onBlur={hideLink}
                dangerouslySetInnerHTML={previewHtml}
              />
            )}
          </div>
        </>
      ) : (
        <div className="empty-state">
          <BookOpen size={46} />
          <h1>{APP_NAME}</h1>
          <button type="button" onClick={onOpenDialog}>
            <FolderOpen size={18} />
            Open Markdown
          </button>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
