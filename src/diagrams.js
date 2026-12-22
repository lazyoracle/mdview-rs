// Mermaid diagrams are SVG drawn with the theme that was active when they rendered, so CSS
// (including the print stylesheet) cannot recolour them. A PDF or print from dark mode
// therefore redraws them in the light theme for the duration of the print.
export const MERMAID_THEME_BY_APP_THEME = {
  light: 'default',
  dark: 'dark'
};
const MERMAID_THEME_VARIABLES = {
  fontSize: '20px',
  fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
};
const DRAWN_DIAGRAMS = '.markdown-preview .mermaid[data-processed]';

let mermaidModulePromise = null;

export function loadMermaid() {
  mermaidModulePromise ??= import('mermaid').then((module) => module.default);
  return mermaidModulePromise;
}

export function mermaidConfig(theme) {
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    theme: MERMAID_THEME_BY_APP_THEME[theme],
    themeVariables: MERMAID_THEME_VARIABLES
  };
}

/** Mermaid replaces a diagram's source with the drawing, so keep the source to draw it again. */
export function rememberSources(nodes) {
  nodes.forEach((node) => {
    node.dataset.source ??= node.textContent;
  });
}

// `initialize` is global, so every pass sets the theme it wants before drawing.
async function draw(mermaid, nodes, theme) {
  mermaid.initialize(mermaidConfig(theme));
  await mermaid.run({ nodes, suppressErrors: true });
}

async function redraw(mermaid, nodes, theme) {
  nodes.forEach((node) => {
    node.removeAttribute('data-processed');
    node.textContent = node.dataset.source;
  });
  await draw(mermaid, nodes, theme);
}

/**
 * Runs `task` (a native print or PDF export) with the document's diagrams drawn in the light
 * theme when the app is in dark mode, then draws them in the app's theme again, whether the
 * task finished, was cancelled or threw. Light mode and documents without diagrams are untouched.
 */
export async function withLightDiagrams(
  task,
  { theme = document.documentElement.dataset.theme, root = document, load = loadMermaid } = {}
) {
  const nodes = theme === 'light' ? [] : Array.from(root.querySelectorAll(DRAWN_DIAGRAMS)).filter((node) => node.dataset.source);
  if (!nodes.length) return task();

  const mermaid = await load();
  try {
    await redraw(mermaid, nodes, 'light');
  } catch (error) {
    // Dark diagrams on the page are better than no PDF.
    console.error('Mermaid light redraw failed', error);
  }
  try {
    return await task();
  } finally {
    await redraw(mermaid, nodes, theme).catch((error) => console.error('Mermaid restore failed', error));
  }
}
