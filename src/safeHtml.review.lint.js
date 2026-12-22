// REVIEW: a small model of the HTML parser's tree-construction rules that can make an end tag in
// our (balanced) output close a different element than the one the filter meant. It reports a
// problem when the parser would silently close elements the output still considers open, or when an
// end tag would pop more than its own element. Only the parts that matter for ALLOWED_TAGS and the
// app's own markup are modelled. Validated against WebKit (see the report).
const BLOCKS_CLOSING_P = new Set('address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer header hgroup main menu nav ol p search section summary ul h1 h2 h3 h4 h5 h6 pre listing form li dd dt table hr'.split(' '));
const VOID = new Set(['br', 'hr', 'img', 'source', 'input', 'meta', 'link', 'path', 'circle', 'line', 'rect', 'polyline', 'polygon', 'ellipse']);
const SPECIAL = new Set('address applet area article aside base basefont bgsound blockquote body br button caption center col colgroup dd details dir div dl dt embed fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html iframe img input li link listing main marquee menu meta nav noembed noframes noscript object ol p param plaintext pre script search section select source style summary table tbody td template textarea tfoot th thead title tr track ul wbr xmp'.split(' '));
const SCOPE = new Set(['applet', 'caption', 'html', 'table', 'td', 'th', 'marquee', 'object', 'template']);
const TABLE_MODE = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr']);
const CELL_MODE = new Set(['td', 'th', 'caption']);
const HEADING = /^h[1-6]$/;
const TAG = /<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:\s+[A-Za-z_:][-A-Za-z0-9_:.]*(?:="[^"<>]*")?)*)\s*(\/?)>/y;

export function parserProblems(html) {
  const problems = [];
  const stack = [];
  const inScope = (pred, extra = () => false) => {
    for (let k = stack.length - 1; k >= 0; k -= 1) {
      if (pred(stack[k])) return k;
      if (SCOPE.has(stack[k]) || extra(stack[k])) return -1;
    }
    return -1;
  };
  let svg = 0;
  for (let i = html.indexOf('<'); i !== -1; i = html.indexOf('<', i + 1)) {
    TAG.lastIndex = i;
    const m = TAG.exec(html);
    if (!m) continue;
    const closing = m[1] === '/';
    const name = m[2].toLowerCase();
    if (svg && name !== 'svg') continue;
    if (name === 'svg') {
      if (closing) svg = 0; else if (!m[4]) svg = 1;
      continue;
    }
    if (!closing) {
      if (BLOCKS_CLOSING_P.has(name)) {
        const p = inScope((t) => t === 'p', (t) => t === 'button');
        if (p !== -1) stack.length = p;
      }
      if (HEADING.test(name) && HEADING.test(stack.at(-1) ?? '')) stack.pop();
      if (name === 'li' || name === 'dd' || name === 'dt') {
        const same = name === 'li' ? ['li'] : ['dd', 'dt'];
        for (let k = stack.length - 1; k >= 0; k -= 1) {
          if (same.includes(stack[k])) { problems.push(`<${name}> closes an open <${stack[k]}> implicitly`); stack.length = k; break; }
          if (SPECIAL.has(stack[k]) && !['address', 'div', 'p'].includes(stack[k])) break;
        }
      }
      if (name === 'table') {
        // The insertion mode is a table mode while the nearest table-ish ancestor is not a cell or caption.
        for (let k = stack.length - 1; k >= 0; k -= 1) {
          if (CELL_MODE.has(stack[k])) break;
          if (TABLE_MODE.has(stack[k])) {
            problems.push('<table> inside a table\'s own structure closes that table');
            stack.length = stack.lastIndexOf('table');
            break;
          }
        }
      }
      if (!VOID.has(name) && !m[4]) stack.push(name);
    } else {
      let target;
      if (HEADING.test(name)) target = inScope((t) => HEADING.test(t));
      else if (name === 'p') target = inScope((t) => t === 'p', (t) => t === 'button');
      else if (name === 'li') target = inScope((t) => t === 'li', (t) => t === 'ul' || t === 'ol');
      else target = inScope((t) => t === name);
      if (target === -1) continue; // ignored (or an empty <p> for </p>)
      if (target !== stack.length - 1) {
        const dropped = stack.slice(target + 1);
        // Popping only inline elements (a, b, span, picture...) is cosmetic; popping a block (div, li, details...) is not.
        if (dropped.some((t) => SPECIAL.has(t))) problems.push(`</${name}> pops ${dropped.join(',')} with it`);
      }
      if (HEADING.test(name) && stack[target] !== name) problems.push(`</${name}> closes <${stack[target]}>`);
      stack.length = target;
    }
  }
  return problems;
}
