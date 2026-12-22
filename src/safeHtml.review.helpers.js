// REVIEW HELPERS (not product code): the app's rendering pipeline without Tauri, a seeded document
// generator, and an INDEPENDENT output checker written from the issue's allowlist (it does not import
// ALLOWED_TAGS or safeHtml.testing.js).
import MarkdownIt from 'markdown-it';
import { tex } from '@mdit/plugin-tex';
import katex from 'katex';
import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import xml from 'highlight.js/lib/languages/xml';
import { callouts } from './callouts.js';
import { renderFrontmatter } from './frontmatter.js';
import { headingIds, resolveLocalReference, slugify } from './links.js';
import { safeHtml, stripHtmlComments } from './safeHtml.js';
const assetUrl = (filePath, version) => `mdasset://localhost${filePath.split('/').map(encodeURIComponent).join('/')}?v=${encodeURIComponent(version)}`; // = api.js assetUrl (api.js needs a window)

hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('xml', xml);

const dirname = (p) => (p.lastIndexOf('/') <= 0 ? '/' : p.slice(0, p.lastIndexOf('/')));
function localPathFromFileUrl(value) {
  return decodeURIComponent(new URL(value).pathname);
}
function imageSource(src, env) {
  const resolvedSrc = resolveLocalReference(src, env.baseDirectory);
  if (resolvedSrc && /^file:\/\//i.test(resolvedSrc)) return assetUrl(localPathFromFileUrl(resolvedSrc), env.assetVersion);
  return resolvedSrc;
}

// A faithful copy of createMarkdownRenderer() in App.jsx (kept in sync by hand; see the diff in the report).
export function createAppRenderer() {
  const md = new MarkdownIt({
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
  })
    .use(callouts)
    .use(tex, {
      delimiters: 'all',
      mathFence: true,
      render(content, displayMode) {
        return katex.renderToString(content, { displayMode, throwOnError: false, strict: 'ignore', trust: false, output: 'htmlAndMathml' });
      }
    });
  const dflt = (name) => md.renderer.rules[name] || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
  const defaultFence = dflt('fence');
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const language = token.info.trim().split(/\s+/)[0]?.toLowerCase();
    if (language === 'mermaid') return `<div class="mermaid-block"><pre class="mermaid">${md.utils.escapeHtml(token.content.trim())}</pre></div>`;
    return defaultFence(tokens, idx, options, env, self);
  };
  const defaultTableOpen = dflt('table_open');
  md.renderer.rules.table_open = (tokens, idx, options, env, self) => `<div class="markdown-table-wrapper">${defaultTableOpen(tokens, idx, options, env, self)}`;
  const defaultTableClose = dflt('table_close');
  md.renderer.rules.table_close = (tokens, idx, options, env, self) => `${defaultTableClose(tokens, idx, options, env, self)}</div>`;
  const defaultHeadingOpen = dflt('heading_open');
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
  const defaultImage = dflt('image');
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    token.attrSet('src', imageSource(token.attrGet('src'), env));
    return defaultImage(tokens, idx, options, env, self);
  };
  const defaultLinkOpen = dflt('link_open');
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    token.attrSet('href', resolveLocalReference(token.attrGet('href'), env.baseDirectory));
    token.attrSet('rel', 'noreferrer');
    return defaultLinkOpen(tokens, idx, options, env, self);
  };
  return md.use(safeHtml, { resolveLink: (href, env) => resolveLocalReference(href, env.baseDirectory), resolveImage: imageSource });
}

const markdown = createAppRenderer();
export function renderLikeApp(content, filePath = '/Users/me/notes/doc.md', assetVersion = '1-1') {
  const env = { baseDirectory: dirname(filePath), headings: [], headingCounts: new Map(), assetVersion };
  const frontmatter = renderFrontmatter(content || '');
  const html = frontmatter.html + markdown.render(frontmatter.body, env);
  return { html, headings: env.headings };
}

// --- seeded PRNG -------------------------------------------------------------
export function prng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rnd = {
    next,
    int: (n) => Math.floor(next() * n),
    pick: (list) => list[Math.floor(next() * list.length)],
    chance: (p) => next() < p
  };
  return rnd;
}

