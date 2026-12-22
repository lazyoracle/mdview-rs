// A markdown-it plugin: every block of the rendered view carries the source lines it
// came from, `data-line` (first) and `data-line-end` (one past the last), counted from
// the top of the file. The view and the editor use them to show the same place when
// they swap (see scrollSync.js).
//
// `env.lineOffset` is how many lines were taken off the top before rendering
// (frontmatter), so the numbers are those of the whole file.
//
// Only tokens markdown-it itself produced are stamped. Raw HTML from the document
// goes through safeHtml.js, which writes no `data-` attributes, so a document cannot
// claim to be somewhere else.

const NOT_STAMPED = new Set(['inline', 'html_block']);
const BY_RULE = ['fence', 'code_block'];

export function sourceLines(md) {
  const attributes = (token, env) => {
    const offset = env?.lineOffset ?? 0;
    return `data-line="${token.map[0] + offset}" data-line-end="${token.map[1] + offset}"`;
  };

  md.core.ruler.push('source_lines', (state) => {
    const offset = state.env?.lineOffset ?? 0;
    for (const token of state.tokens) {
      // Code is rendered to a finished string, and markdown-it moves a token's
      // attributes onto the <code> inside: stamp those on the outside, below.
      if (!token.map || token.nesting < 0 || NOT_STAMPED.has(token.type) || BY_RULE.includes(token.type)) continue;
      token.attrSet('data-line', String(token.map[0] + offset));
      token.attrSet('data-line-end', String(token.map[1] + offset));
    }
    return true;
  });

  for (const name of BY_RULE) {
    const rule = md.renderer.rules[name];
    if (!rule) continue;
    md.renderer.rules[name] = (tokens, idx, options, env, self) => {
      const html = rule(tokens, idx, options, env, self);
      const token = tokens[idx];
      return token.map ? html.replace(/^<(\w+)/, `<$1 ${attributes(token, env)}`) : html;
    };
  }
}

// How many lines of `content` come before `body`, the part of it that is rendered
// as Markdown (what is left once frontmatter is taken off the top).
export function linesBefore(content, body) {
  const taken = content.slice(0, content.length - body.length);
  return (taken.match(/\n/g) ?? []).length;
}
