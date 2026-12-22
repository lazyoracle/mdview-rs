// A small, safe subset of raw HTML for Markdown documents.
//
// MDView opens files it did not write, so raw HTML must not be able to run
// script, load things, or imitate the app. markdown-it's `html: true` hands
// raw HTML over in fragments (`html_block` and `html_inline` tokens), and a tag
// and its end tag usually land in different fragments, so a DOM sanitiser
// cannot work on one fragment at a time. This module is a tag-level filter
// instead: it scans each fragment for tags, rebuilds every allowed tag from its
// name and validated attributes (anything else is dropped), and escapes all
// text. Nothing the document wrote is ever copied into the output, so the
// output is safe by construction. A small stack, kept for one render, keeps
// the tags balanced. The Content-Security-Policy stays as a second layer.
//
// ALLOWED_TAGS below is the one place that lists what is supported.
import Token from 'markdown-it/lib/token.mjs';
import { escapeHtml, unescapeAll } from 'markdown-it/lib/common/utils.mjs';
import htmlBlock from 'markdown-it/lib/rules_block/html_block.mjs';
import htmlInline from 'markdown-it/lib/rules_inline/html_inline.mjs';
import { ANCHOR_PREFIX } from './links.js';

// Tag -> its allowed attributes (`id` is allowed on every tag, and `name` on a),
// with `void` for tags that have no end tag, `parents` for tags that only make
// sense inside certain others, `required` for attributes without which the tag
// is dropped, `class` for a class the app adds, and `wrap` for markup the app
// puts around the tag so that raw tables look like Markdown ones.
export const ALLOWED_TAGS = {
  details: { attrs: ['open'], class: 'html-details' },
  summary: { attrs: [], parents: ['details'] },
  p: { attrs: ['align'] },
  div: { attrs: ['align'] },
  span: { attrs: [] },
  br: { attrs: [], void: true },
  hr: { attrs: [], void: true },
  h1: { attrs: ['align'] },
  h2: { attrs: ['align'] },
  h3: { attrs: ['align'] },
  h4: { attrs: ['align'] },
  h5: { attrs: ['align'] },
  h6: { attrs: ['align'] },
  blockquote: { attrs: [] },
  pre: { attrs: [] },
  code: { attrs: [] },
  ul: { attrs: [] },
  ol: { attrs: ['start'] },
  li: { attrs: [], parents: ['ul', 'ol'] },
  dl: { attrs: [] },
  dt: { attrs: [], parents: ['dl'] },
  dd: { attrs: [], parents: ['dl'] },
  a: { attrs: ['href', 'title'] },
  b: { attrs: [] },
  strong: { attrs: [] },
  i: { attrs: [] },
  em: { attrs: [] },
  u: { attrs: [] },
  s: { attrs: [] },
  del: { attrs: [] },
  ins: { attrs: [] },
  mark: { attrs: [] },
  kbd: { attrs: [] },
  sub: { attrs: [] },
  sup: { attrs: [] },
  small: { attrs: [] },
  abbr: { attrs: ['title'] },
  q: { attrs: [] },
  cite: { attrs: [] },
  samp: { attrs: [] },
  var: { attrs: [] },
  img: { attrs: ['src', 'alt', 'title', 'width', 'height', 'align'], void: true, required: ['src'] },
  picture: { attrs: [] },
  source: { attrs: ['srcset', 'media'], void: true, parents: ['picture'], required: ['srcset'] },
  table: { attrs: ['align'], wrap: 'markdown-table-wrapper' },
  thead: { attrs: [], parents: ['table'] },
  tbody: { attrs: [], parents: ['table'] },
  tfoot: { attrs: [], parents: ['table'] },
  caption: { attrs: [], parents: ['table'] },
  tr: { attrs: ['align'], parents: ['table', 'thead', 'tbody', 'tfoot'] },
  th: { attrs: ['colspan', 'rowspan', 'align'], parents: ['tr'] },
  td: { attrs: ['colspan', 'rowspan', 'align'], parents: ['tr'] }
};

// Elements whose content is dropped along with the tags: code that is not for
// reading, and embeds whose fallback text is noise here. The content of every
// other tag that is not allowed (font, form, center, ...) is kept as text.
const DROP_CONTENT = new Set([
  'script', 'style', 'iframe', 'object', 'applet', 'noscript', 'template', 'textarea', 'title', 'xmp',
  'plaintext', 'noembed', 'noframes', 'select', 'svg', 'math', 'video', 'audio', 'canvas'
]);