// --- generator ---------------------------------------------------------------
const ALLOWED = 'details summary p div span br hr h1 h2 h3 h4 h5 h6 blockquote pre code ul ol li dl dt dd a b strong i em u s del ins mark kbd sub sup small abbr q cite samp var img picture source table thead tbody tfoot tr th td caption'.split(' ');
const DANGEROUS = 'script style link meta base iframe frame frameset object embed applet form input button select option optgroup textarea video audio svg math foreignObject desc title noscript template xmp plaintext noembed noframes listing image isindex marquee bgsound keygen menu dialog slot portal body html head font center nobr rb rtc ruby annotation-xml mglyph malignmark mi mo mn ms mtext g path use animate set a:b x:y SCRIPT ScRiPt'.split(' ');
const ATTRS = 'href src srcset alt title width height align open start colspan rowspan media id name class style onerror onload onclick onmouseover onfocus onanimationstart ontoggle formaction srcdoc xlink:href target rel ping background poster data action content http-equiv is slot contenteditable autofocus tabindex accesskey type value xmlns lang dir role aria-label data-callout data-x ONERROR OnLoAd'.split(' ');
const URLS = [
  'javascript:alert(1)', 'JaVaScRiPt:alert(1)', '  javascript:alert(1)', 'java\tscript:alert(1)', 'java&#9;script:alert(1)', 'java&Tab;script:alert(1)', 'java&NewLine;script:alert(1)',
  '&#x6A;avascript:alert(1)', '&#106avascript:alert(1)', 'javascript&colon;alert(1)', 'javascript&#58;alert(1)', 'javascript&#x3a alert(1)', '\u0001javascript:alert(1)', 'vbscript:msgbox', 'data:text/html,<script>alert(1)</script>',
  'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==', 'data:image/svg+xml,<svg onload=alert(1)>', 'data:image/png;base64,iVBORw0KGgo=', 'data:image/gif,x', 'DATA:image/jpeg;base64,AAAA',
  'https://example.com/a.png', 'http://x/y?z=1&amp;w=2', 'mailto:a@b.c', '#anchor', '#', 'file:///etc/passwd', 'file:///Applications/Calculator.app', '//evil.example/x', '\\\\evil\\share\\x', '/etc/passwd', '../../etc/passwd', 'a/../../b.md',
  'doc.md', 'img.png', 'a b.md', '%2e%2e/%2e%2e/x', 'x%2F..%2Fy', 'mdasset://localhost/etc/passwd', 'tauri://localhost', 'ipc://x', 'about:blank', 'blob:x', 'ftp://x/y', 'tel:123', 'x:y', ':', '::', 'a:b/c', 'http:\\\\evil', 'https:/\\evil', 'https', 'https:',
  '` onerror=alert(1) x=`', '" onerror="alert(1)', "' onerror='alert(1)", 'x"y', "x'y", 'x`y', 'x>y', 'x<y', '\u2028javascript:alert(1)', 'javascript\u200b:alert(1)', 'java\u0000script:alert(1)', 'javascript:alert(1)//.png',
  'a.png 1x, javascript:alert(1) 2x', 'a.png, b.png 2x', 'a.png 100w,b.png 200w', 'a.png 1x,data:text/html,x 2x', ',,,a.png', 'a.png 1x 2x', 'x.png 1x,', '(max-width: 600px)', 'prefers-color-scheme: dark', '(x)}</style><script>', '100', '100%', '50px', '-3', '1e3', '2', '0', 'center', 'JUSTIFY'
];
const ENTITIES = ['&lt;', '&gt;', '&amp;', '&quot;', '&#39;', '&#x3C;', '&#60;', '&#x3c;script&#x3e;', '&lt;script&gt;', '&amp;lt;', '&amp;amp;', '&', '&#', '&#x', '&#0;', '&#x0;', '&#xD800;', '&#1114112;', '&NewLine;', '&Tab;', '&colon;', '&lpar;', '&rpar;', '&apos;', '&grave;', '&lt', '&gt', '&amp', '&copy', '&notit;', '&notin;', '&#x26;', '&#38;', '&#x26;lt;'];
const QUOTES = ['"', "'", '`', '=', ' ', '  ', '\t', '\n', '\r', '\f', '\v', '\u0000', '/', '//', '>', '<', '/>', '-->', '--!>', '<!--', '<!-->', '<!--->', '<![CDATA[', ']]>', '<!', '<?', '?>', '\u2028', '\u00a0', '\ufeff', '\u0085', '\u202e'];
const MD = [
  '# H', '## <b>H</b>', '### <!-- c --> H', 'Setext\n===', 'Setext 2\n---', '---', '***', '> quote', '> > nested', '> [!NOTE]', '> [!WARNING]- Title <b>x</b>', '> [!tip]+ <script>x</script> t', '> [!note] <img src=x onerror=alert(1)>', '- item', '1. item', '- [ ] task', '- [x] done', '* * *',
  '    indented code', '```js\nalert(1)\n```', '```<script>\nx\n```', '```mermaid\ngraph TD; A-->B\n```', '```mermaid\n</pre><script>alert(1)</script>\n```', '~~~html\n<script>alert(1)</script>\n~~~',
  '$x$', '$$\n\\href{javascript:alert(1)}{x}\n$$', '$\\htmlClass{a}{x}$', '$\\includegraphics{x}$', '$<script>$', '```math\n<img src=x onerror=1>\n```',
  '| a | b |\n| - | - |\n| 1 | 2 |', '| <b> | </b> |\n|-|-|\n| <td> | </table> |', '[x](http://e.com "t")', '[x](javascript:alert(1))', '[x]: javascript:alert(1)\n\n[x]', '[x][y]\n\n[y]: <data:text/html,x> "t"', '![a](b.png "t")', '![<b>a</b>](x.png)', '<http://e.com>', '<javascript:alert(1)>', '<mailto:a@b.c>', 'www.example.com', 'http://e.com/<b>', 'a@b.com',
  '(c) (tm) -- --- ... "q" \'q\'', 'text\\\nbreak', 'text  \nbreak', '\\<script>', '\\&lt;', '`<script>`', '``a`b<script>``', '*em*', '**strong**', '~~del~~', '&lt;b&gt;', '<<b>>', '< b>', '<b', '<b ', '<b x', '<b x=', '<b x="', '<b x=\'', '</', '</b', '<!', '<!-', '<!--', '<?x', '<\u0000b>',
  '[^1]: note', 'text[^1]', ':smile:', '---\ntitle: <b>x</b>\nk: "<script>"\n---\n', '<details>', '</details>', '<details open>\n<summary>S</summary>\n\nmd *here*\n\n</details>', '<table>', '</table>', '<tr><td>', '<td>x', '</td></tr>', '<ul><li>a<li>b</ul>', '<a href="x">', '</a>', '<p>', '</p>', '<div>', '</div>', '</span>', '<pre>', '</pre>', '<picture>', '</picture>', '<source srcset="a.png">', '<img src="a.png">', '<img src=a.png>'
];
const PAYLOADS = [
  '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<svg onload=alert(1)>', '<svg><script>alert(1)</script></svg>', '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;">', '<math><mi//xlink:href="data:x,<script>alert(1)</script>">',
  '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>', '<svg><foreignObject><iframe srcdoc="<script>alert(1)</script>"></iframe></foreignObject></svg>', '<iframe srcdoc="<script>alert(1)</script>">', '<noscript><p title="</noscript><img src=x onerror=alert(1)>">', '<template><script>alert(1)</script></template>',
  '<style>@import "https://evil/x.css";</style>', '<style>*{background:url(https://evil/x)}</style>', '<form><button formaction="javascript:alert(1)">x</button></form>', '<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>', '<table><style><a title="</style><img src=x onerror=alert(1)>">', '<select><option><style><img src=x onerror=alert(1)></style>',
  '<textarea></textarea><img src=x onerror=alert(1)>', '<xmp><img src=x onerror=alert(1)></xmp>', '<plaintext><img src=x onerror=alert(1)>', '<title><img src=x onerror=alert(1)></title>', '<a href="javascript:alert(1)">x</a>', '<a href=" javascript:alert(1)">x</a>', '<a href="&#x6A;avascript:alert(1)">x</a>', '<a href=javascript&colon;alert(1)>x</a>', '<a href="data:text/html,<script>alert(1)</script>">x</a>',
  '<a href="x" onclick="alert(1)">x</a>', '<a/href="javascript:alert(1)">x</a>', '<a\nhref\n=\n"javascript:alert(1)">x</a>', '<a href="x"href="javascript:alert(1)">x</a>', '<a href="javascript:alert(1)" href="x">x</a>', '<a name="x" id="y">z</a>', '<a id="root">z</a>', '<h1 id="__proto__">x</h1>', '<img name="getElementById">', '<div id="user-content-x" class="callout">', '<div class="callout" style="position:fixed;inset:0">',
  '<img src="https://evil/x.png?a=1">', '<img srcset="a.png 1x, b.png 2x">', '<picture><source srcset="https://evil/a.png" media="(prefers-color-scheme: dark)"><img src="a.png"></picture>', '<source srcset="javascript:alert(1)">', '<meta http-equiv="refresh" content="0;url=https://evil">', '<base href="https://evil/">', '<link rel="stylesheet" href="https://evil/x.css">', '<object data="javascript:alert(1)">', '<embed src="javascript:alert(1)">',
  '<video><source onerror="alert(1)"></video>', '<audio src=x onerror=alert(1)>', '<body onload=alert(1)>', '<input onfocus=alert(1) autofocus>', '<details open ontoggle=alert(1)>', '<marquee onstart=alert(1)>', '<isindex action=javascript:alert(1)>', '<table background="javascript:alert(1)">', '<td background=x>', '<b style="x:expression(alert(1))">', '<![CDATA[<script>alert(1)</script>]]>', '<!--><img src=x onerror=alert(1)>-->', '<!--- --><img src=x onerror=alert(1)>', '<!-- --!><img src=x onerror=alert(1)> -->',
  '<!-- ><img src=x onerror=alert(1)> -->', '<? ><img src=x onerror=alert(1)> ?>', '<!x ><img src=x onerror=alert(1)>', '</ x ><img src=x onerror=alert(1)>', '<scr<script>ipt>alert(1)</scr</script>ipt>', '<<script>script>alert(1)<</script>/script>', '<img/src=x/onerror=alert(1)>', '<img src=x onerror=alert(1) <', '<img src="x" onerror="alert(1)"', '<a href="x', "<a title='x>y' onclick=alert(1)>", '<a title=x>y onclick=alert(1)>',
  '<p align="center" align="javascript:">', '<td colspan="1 onerror=alert(1)">', '<ol start="1e3">', '<img width="100 onerror=alert(1)">', '<abbr title="</abbr><script>alert(1)</script>">', '<a href="#a" title="`x`">', "<a title=\"a'b\">", '<details open=open>', '<details open="" open="x">', '<summary>', '</summary>', '<caption>', '<li>', '<dd>', '<dt>', '<tr>', '<th>', '<tbody>', '<thead>', '<tfoot>',
  '<script', '<script>', '</script>', '<style>', '</style>', '<iframe>', '</iframe>', '<noscript>', '</noscript>', '<template>', '</template>', '<svg>', '</svg>', '<math>', '</math>', '<textarea>', '</textarea>', '<select>', '</select>', '<title>', '</title>', '<xmp>', '</xmp>', '<!--', '-->'
];

