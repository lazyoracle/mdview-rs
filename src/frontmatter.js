// YAML frontmatter, shown as a table above the document.
import { parse } from 'yaml';

// A `---` line at the very start, closed by a `---` or `...` line.
const BLOCK = /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)??(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

// failsafe keeps every scalar as written (1.10 stays 1.10, dates stay dates),
// and Map keeps the fields in document order.
const YAML_OPTIONS = { schema: 'failsafe', mapAsMap: true, logLevel: 'error' };

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escapeHtml = (text) => text.replace(/[&<>"]/g, (char) => ENTITIES[char]);

function renderValue(value) {
  if (value instanceof Map) return renderTable(value);
  if (Array.isArray(value)) {
    const nested = value.some((item) => typeof item === 'object' && item !== null);
    return value.map(renderValue).join(nested ? '' : ', ');
  }
  return escapeHtml(String(value ?? '').trimEnd());
}

function renderTable(map) {
  const rows = Array.from(map, ([key, value]) => `<tr><th scope="row">${renderValue(key)}</th><td>${renderValue(value)}</td></tr>`);
  return rows.length ? `<table><tbody>${rows.join('')}</tbody></table>` : '';
}

// Returns the table's HTML and the Markdown that is left to render. Content
// without frontmatter comes back untouched.
export function renderFrontmatter(content) {
  const untouched = { html: '', body: content };
  const match = BLOCK.exec(content);
  if (!match) return untouched;

  const source = match[1] ?? '';
  const body = content.slice(match[0].length);
  try {
    const data = parse(source, YAML_OPTIONS);
    if (data === null) return { html: '', body };
    // Text or a list between two horizontal rules is not frontmatter.
    if (!(data instanceof Map)) return untouched;
    const table = renderTable(data);
    return { html: table && `<div class="markdown-table-wrapper frontmatter">${table}</div>`, body };
  } catch {
    // Invalid YAML, or an alias that contains itself: show it as written.
    return { html: `<pre class="hljs frontmatter"><code>${escapeHtml(source)}</code></pre>`, body };
  }
}

// The `title:` field, trimmed, or '' when there is none (or it is not text).
export function frontmatterTitle(content) {
  const match = BLOCK.exec(content ?? '');
  if (!match) return '';
  try {
    const data = parse(match[1] ?? '', YAML_OPTIONS);
    const title = data instanceof Map ? data.get('title') : '';
    return typeof title === 'string' ? title.trim() : '';
  } catch {
    return '';
  }
}