// A tag from DROP_CONTENT with no closing tag anywhere later in the document is
// a typo or an example, not an element whose content should go: it is shown as
// text, like GitHub shows these tags, and nothing after it is skipped. Whether a
// closing tag exists is worked out before filtering from the raw text of all the
// document's HTML. Matching is by nesting (an opener pairs with the nearest
// closer after it), comments do not count, and where this guesses wrong the
// content is dropped as it always was: it is a readability aid, not a defence.
const DROP_TAG = new RegExp(`<(/?)(${[...DROP_CONTENT].join('|')})(?=[\\s/>])`, 'gi');
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;

// The positions (in `text`) of the openers that nothing closes.
function unclosedOpeners(text) {
  const open = new Map();
  DROP_TAG.lastIndex = 0;
  for (let found = DROP_TAG.exec(text); found; found = DROP_TAG.exec(text)) {
    const name = found[2].toLowerCase();
    if (found[1] === '/') {
      open.get(name)?.pop();
    } else {
      if (!open.has(name)) open.set(name, []);
      open.get(name).push(found.index);
    }
  }
  return new Set([...open.values()].flat());
}

// Comments blanked out, with the same length so positions still line up.
const withoutComments = (text) => text.replace(COMMENT, (comment) => ' '.repeat(comment.length));

// A tag that is closed implicitly when one of these starts: <li>a<li>b.
const CLOSES = {
  li: ['li'],
  dt: ['dt', 'dd'],
  dd: ['dt', 'dd'],
  td: ['td', 'th'],
  th: ['td', 'th'],
  tr: ['td', 'th', 'tr'],
  thead: ['td', 'th', 'tr', 'thead', 'tbody', 'tfoot', 'caption'],
  tbody: ['td', 'th', 'tr', 'thead', 'tbody', 'tfoot', 'caption'],
  tfoot: ['td', 'th', 'tr', 'thead', 'tbody', 'tfoot', 'caption'],
  caption: ['caption']
};
const INLINE_TAGS = new Set(['a', 'b', 'strong', 'i', 'em', 'u', 's', 'del', 'ins', 'mark', 'kbd', 'sub', 'sup', 'small', 'abbr', 'q', 'cite', 'samp', 'var', 'span', 'code']);

// The HTML parser closes elements by itself in a few places, and an end tag we write then closes
// something else: a <table> start tag while the parser is in one of its table modes (the nearest table
// part open is a table, section or row, not a cell or caption) closes that table, and a heading start
// tag closes a heading that is the current node. Both are kept from happening (see `inTableMode` and
// `closeHeading`), so a stray </div> or </h2> can never close one of the app's own wrappers.
const TABLE_STRUCTURE = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr']);
const TABLE_CELLS = new Set(['td', 'th', 'caption']);
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
// Markdown blocks that never hold a table (every other container might: a block quote, a list, a
// table of its own, a footnote section).
const HOLDS_NO_TABLE = new Set(['paragraph_open', 'heading_open']);

// All the colspan and rowspan a document may use, in extra rows and columns summed over its cells:
// WebKit's table layout takes seconds for a few thousand large spans, and minutes for more.
const MAX_SPAN_TOTAL = 5000;

const MAX_OPEN = 100;
const MAX_URL = 8192;
const MAX_TEXT_ATTRIBUTE = 2000;

// --- Attribute values ------------------------------------------------------

const ATTRIBUTE_ESCAPES = { '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '`': '&#96;' };
const escapeAttribute = (value) => value.replace(/[&"<>'`]/g, (char) => ATTRIBUTE_ESCAPES[char]);
// Control characters and invisible characters a browser ignores inside a URL.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp)(?:;[a-z0-9=_.+-]+)*,[a-z0-9+/=%_-]*$/i;
const WEB_SCHEMES = new Set(['http', 'https', 'mailto']);
const RESOLVED_SCHEMES = new Set(['http', 'https', 'mailto', 'file', 'mdasset']);
const ALIGNMENTS = new Set(['left', 'right', 'center', 'middle', 'top', 'bottom', 'justify']);