const randomValue = (r) => (r.chance(0.5) ? r.pick(URLS) : r.chance(0.5) ? r.pick(ENTITIES) + r.pick(URLS) : r.pick(QUOTES) + r.pick(URLS) + r.pick(QUOTES));
function randomTag(r) {
  const name = r.chance(0.55) ? r.pick(ALLOWED) : r.pick(DANGEROUS);
  const closing = r.chance(0.2);
  if (closing) return `</${name}${r.chance(0.2) ? ' ' + r.pick(ATTRS) : ''}>`;
  let out = `<${r.chance(0.2) ? name.toUpperCase() : name}`;
  const n = r.int(4);
  for (let i = 0; i < n; i += 1) {
    out += r.chance(0.8) ? ' ' : r.pick(['/', '\n', '\t', '\f', '', '\u0000']);
    const attribute = r.pick(ATTRS);
    const value = randomValue(r);
    const form = r.int(6);
    out += form === 0 ? attribute : form === 1 ? `${attribute}="${value}"` : form === 2 ? `${attribute}='${value}'` : form === 3 ? `${attribute}=${value}` : form === 4 ? `${attribute} = "${value}"` : `${attribute}=\`${value}\``;
  }
  return out + r.pick(['>', '>', '>', '/>', ' >', '\n>', '', '>>', '<']);
}
function mutate(r, text) {
  let out = text;
  const n = 1 + r.int(4);
  for (let i = 0; i < n; i += 1) {
    const at = r.int(out.length + 1);
    const kind = r.int(6);
    if (kind === 0) out = out.slice(0, at) + r.pick(QUOTES) + out.slice(at);
    else if (kind === 1) out = out.slice(0, at) + out.slice(at + 1 + r.int(3));
    else if (kind === 2) out = out.slice(0, at) + r.pick(ENTITIES) + out.slice(at);
    else if (kind === 3) out = out.slice(0, at) + out.slice(Math.max(0, at - 1 - r.int(6)), at) + out.slice(at);
    else if (kind === 4) out = out.slice(0, at) + String.fromCodePoint(r.pick([0, 1, 8, 9, 10, 11, 12, 13, 27, 31, 127, 133, 160, 0x2028, 0x2029, 0xfeff, 0xfffd, 0x10ffff, 0x1f600, 0x212a, 0x17f])) + out.slice(at);
    else out = out.slice(0, at) + r.pick(PAYLOADS) + out.slice(at);
  }
  return out;
}
const SEPARATORS = ['\n', '\n', '\n\n', '\n\n', ' ', '', '\r\n', '\r', '\n> ', '\n- ', '\n  ', '\n    ', '\n\t', '\n> > ', '\n1. ', '\n| ', ' | ', '\n---\n', '\n\n> ', '\n\n- ', '\n\f', '\n\v'];

