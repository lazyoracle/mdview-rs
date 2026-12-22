// Task lists: "- [ ] todo" and "- [x] done" become read-only checkboxes.
// The checkbox sits inside a <label> with the item's first paragraph, so
// screen readers announce the text and the state together.

const MARKER = /^\[([ xX])\][ \t]+/;

const LIST_OPEN = new Set(['bullet_list_open', 'ordered_list_open']);

export function taskLists(md) {
  // Runs after inline parsing, when the marker is the start of a text token.
  md.core.ruler.after('inline', 'task_lists', (state) => {
    const { tokens } = state;
    for (let i = 0; i + 2 < tokens.length; i += 1) {
      const [item, paragraph, inline] = [tokens[i], tokens[i + 1], tokens[i + 2]];
      if (item.type !== 'list_item_open' || paragraph.type !== 'paragraph_open' || inline.type !== 'inline') continue;

      const children = inline.children ?? [];
      const first = children[0];
      const match = first?.type === 'text' ? MARKER.exec(first.content) : null;
      if (!match || (first.content.length === match[0].length && children.length === 1)) continue;

      first.content = first.content.slice(match[0].length);
      if (!first.content) children.shift();
      inline.content = inline.content.slice(match[0].length);

      const open = new state.Token('task_checkbox_open', 'label', 1);
      open.meta = { checked: match[1] !== ' ' };
      children.unshift(open);
      children.push(new state.Token('task_checkbox_close', 'label', -1));

      item.attrJoin('class', 'task-list-item');
      for (let j = i - 1; j >= 0; j -= 1) {
        if (LIST_OPEN.has(tokens[j].type) && tokens[j].level === item.level - 1) {
          if (!tokens[j].attrGet('class')) tokens[j].attrSet('class', 'contains-task-list');
          break;
        }
      }
    }
  });

  // These are app-generated, so they don't go through html_inline.
  md.renderer.rules.task_checkbox_open = (tokens, idx) => {
    const checked = tokens[idx].meta.checked ? ' checked' : '';
    return `<label class="task-label"><input class="task-checkbox" type="checkbox" disabled${checked}>`;
  };
  md.renderer.rules.task_checkbox_close = () => '</label>';
}