// The decoded, cleaned URL, or null. Entities are decoded and invisible
// characters removed BEFORE the scheme is read, so what is checked is what a
// browser would see; only schemes on the allowlist pass. The result is
// resolved like a Markdown link's or image's (relative paths, mdasset://).
function checkedUrl(raw, resolve, { image = false } = {}) {
  const value = unescapeAll(raw).replace(INVISIBLE, '').trim();
  if (!value) return null;
  const compact = value.replace(/\s+/g, '');
  const scheme = /^([^/?#:]*):/.exec(compact);
  if (scheme) {
    const name = scheme[1].toLowerCase();
    if (name === 'data') return image && DATA_IMAGE.test(compact) ? compact : null;
    if (!WEB_SCHEMES.has(name) || (image && name === 'mailto')) return null;
  }
  if (value.length > MAX_URL) return null;
  const resolved = resolve(value);
  if (typeof resolved !== 'string' || /[\u0000-\u001f\u007f]/.test(resolved)) return null;
  const resolvedScheme = /^([a-z][a-z0-9+.-]*):/i.exec(resolved);
  if (resolvedScheme && !RESOLVED_SCHEMES.has(resolvedScheme[1].toLowerCase())) return null;
  return resolved;
}

// "url 1x, other.png 2x" with every URL checked; a candidate that is not valid
// is dropped. data: URLs are not allowed here (they contain commas).
function checkedSrcset(raw, resolve) {
  const text = unescapeAll(raw).replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, '');
  const candidates = [];
  let position = 0;
  while (position < text.length) {
    while (position < text.length && /[\t\n\f\r ,]/.test(text[position])) position += 1;
    const start = position;
    while (position < text.length && !/[\t\n\f\r ]/.test(text[position])) position += 1;
    let url = text.slice(start, position);
    let descriptor = '';
    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '');
    } else {
      const end = text.indexOf(',', position);
      descriptor = text.slice(position, end === -1 ? text.length : end).trim();
      position = end === -1 ? text.length : end + 1;
    }
    if (!url || !/^(?:\d+(?:\.\d+)?[wx])?$/i.test(descriptor) || /^data:/i.test(url.trim())) continue;
    const resolved = checkedUrl(url, resolve, { image: true });
    if (resolved) candidates.push(`${resolved.replace(/,/g, '%2C')}${descriptor ? ` ${descriptor.toLowerCase()}` : ''}`);
  }
  return candidates.length ? candidates.join(', ') : null;
}

const plainText = (raw) => {
  const value = unescapeAll(raw).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return value && value.length <= MAX_TEXT_ATTRIBUTE ? value : null;
};

// Each validator returns the value to write, or null to drop the attribute.
// Attributes are written in the order the tag lists them, always in double quotes.
const VALIDATORS = {
  href: (raw, { resolveLink }) => checkedUrl(raw, resolveLink),
  src: (raw, { resolveImage }) => checkedUrl(raw, resolveImage, { image: true }),
  srcset: (raw, { resolveImage }) => checkedSrcset(raw, resolveImage),
  alt: (raw) => (unescapeAll(raw).trim() === '' ? '' : plainText(raw)),
  title: plainText,
  width: (raw) => /^(\d{1,5})(%|px)?$/i.exec(raw.trim())?.slice(1).join('').replace(/px$/i, '') ?? null,
  height: (raw) => /^(\d{1,5})(%|px)?$/i.exec(raw.trim())?.slice(1).join('').replace(/px$/i, '') ?? null,
  align: (raw) => (ALIGNMENTS.has(raw.trim().toLowerCase()) ? raw.trim().toLowerCase() : null),
  start: (raw) => (/^-?\d{1,6}$/.test(raw.trim()) ? raw.trim() : null),
  colspan: (raw) => (/^[1-9]\d{0,3}$/.test(raw.trim()) ? raw.trim() : null),
  rowspan: (raw) => (/^[1-9]\d{0,3}$/.test(raw.trim()) ? raw.trim() : null),
  media: (raw) => {
    const value = unescapeAll(raw).trim();
    return value.length <= 300 && /^[A-Za-z0-9 ():,.\-_/<>=%]+$/.test(value) ? value : null;
  },
  open: () => ''
};