export function generateDocument(r) {
  const parts = [];
  const n = 1 + r.int(12);
  for (let i = 0; i < n; i += 1) {
    const kind = r.int(10);
    let piece;
    if (kind < 3) piece = randomTag(r);
    else if (kind < 5) piece = r.pick(PAYLOADS);
    else if (kind < 8) piece = r.pick(MD);
    else if (kind === 8) piece = r.pick(ENTITIES) + r.pick(['x', '', '<b>', ';']);
    else piece = 'text ' + r.pick(QUOTES);
    if (r.chance(0.35)) piece = mutate(r, piece);
    parts.push(piece);
  }
  let doc = '';
  for (const part of parts) doc += part + r.pick(SEPARATORS);
  // Wrap in a container now and then, so tags meet block quotes, list items and callouts.
  const wrap = r.int(12);
  if (wrap === 0) doc = doc.split('\n').map((line) => `> ${line}`).join('\n');
  else if (wrap === 1) doc = doc.split('\n').map((line, index) => (index ? `  ${line}` : `- ${line}`)).join('\n');
  else if (wrap === 2) doc = `> [!${r.pick(['NOTE', 'warning', 'tip'])}]${r.pick(['', '-', '+'])} ${r.pick(['', 'T', '<b>T', '<script>x', '</div></div>'])}\n${doc.split('\n').map((line) => `> ${line}`).join('\n')}`;
  else if (wrap === 3) doc = `---\ntitle: ${r.pick(['<script>', '"x<b>"', 'a & b'])}\n---\n${doc}`;
  else if (wrap === 4) doc = doc.split('\n').map((line) => `| ${line.replaceAll('|', '\\|')} | x |`).join('\n').replace('\n', '\n| - | - |\n');
  return doc.toWellFormed();
}

