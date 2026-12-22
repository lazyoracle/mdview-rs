// Tauri implementation of the `window.mdviewer` bridge that mdviewer's
// Electron preload script exposed. Keeping the same surface lets App.jsx
// stay close to upstream.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { startFind, stopFind } from './find.js';

// Backend events are subscribed once, up front, and buffered until React
// registers a handler, so nothing emitted during start-up is lost.
const CHANNELS = [
  'files:open',
  'file:changed',
  'menu:open-dialog',
  'menu:save',
  'menu:close-tab',
  'menu:find',
  'menu:print',
  'menu:export-pdf',
  'menu:zoom'
];
const handlers = new Map(CHANNELS.map((channel) => [channel, new Set()]));
const queued = new Map(CHANNELS.map((channel) => [channel, []]));

function dispatch(channel, payload) {
  const listeners = handlers.get(channel);
  if (!listeners.size) {
    queued.get(channel).push(payload);
    return;
  }
  listeners.forEach((listener) => listener(payload));
}

const listening = Promise.all(
  CHANNELS.map((channel) => listen(channel, (event) => dispatch(channel, event.payload)))
);

function on(channel, listener) {
  const listeners = handlers.get(channel);
  listeners.add(listener);
  const backlog = queued.get(channel).splice(0);
  backlog.forEach((payload) => listener(payload));
  return () => listeners.delete(listener);
}

export const api = {
  rendererReady: async () => {
    await listening;
    const pending = await invoke('renderer_ready');
    if (pending?.length) dispatch('files:open', pending);
  },
  getSettings: () => invoke('get_settings'),
  setZoom: (zoom) => invoke('set_zoom', { zoom }),
  setTheme: (theme) => invoke('set_theme', { theme }),
  setAccent: (accent) => invoke('set_accent', { accent }),
  removeRecentFile: (path) => invoke('remove_recent_file', { path }),
  checkForUpdates: () => invoke('check_for_updates'),
  loadUserCss: () => invoke('load_user_css'),
  readFile: (path) => invoke('read_file', { path }),
  writeFile: (path, content) => invoke('write_file', { path, content }),
  openFilesDialog: () => invoke('open_files_dialog'),
  watchFiles: (paths) => invoke('watch_files', { paths }),
  revealFile: (path) => invoke('reveal_file', { path }),
  writeClipboard: (text) => invoke('write_clipboard', { text: String(text ?? '') }),
  openPathOrUrl: (target) => invoke('open_path_or_url', { target: String(target ?? '') }),
  // `title` names the print job: the PDF's Title when exporting, and the file
  // name the Print panel suggests for "Save as PDF".
  print: (options) => invoke('print', { title: options?.title ?? null }),
  printPdf: (options) =>
    invoke('print_pdf', { defaultPath: options?.defaultPath ?? null, title: options?.title ?? null }),
  startFind: (text, options) => startFind(text, options),
  stopFind: () => stopFind(),
  onOpenFiles: (listener) => on('files:open', listener),
  onFileChanged: (listener) => on('file:changed', listener),
  onMenuOpenDialog: (listener) => on('menu:open-dialog', listener),
  onMenuSave: (listener) => on('menu:save', listener),
  onMenuCloseTab: (listener) => on('menu:close-tab', listener),
  onMenuFind: (listener) => on('menu:find', listener),
  onMenuPrint: (listener) => on('menu:print', listener),
  onMenuExportPdf: (listener) => on('menu:export-pdf', listener),
  onMenuZoom: (listener) => on('menu:zoom', listener)
};

/** Test hook: delivers a backend event as if it had been emitted. */
export const emitForTest = dispatch;

/** URL for a local image, served uncached by the `mdasset://` protocol. */
export function assetUrl(filePath, version) {
  const encoded = filePath.split('/').map(encodeURIComponent).join('/');
  return `mdasset://localhost${encoded}?v=${encodeURIComponent(version)}`;
}