// Ids written in a document (id="x", or <a name="x">) get a prefix, so a
// document cannot take over an id the app uses itself, or clobber the DOM.
function checkedId(raw) {
  const value = unescapeAll(raw).trim();
  return /^[\p{L}\p{N}_.:-]{1,100}$/u.test(value) ? `${ANCHOR_PREFIX}${value}` : null;
}

function buildAttributes(name, spec, attributes, options) {
  let html = spec.class ? ` class="${spec.class}"` : '';
  const written = new Set();
  for (const attribute of spec.attrs) {
    if (!attributes.has(attribute)) continue;
    const value = VALIDATORS[attribute](attributes.get(attribute), options);
    if (value === null || value === undefined) continue;
    html += ` ${attribute}="${escapeAttribute(value)}"`;
    written.add(attribute);
  }
  if (spec.required?.some((attribute) => !written.has(attribute))) return null;
  const idSource = attributes.has('id') ? attributes.get('id') : name === 'a' ? attributes.get('name') : undefined;
  const id = idSource === undefined ? null : checkedId(idSource);
  if (id) html += ` id="${escapeAttribute(id)}"`;
  if (name === 'a') html += ' rel="noreferrer"';
  return html;
}

// --- Text ------------------------------------------------------------------

const ENTITY = /&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/y;

// Text becomes text: `<`, `>` and quotes are escaped. A well-formed character
// reference (&copy;) is kept, since a browser only ever turns it into text.
function escapeText(text) {
  let html = '';
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '&') {
      ENTITY.lastIndex = i;
      html += ENTITY.test(text) ? '&' : '&amp;';
    } else if (char === '<') html += '&lt;';
    else if (char === '>') html += '&gt;';
    else if (char === '"') html += '&quot;';
    else html += char;
  }
  return html;
}

// --- Scanning --------------------------------------------------------------

const SPACE = /[\t\n\f\r ]/;
const TAG_NAME = /[A-Za-z][^\t\n\f\r />]*/y;
const ATTRIBUTE_NAME = /[^\t\n\f\r />][^\t\n\f\r />=]*/y;
const UNQUOTED = /[^\t\n\f\r >]*/y;
const isLetter = (char) => char !== undefined && /[A-Za-z]/.test(char);

// Reads a start tag at `start` (a `<`). Returns { name, attributes, end }, or
// null when the input ends inside the tag. Like a browser, an attribute that
// appears twice keeps its first value, and `/` and odd whitespace separate
// attributes; unlike one, it needs no quirks: whatever it reads, only allowed
// attributes are ever written back.
function readStartTag(text, start) {
  TAG_NAME.lastIndex = start + 1;
  const name = TAG_NAME.exec(text)[0].toLowerCase();
  let position = TAG_NAME.lastIndex;
  const attributes = new Map();
  for (;;) {
    while (position < text.length && (SPACE.test(text[position]) || text[position] === '/')) position += 1;
    if (position >= text.length) return null;
    if (text[position] === '>') return { name, attributes, end: position + 1 };
    ATTRIBUTE_NAME.lastIndex = position;
    const attribute = ATTRIBUTE_NAME.exec(text)[0].toLowerCase();
    position = ATTRIBUTE_NAME.lastIndex;
    while (position < text.length && SPACE.test(text[position])) position += 1;
    let value = '';
    if (text[position] === '=') {
      position += 1;
      while (position < text.length && SPACE.test(text[position])) position += 1;
      const quote = text[position];
      if (quote === '"' || quote === "'") {
        const close = text.indexOf(quote, position + 1);
        if (close === -1) return null;
        value = text.slice(position + 1, close);
        position = close + 1;
      } else {
        UNQUOTED.lastIndex = position;
        value = UNQUOTED.exec(text)[0];
        position = UNQUOTED.lastIndex;
      }
    }
    if (!attributes.has(attribute)) attributes.set(attribute, value);
  }
}

class HtmlFilter {
  constructor(options) {
    this.options = options;
    this.stack = [];
    this.depth = 0; // how many Markdown containers (block quotes, list items, ...) are open
    this.containers = []; // the token type of each open Markdown container
    this.base = 0; // inside one inline token: the stack height where it started
    this.spanBudget = MAX_SPAN_TOTAL; // what is left of MAX_SPAN_TOTAL
    this.skip = null; // { tag, count, depth } while the content of a dropped element is being skipped
    this.unclosed = null; // positions of dropped-content openers that nothing closes (see unclosedOpeners)
    this.starts = null; // where each document fragment starts in the text those positions refer to
  }

