// Callouts: GitHub alerts (> [!NOTE]) and Obsidian callouts (> [!tip]- Title),
// written as block quotes whose first line is a marker.
import { iconSvg } from './callout-icons.js';

// Obsidian's aliases. GitHub's own types win where they overlap: IMPORTANT and
// CAUTION are types of their own here, not aliases of tip and warning.
const ALIASES = {
  abstract: ['summary', 'tldr'],
  tip: ['hint'],
  success: ['check', 'done'],
  question: ['help', 'faq'],
  warning: ['attention'],
  failure: ['fail', 'missing'],
  danger: ['error'],
  quote: ['cite'],
  note: [],
  info: [],
  todo: [],
  important: [],
  caution: [],
  bug: [],
  example: []
};

export const CALLOUT_TYPES = Object.keys(ALIASES);

const TYPE_BY_NAME = new Map(
  Object.entries(ALIASES).flatMap(([type, aliases]) => [type, ...aliases].map((name) => [name, type]))
);

// Unknown types are shown as notes, as in Obsidian.
export const canonicalType = (name) => TYPE_BY_NAME.get(name.toLowerCase()) ?? 'note';

const MARKER = /^\[!([A-Za-z][\w-]*)\]([+-]?)(?:[ \t]+(\S.*?))?[ \t]*$/;

const titleCase = (name) => name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();

export function callouts(md) {
  // Runs before inline parsing, while the marker is still plain text.
  md.core.ruler.after('block', 'callouts', (state) => {
    const { tokens } = state;
    for (let i = 0; i < tokens.length; i += 1) {
      const [open, paragraph, inline, paragraphEnd] = tokens.slice(i, i + 4);
      if (open.type !== 'blockquote_open' || paragraph?.type !== 'paragraph_open' || inline?.type !== 'inline') continue;

      const newline = inline.content.indexOf('\n');
      const firstLine = newline === -1 ? inline.content : inline.content.slice(0, newline);
      const match = MARKER.exec(firstLine);
      if (!match) continue;

      const [, name, fold, title] = match;
      const close = tokens.findIndex((token, j) => j > i && token.type === 'blockquote_close' && token.level === open.level);
      const callout = {
        type: canonicalType(name),
        title: title ?? titleCase(name),
        fold: fold === '' ? null : fold === '+' ? 'open' : 'closed'
      };
      open.meta = { callout };
      tokens[close].meta = { callout };

      if (newline === -1) {
        tokens.splice(i + 1, paragraphEnd.type === 'paragraph_close' ? 3 : 0);
      } else {
        inline.content = inline.content.slice(newline + 1);
      }
    }
  });

  md.renderer.rules.blockquote_open = (tokens, idx, options, env, self) => {
    const callout = tokens[idx].meta?.callout;
    if (!callout) return self.renderToken(tokens, idx, options);
    const icon = iconSvg(callout.type, 'callout-icon');
    // Titles take inline Markdown; the renderer escapes any HTML in them.
    const title = `<span class="callout-title-text">${md.renderInline(callout.title, env)}</span>`;
    const attributes = `class="callout" data-callout="${callout.type}"`;
    if (!callout.fold) {
      return `<div ${attributes}><div class="callout-title">${icon}${title}</div><div class="callout-body">\n`;
    }
    const open = callout.fold === 'open' ? ' open' : '';
    return `<details ${attributes}${open}><summary class="callout-title">${icon}${title}${iconSvg('fold', 'callout-fold')}</summary><div class="callout-body">\n`;
  };

  md.renderer.rules.blockquote_close = (tokens, idx, options, env, self) => {
    const callout = tokens[idx].meta?.callout;
    if (!callout) return self.renderToken(tokens, idx, options);
    return callout.fold ? '</div></details>\n' : '</div></div>\n';
  };
}
