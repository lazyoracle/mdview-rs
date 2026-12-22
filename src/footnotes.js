// Footnotes ([^1] with [^1]: text) by markdown-it-footnote, which does the
// parsing; the markup here is our own.
//
// Ids are `fn:<n>` for the note and `fnref:<n>` for its first reference
// (`fnref:<n>:<k>` for the k-th), numbered by first reference. Heading ids come
// from slugify(), which drops colons, so these can never be a heading's id.
// The same document open in both panes has the same ids in both; lookups are
// made inside one pane (usePaneNavigation.js).
import footnote from 'markdown-it-footnote';

const noteNumber = (token) => token.meta.id + 1;
const refId = (token) => {
  const subId = token.meta.subId ?? 0;
  return `fnref:${noteNumber(token)}${subId > 0 ? `:${subId + 1}` : ''}`;
};

export function footnotes(md) {
  md.use(footnote);

  // Rendering part of a document by itself (a callout's title, with the same env)
  // must neither link to the document's notes nor print them: hide them from
  // that parse.
  const hidden = new WeakMap();
  md.core.ruler.before('inline', 'footnote_hide', (state) => {
    if (!state.inlineMode) return;
    hidden.set(state, state.env.footnotes);
    delete state.env.footnotes;
  });
  md.core.ruler.after('footnote_tail', 'footnote_unhide', (state) => {
    if (!hidden.has(state)) return;
    delete state.env.footnotes;
    if (hidden.get(state)) state.env.footnotes = hidden.get(state);
  });

  // A definition nobody refers to stays where it was written, as the text it was.
  md.core.ruler.before('footnote_tail', 'footnote_orphans', (state) => {
    const refs = state.env.footnotes?.refs;
    if (!refs) return;
    const { tokens } = state;
    for (let i = tokens.length - 1; i >= 0; i -= 1) {
      const open = tokens[i];
      if (open.type !== 'footnote_reference_open' || refs[`:${open.meta.label}`] >= 0) continue;
      let depth = 0;
      let close = i;
      for (; close < tokens.length; close += 1) {
        if (tokens[close].type === 'footnote_reference_open') depth += 1;
        if (tokens[close].type === 'footnote_reference_close' && (depth -= 1) === 0) break;
      }
      const inline = tokens[i + 2];
      if (tokens[i + 1]?.type === 'paragraph_open' && inline?.type === 'inline') {
        const marker = new state.Token('text', '', 0);
        marker.content = `[^${open.meta.label}]: `;
        inline.children.unshift(marker);
        inline.content = marker.content + inline.content;
      }
      tokens.splice(close, 1);
      tokens.splice(i, 1);
    }
  });

  const { rules } = md.renderer;
  const escape = md.utils.escapeHtml;

  rules.footnote_ref = (tokens, idx) => {
    const token = tokens[idx];
    return `<sup class="footnote-ref" id="${refId(token)}"><a href="#fn:${noteNumber(token)}">${noteNumber(token)}</a></sup>`;
  };

  rules.footnote_block_open = () =>
    '<hr class="footnotes-sep">\n<section class="footnotes">\n<h2 class="footnotes-title">Footnotes</h2>\n<ol class="footnotes-list">\n';

  rules.footnote_open = (tokens, idx) => `<li class="footnote-item" id="fn:${noteNumber(tokens[idx])}">`;

  rules.footnote_anchor = (tokens, idx) => {
    const token = tokens[idx];
    const subId = token.meta.subId ?? 0;
    const label = `Back to reference ${noteNumber(token)}${subId > 0 ? `, use ${subId + 1}` : ''}`;
    // U+FE0E keeps the arrow from turning into an emoji.
    return ` <a class="footnote-backref" href="#${refId(token)}" aria-label="${escape(label)}">\u21a9\uFE0E${subId > 0 ? `<sup>${subId + 1}</sup>` : ''}</a>`;
  };
}