  // Filters one fragment of HTML. `base` is where the fragment starts in the
  // text `unclosed` refers to.
  scan(source, base = 0) {
    const text = source.replace(/\u0000/g, '\uFFFD');
    let html = '';
    let i = 0;
    while (i < text.length) {
      const lt = text.indexOf('<', i);
      if (lt === -1) {
        html += this.text(text.slice(i));
        break;
      }
      if (lt > i) html += this.text(text.slice(i, lt));
      const next = text[lt + 1];
      if (text.startsWith('<!--', lt)) {
        // A comment is hidden whole, even when it holds tags. It ends at the
        // first `-->`; `<!-->` and `<!--->` are empty comments.
        const empty = text.startsWith('<!-->', lt) ? 5 : text.startsWith('<!--->', lt) ? 6 : 0;
        const close = text.indexOf('-->', lt + 4);
        i = empty ? lt + empty : close === -1 ? text.length : close + 3;
      } else if (text.startsWith('<![CDATA[', lt)) {
        const close = text.indexOf(']]>', lt);
        i = close === -1 ? text.length : close + 3;
      } else if (next === '!' || next === '?' || (next === '/' && !isLetter(text[lt + 2]))) {
        // Declarations, instructions and `</ x>` are bogus comments, which end at `>`.
        const close = text.indexOf('>', lt);
        i = close === -1 ? text.length : close + 1;
      } else if (next === '/') {
        TAG_NAME.lastIndex = lt + 2;
        const name = TAG_NAME.exec(text)[0].toLowerCase();
        const close = text.indexOf('>', TAG_NAME.lastIndex);
        if (close === -1) {
          html += this.text(text.slice(lt));
          break;
        }
        html += this.close(name);
        i = close + 1;
      } else if (isLetter(next)) {
        const tag = readStartTag(text, lt);
        if (!tag) {
          // The input ends inside the tag, which a browser would swallow
          // whole: show it as text, and stop, so a long run of them stays cheap.
          html += this.text(text.slice(lt));
          break;
        }
        html += this.open(tag.name, tag.attributes, text.slice(lt, tag.end), base + lt);
        i = tag.end;
      } else {
        html += this.text('<');
        i = lt + 1;
      }
    }
    return html;
  }

  text(text) {
    return this.skip ? '' : escapeText(text);
  }

  open(name, attributes, raw = '', at = -1) {
    if (this.skip) {
      if (name === this.skip.tag) this.skip.count += 1;
      return '';
    }
    const spec = Object.hasOwn(ALLOWED_TAGS, name) ? ALLOWED_TAGS[name] : null;
    if (!spec) {
      if (DROP_CONTENT.has(name)) {
        if (this.unclosed?.has(at)) return escapeText(raw);
        this.skip = { tag: name, count: 1, depth: this.depth };
      }
      return '';
    }
    let html = '';
    if (spec.parents) {
      const placed = this.place(name, spec);
      html += placed.html;
      if (!placed.ok) return html;
    }
    if (this.stack.length >= MAX_OPEN && !spec.void) return html;
    if (name === 'table' && this.inTableMode()) return html;
    if (HEADINGS.has(name)) {
      const closed = this.closeHeading();
      if (closed === null) return html;
      html += closed;
    }
    if (name === 'td' || name === 'th') this.limitSpans(attributes);
    const built = buildAttributes(name, spec, attributes, this.options);
    if (built === null) return html;
    if (spec.void) return `${html}<${name}${built}>`;
    this.stack.push({ tag: name, depth: this.depth, close: spec.wrap ? `</${name}></div>` : `</${name}>` });
    return spec.wrap ? `${html}<div class="${spec.wrap}"><${name}${built}>` : `${html}<${name}${built}>`;
  }

  // Closes what a tag that needs a parent implies is finished (<li> ends the
  // previous <li>), and says whether the tag now sits in an allowed parent.
  place(name, spec) {
    let html = '';
    for (;;) {
      const top = this.stack.at(-1);
      if (!top || top.depth !== this.depth || this.stack.length <= this.base) return { ok: false, html };
      if (spec.parents.includes(top.tag)) return { ok: true, html };
      if (!CLOSES[name]?.includes(top.tag) && !INLINE_TAGS.has(top.tag)) return { ok: false, html };
      html += this.stack.pop().close;
    }
  }

