// Emoji shortcodes (:tada:) from markdown-it-emoji's full GitHub-style table.
// Text emoticons such as ":)" are switched off by giving it no shortcuts.
import { full } from 'markdown-it-emoji';

export function emoji(md) {
  md.use(full, { shortcuts: {} });
}