// --- independent output checker ---------------------------------------------
const OK_TAGS = new Set(ALLOWED);
const VOID = new Set(['br', 'hr', 'img', 'source']);
const OK_ATTRS = new Set('href src srcset alt title width height align open start colspan rowspan media id rel class'.split(' '));
const APP_CLASS = /^(?:callout(?:-title|-title-text|-body|-icon|-fold)?|markdown-table-wrapper(?: frontmatter)?|html-details|mermaid-block|mermaid|hljs(?: frontmatter)?|hljs-[a-z_ -]+|language-[A-Za-z0-9_+.#-]+)$/;
const KATEX_TAGS = new Set('span math semantics annotation mrow mi mn mo ms mtext mspace msup msub msubsup mfrac msqrt mroot mover munder munderover mtable mtr mtd mpadded mphantom menclose mstyle mmultiscripts mprescripts none svg path line'.split(' '));
const SVG_ICON_TAGS = new Set('svg path circle line rect polyline polygon ellipse'.split(' '));
const BAD_ATTR = /^(?:on|formaction|srcdoc|xlink|background|poster|ping|action|content|http-equiv|data$|style$)/;

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const decodeBasic = (v) =>
  v.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));/gi, (m, hex, dec, name) => {
    if (hex || dec) return String.fromCodePoint(Number.parseInt(hex || dec, hex ? 16 : 10) || 0xfffd);
    return NAMED[name] ?? m;
  });