  close(name) {
    if (this.skip) {
      if (name === this.skip.tag) {
        this.skip.count -= 1;
        if (this.skip.count === 0) this.skip = null;
      }
      return '';
    }
    // Only a tag opened in this same container (and, inside inline content,
    // the same inline token) can be closed: a stray </div> never reaches one
    // of the app's own wrappers.
    for (let k = this.stack.length - 1; k >= this.base; k -= 1) {
      if (this.stack[k].depth !== this.depth) return '';
      if (this.stack[k].tag === name) return this.popTo(k);
    }
    return '';
  }

  // A cell's colspan and rowspan are dropped once the document has used up MAX_SPAN_TOTAL.
  limitSpans(attributes) {
    let extra = 0;
    for (const name of ['colspan', 'rowspan']) {
      if (attributes.has(name)) extra += Math.max(0, Number(VALIDATORS[name](attributes.get(name))) - 1);
    }
    if (extra > this.spanBudget) {
      attributes.delete('colspan');
      attributes.delete('rowspan');
    } else {
      this.spanBudget -= extra;
    }
  }

  // True while the parser would be in a table mode, where a <table> start tag closes the table.
  inTableMode() {
    for (let k = this.stack.length - 1; k >= 0; k -= 1) {
      const { tag } = this.stack[k];
      if (TABLE_CELLS.has(tag)) return false;
      if (TABLE_STRUCTURE.has(tag)) return true;
    }
    return false;
  }

  // A Markdown block that can hold a table starts: a raw table's rows and sections are closed first,
  // as the parser would close them anyway, so the table the Markdown makes is not read as a new
  // table inside them.
  closeTables() {
    let html = '';
    while (this.inTableMode()) {
      const top = this.stack.at(-1);
      if (top.depth !== this.depth) break;
      html += this.stack.pop().close;
    }
    return html;
  }

  // A heading starts. A heading that is the current node is closed by the parser, so it is closed
  // here too. Returns the end tag to write, or null when the current node is a Markdown heading (a
  // raw heading inside it is dropped).
  closeHeading() {
    const top = this.stack.at(-1);
    if (top && top.depth === this.depth && this.stack.length > this.base) return HEADINGS.has(top.tag) ? this.stack.pop().close : '';
    return this.containers.at(-1) === 'heading_open' ? null : '';
  }

  popTo(height) {
    let html = '';
    while (this.stack.length > height) html += this.stack.pop().close;
    return html;
  }

  // A Markdown container opens or closes (block quote, list item, paragraph, ...).
  enter(type) {
    this.depth += 1;
    this.containers.push(type);
  }

  leave() {
    let html = '';
    while (this.stack.length > this.base && this.stack.at(-1).depth >= this.depth) html += this.stack.pop().close;
    if (this.skip && this.skip.depth >= this.depth) this.skip = null;
    this.depth -= 1;
    this.containers.pop();
    return html;
  }

  // Inline content cannot leave a tag open past the end of its paragraph.
  beginInline() {
    this.base = this.stack.length;
  }

  endInline() {
    const html = this.popTo(this.base);
    this.base = 0;
    return html;
  }

  finish() {
    this.skip = null;
    return this.popTo(0);
  }
}

export function createHtmlFilter(options) {
  return new HtmlFilter(options);
}

// One-shot: a single fragment, its open tags closed at the end.
export function filterHtml(source, options) {
  const filter = new HtmlFilter(options);
  filter.unclosed = unclosedOpeners(withoutComments(source));
  return filter.scan(source) + filter.finish();
}

// Comments never show, wherever the text is used (the outline, for one).
export const stripHtmlComments = (text) => text.replace(/<!--[\s\S]*?(?:-->|$)/g, '');

// --- markdown-it -----------------------------------------------------------

function htmlToken(type, content) {
  const token = new Token(type, '', 0);
  token.content = content;
  token.block = type === 'html_block';
  token.meta = { documentHtml: true, filtered: true };
  return token;
}

const fromDocument = (token) =>
  (token.type === 'html_block' || token.type === 'html_inline') && token.meta?.documentHtml === true && token.meta.filtered !== true;