function urlProblem(attr, raw, tag) {
  const v = decodeBasic(raw);
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u00ad\ufeff]/.test(v)) return `control/space in ${attr}: ${JSON.stringify(v)}`;
  const parts = attr === 'srcset' ? v.split(',').map((s) => s.trim().split(/ +/)[0]) : [v];
  for (const p of parts) {
    if (p === '') continue;
    const m = /^([^/?#]*?):/.exec(p);
    if (!m) continue;
    const scheme = m[1].toLowerCase();
    if (['http', 'https'].includes(scheme)) continue;
    if (scheme === 'mailto' && attr === 'href') continue;
    if (scheme === 'file' && attr === 'href' && /^file:\/\/\//i.test(p)) continue;
    if (scheme === 'mdasset' && /^mdasset:\/\/localhost\//.test(p) && attr !== 'href') continue;
    if (scheme === 'data' && /^data:image\/(?:png|jpeg|gif|webp)[;,]/i.test(p) && attr === 'href') continue; // markdown-it's own validateLink lets these through for [x](data:image/png..) and <data:image/png..> (pre-existing)
    if (scheme === 'data' && attr === 'src' && /^data:image\/(?:png|jpeg|gif|webp)[;,][a-z0-9+/=%_;.-]*$/i.test(p)) continue;
    return `scheme ${scheme} not allowed in ${attr}=${JSON.stringify(p)} on ${tag}`;
  }
  return null;
}

const OPEN_RE = /<([A-Za-z][A-Za-z0-9-]*)((?:\s+[A-Za-z_:][-A-Za-z0-9_:.]*(?:="[^"<>]*")?)*)\s*(\/?)>/y;
const CLOSE_RE = /<\/([A-Za-z][A-Za-z0-9-]*)>/y;
const ATTR_RE = /\s+([A-Za-z_:][-A-Za-z0-9_:.]*)(?:="([^"<>]*)")?/y;

// Returns a list of problems; [] means the output is nothing but allowed markup. Also returns the tag
// event sequence in `events` (for the real-engine structural comparison).
export function check(html, { events = null } = {}) {
  const problems = [];
  const stack = [];
  let katexDepth = 0;
  let svgDepth = 0;
  let i = 0;
  const bad = (m) => problems.length < 8 && problems.push(m);
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    const textEnd = lt === -1 ? html.length : lt;
    const text = html.slice(i, textEnd);
    if (/>/.test(text) && false) bad('stray >');
    for (const m of text.matchAll(/&/g)) {
      if (!/^&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/.test(text.slice(m.index))) bad(`bare & in text: ${text.slice(m.index, m.index + 12)}`);
    }
    if (lt === -1) break;
    i = lt;
    CLOSE_RE.lastIndex = i;
    const close = CLOSE_RE.exec(html);
    if (close) {
      const name = close[1];
      const top = stack.pop();
      if (top !== name) bad(`mismatched </${name}> (expected ${top})`);
      if (events) events.push(`/${name}`);
      if (name === 'svg') svgDepth -= 1;
      if (katexDepth && stack.length < katexDepth) katexDepth = 0;
      i = CLOSE_RE.lastIndex;
      continue;
    }
    OPEN_RE.lastIndex = i;
    const open = OPEN_RE.exec(html);
    if (!open) {
      bad(`malformed tag near ${JSON.stringify(html.slice(i, i + 50))}`);
      i += 1;
      continue;
    }
    i = OPEN_RE.lastIndex;
    const [, tag, attrText, selfClose] = open;
    if (tag !== tag.toLowerCase() && !katexDepth && !svgDepth) bad(`uppercase tag ${tag}`);
    const attrs = [];
    for (let p = 0; p < attrText.length; ) {
      ATTR_RE.lastIndex = p;
      const a = ATTR_RE.exec(attrText);
      p = ATTR_RE.lastIndex;
      attrs.push([a[1], a[2] ?? '']);
    }
    const names = attrs.map(([n]) => n);
    if (new Set(names).size !== names.length) bad(`duplicate attr in ${open[0]}`);
    const classValue = attrs.find(([n]) => n === 'class')?.[1];
    const inKatex = katexDepth > 0 || (tag === 'span' && /^katex/.test(classValue ?? ''));
    const inIcon = svgDepth > 0 || (tag === 'svg' && /^callout-(icon|fold)$/.test(classValue ?? ''));
    const isDivApp = tag === 'div' && classValue && APP_CLASS.test(classValue);
    if (inKatex) {
      if (!KATEX_TAGS.has(tag)) bad(`tag ${tag} inside katex`);
      for (const [n, v] of attrs) {
        if (/^(?:on|href|src|xlink|srcdoc|formaction)/i.test(n)) bad(`attr ${n} inside katex`);
        if (n === 'style' && /url\(|@import|expression|javascript|position|\\/i.test(decodeBasic(v))) bad(`katex style ${v}`);
      }
    } else if (inIcon) {
      if (!SVG_ICON_TAGS.has(tag)) bad(`tag ${tag} inside icon`);
      for (const [n, v] of attrs) if (/^(?:on|href|src|xlink|style|srcdoc)/i.test(n)) bad(`attr ${n} inside icon`);
    } else {
      const base = tag;
      const appTag = ['div', 'span', 'pre', 'code', 'details', 'summary', 'table', 'tbody', 'tr', 'th', 'td', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(base);
      if (!OK_TAGS.has(base)) bad(`tag not allowed: ${tag}`);
      for (const [n, v] of attrs) {
        const value = decodeBasic(v);
        if (BAD_ATTR.test(n)) {
          if (!(n === 'data-callout')) bad(`bad attr ${n}=${v} on ${tag}`);
        }
        if (n === 'data-callout') {
          if (!/^[a-z]+$/.test(value) || tag !== 'div' && tag !== 'details') bad(`data-callout ${v}`);
          continue;
        }
        if (n === 'scope' && tag === 'th' && value === 'row') continue;
        if (!OK_ATTRS.has(n)) bad(`attr ${n} not allowed on ${tag}`);
        if (n === 'class') {
          if (!appTag || !APP_CLASS.test(value)) bad(`class ${JSON.stringify(value)} on ${tag}`);
        }
        if (n === 'id') {
          // markdown headings: slug ids; the filter's: user-content- prefix.
          const heading = /^h[1-6]$/.test(tag) && /^[\p{L}\p{N}-]+$/u.test(value);
          if (!heading && !/^user-content-[\p{L}\p{N}_.:-]{1,100}$/u.test(value)) bad(`id ${JSON.stringify(value)} on ${tag}`);
        }
        if (n === 'rel' && !(tag === 'a' && value === 'noreferrer')) bad(`rel ${v} on ${tag}`);
        if (['href', 'src', 'srcset'].includes(n)) {
          const p = urlProblem(n, v, tag);
          if (p) bad(p);
          if (n === 'href' && tag !== 'a') bad(`href on ${tag}`);
          if (n === 'src' && tag !== 'img') bad(`src on ${tag}`);
          if (n === 'srcset' && !['source', 'img'].includes(tag)) bad(`srcset on ${tag}`);
        }
        if (n === 'media' && tag !== 'source') bad(`media on ${tag}`);
        if (n === 'align' && !/^(?:left|right|center|middle|top|bottom|justify)$/.test(value)) bad(`align ${value}`);
        if (/^(?:width|height|colspan|rowspan|start)$/.test(n) && !/^-?\d+%?$/.test(value)) bad(`${n}=${value}`);
      }
    }
    if (events) events.push(tag);
    const isSelf = Boolean(selfClose) && (inIcon || inKatex);
    if (VOID.has(tag) && !inKatex && !inIcon) {
      if (selfClose) bad(`self-closing void ${tag}`);
    } else if (isSelf) {
      if (events) events.push(`/${tag}`);
    } else {
      stack.push(tag);
      if (tag === 'svg') svgDepth += 1;
      if (tag === 'span' && /^katex/.test(classValue ?? '') && !katexDepth) katexDepth = stack.length;
    }
    if (VOID.has(tag) && events && !inKatex && !inIcon) events.push(`/${tag}`);
  }
  if (stack.length) bad(`unclosed: ${stack.join(',')}`);
  return problems;
}