function walk(tokens, filter, inline) {
  const out = [];
  // Where each open container started in `out`, and whether a dropped
  // element's content was being skipped then: a container that starts and ends
  // inside the skipped content goes with it, so no empty paragraph is left.
  const open = [];
  for (const token of tokens) {
    let dropped = false;
    if (!inline && token.nesting > 0) {
      // See `inTableMode` and `closeHeading`: Markdown blocks the parser would read inside a raw table or heading.
      const rest = (HOLDS_NO_TABLE.has(token.type) ? '' : filter.closeTables()) + (token.type === 'heading_open' ? filter.closeHeading() ?? '' : '');
      if (rest) out.push(htmlToken('html_block', rest));
    }
    if (token.nesting < 0) {
      const start = open.pop();
      const skipped = start?.skipped && filter.skip;
      const html = filter.leave();
      if (skipped) {
        out.length = start.index;
        dropped = true;
      } else if (html) {
        out.push(htmlToken(inline ? 'html_inline' : 'html_block', html));
      }
    }
    if (token.type === 'inline' && token.children) {
      filter.beginInline();
      token.children = walk(token.children, filter, true);
      const html = filter.endInline();
      if (html) token.children.push(htmlToken('html_inline', html));
      out.push(token);
    } else if (fromDocument(token)) {
      const html = filter.scan(token.content, filter.starts?.get(token) ?? 0);
      if (html.trim()) {
        token.content = html;
        token.meta.filtered = true;
        out.push(token);
      }
    } else if (!dropped && !(filter.skip && token.nesting === 0)) {
      out.push(token);
    }
    if (token.nesting > 0) {
      open.push({ index: out.length - 1, skipped: Boolean(filter.skip) });
      filter.enter(token.type);
    }
  }
  return out;
}

// Filters the raw HTML in a token stream, and closes what it left open.
export function filterTokens(tokens, options) {
  const filter = new HtmlFilter(options);
  // All the document's HTML in reading order, to see which openers are never closed.
  const starts = new Map();
  let all = '';
  const collect = (list) => {
    for (const token of list) {
      if (token.type === 'inline' && token.children) {
        collect(token.children);
      } else if (fromDocument(token)) {
        starts.set(token, all.length);
        all += `${withoutComments(token.content)}\n`;
      }
    }
  };
  collect(tokens);
  filter.starts = starts;
  filter.unclosed = unclosedOpeners(all);
  const out = walk(tokens, filter, false);
  const rest = filter.finish();
  if (rest) out.push(htmlToken('html_block', rest));
  return out;
}

// A markdown-it plugin. Options: resolveLink(href, env) and resolveImage(src, env)
// turn a checked href or src into what the app uses (the same as for Markdown
// links and images). Raw HTML that a plugin of the app itself generates
// (checkboxes, footnotes) is not touched: only the tokens markdown-it's own
// `html_block` and `html_inline` rules read from the document are.
//
// The filter runs when the tokens are rendered, so it sees the final token
// stream whatever order the plugins are used in, and a render rule never
// writes document HTML that was not filtered.
export function safeHtml(md, { resolveLink, resolveImage }) {
  md.set({ html: true });

  const mark = (rule) => (state, ...rest) => {
    const before = state.tokens.length;
    const matched = rule(state, ...rest);
    if (matched) {
      for (let i = before; i < state.tokens.length; i += 1) {
        const token = state.tokens[i];
        if (token.type === 'html_block' || token.type === 'html_inline') token.meta = { documentHtml: true };
      }
    }
    return matched;
  };
  md.block.ruler.at('html_block', mark(htmlBlock), { alt: ['paragraph', 'reference', 'blockquote'] });
  md.inline.ruler.at('html_inline', mark(htmlInline));

  const render = md.renderer.render.bind(md.renderer);
  md.renderer.render = (tokens, options, env) =>
    render(
      filterTokens(tokens, {
        resolveLink: (href) => resolveLink(href, env),
        resolveImage: (src) => resolveImage(src, env)
      }),
      options,
      env
    );

  const emit = (tokens, idx) => {
    const token = tokens[idx];
    // An unfiltered document fragment (it cannot happen through render) is shown as text.
    return fromDocument(token) ? escapeHtml(token.content) : token.content;
  };
  md.renderer.rules.html_block = emit;
  md.renderer.rules.html_inline = emit;
}
