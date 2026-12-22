# Architecture

MDView has two halves: a **web renderer** (`src/`) running in WKWebView and a **Rust backend** (`src-tauri/`) built on Tauri 2. The renderer is mdviewer's React app with as few changes as possible, so upstream fixes can be ported easily. The backend replaces Electron's `main.cjs` and `preload.cjs`.

```
src/
  App.jsx        mdviewer UI: tabs, panes, outline, editor, markdown-it/KaTeX/Mermaid rendering
  api.js         window.mdviewer-compatible bridge → Tauri commands/events
  safeHtml.js    the safe subset of raw HTML (markdown-it plugin: a tag-level filter)
  taskLists.js   - [ ] / - [x] → read-only checkboxes (markdown-it plugin)
  footnotes.js   [^1] footnotes: markdown-it-footnote for parsing, our own markup and ids
  emoji.js       :tada: shortcodes (markdown-it-emoji, full table, no text emoticons)
  callouts.js    > [!NOTE] block quotes → callouts (markdown-it plugin); callout-icons.js has their SVGs
  frontmatter.js YAML frontmatter → table, before markdown-it runs
  accents.js     theme colour presets (styles.css takes its hue from them)
  usePaneNavigation.js  per-pane back/forward and scroll restoring
  history.js     back/forward history rules
  layout.js      split-pane sizing rules and saved-number parsing
  links.js       hrefs → file paths and heading ids
  find.js        find-in-page (CSS Custom Highlight API)
  visualTest.js  visual + functional test driver (MDVIEWER_VISUAL_TEST_DIR)
src-tauri/src/
  main.rs            builder, plugins, run-loop events (Finder open, Dock reopen, quit)
  state.rs           AppState, window creation, navigation policy, file-open queueing
  commands.rs        #[tauri::command]s used by api.js; update-check flow
  menu.rs            menu bar
  files.rs           path resolution, Markdown detection, document I/O
  settings.rs        settings.json (same format as mdviewer; legacy import)
  watcher.rs         notify/FSEvents watcher on parent directories + debounce
  asset_protocol.rs  mdasset:// image protocol
  macos.rs           objc2 code: PDF export, print, snapshots, pasteboard
  pdf.rs             reads and blanks the Title/Author strings of a PDF's Info dictionary
  updates.rs         GitHub Releases check (via /usr/bin/curl)
```

## Bridge

`api.js` exposes the same functions as mdviewer's preload (`readFile`, `watchFiles`, `onOpenFiles`, …), so `App.jsx` barely changed. Backend events (`files:open`, `file:changed`, `menu:*`) are subscribed once when the module loads. Payloads that arrive before React registers a handler are buffered, which avoids start-up races. `rendererReady()` returns the queued launch files.

Commands that show dialogs or wait on AppKit callbacks are `async`: blocking dialog calls must not run on the main thread. `with_wkwebview` (in `commands.rs`) runs a closure on the main thread with the native `WKWebView`. The closure sends its result through a oneshot channel, possibly from a later AppKit callback.

## Decisions and gotchas

- **The visual test has its own webview storage** (`profile_identifier`, macOS 14+), so its saved layout (localStorage) can't mix with `npm run dev`'s.
- **Tab-drag edge scrolling** moves by elapsed time (`scrollDistance` in `tabOrder.js`), not by counting timer ticks: WebKit throttles timers in a covered window to about one a second, which made a tick-counted scroll crawl. A long pause is capped so it never becomes a jump.
- **Code block colours** are the `--hl-*` variables in `styles.css` (light and dark sets, light again in `@media print`), not a highlight.js stylesheet: the stock `github.css` is light-only and left dark text on the dark block. The light set is github.css's own colours, kept as they were, so a few are under 4.5:1 (`highlight.test.js` holds light to 3:1 and dark to 4.5:1).
- **Raw HTML** is a small allowlist (`ALLOWED_TAGS` in `safeHtml.js`, the one place that lists it), because MDView opens files it did not write. `html: true` makes markdown-it hand raw HTML over in `html_block` and `html_inline` tokens, in fragments: a tag and its end tag are usually in different tokens, so a DOM sanitiser (DOMPurify is only in `node_modules` as Mermaid's dependency) cannot work on one fragment at a time, and sanitising the whole page would mean allow-listing everything the app writes itself (KaTeX's MathML and styles, callout SVGs, `hljs-` spans). Instead a **tag-level filter** scans each fragment, rebuilds every allowed tag from its name and validated attributes, and escapes all text, so nothing the document wrote is ever copied into the output: it is safe by construction, and a tag that is not listed, an attribute that is not listed or a URL that fails the check is dropped. The tokens are filtered when they are rendered (wrapping `renderer.render`, so after every other plugin and also for `renderInline`, which callout titles use), and only tokens that markdown-it's own `html_block`/`html_inline` rules produced (they are marked at parse time) are filtered; HTML that the app's own plugins make (task-list checkboxes, say) passes through, and an unfiltered document token is escaped as text. Rules that are easy to break: URLs have entities decoded and control and invisible characters removed BEFORE the scheme is read, and only `http`, `https`, `mailto`, relative paths and `#` pass (`data:` only for png, jpeg, gif and webp images), then they are resolved like Markdown's (`resolveLocalReference`, `mdasset://` with the asset version); `id`/`name` become `id="user-content-…"` (like GitHub), so a document cannot clobber the app's ids, and `findHeading` in `usePaneNavigation.js` also looks for that prefix; no `class`, `style`, `target` or event attributes are ever written. Balance is kept by a stack that lives for one render: a stray end tag is dropped, tags still open when a Markdown container (block quote, list item, paragraph, callout) closes are closed there, so a stray `</div>` cannot close the callout or table wrappers, and what is left open ends at the end of the document. Disallowed tags are dropped and their text kept, except `script`, `style`, `iframe`, `object`, `svg`, `math` and similar, whose content is dropped until the end tag (or the end of the container), but only when an end tag for them exists later in the document's HTML: before filtering, `unclosedOpeners` pairs openers with end tags (comments do not count), and a dropping tag nothing closes is shown as escaped text, as GitHub does, so a typo such as a lone `<select>` cannot hide the rest of the file. Comments (also `<!-- -->` with tags inside, conditional comments, CDATA) are removed whole, also from outline text (`stripHtmlComments`). A raw `<table>` is wrapped in `.markdown-table-wrapper` and `<details>` gets `.html-details`, styled like a foldable callout; a closed `<details>` prints closed, like a closed callout. Raw `<h2>` is not part of the outline. The Content-Security-Policy (`script-src 'self'`) stays as a second layer and is not loosened. `safeHtml.testing.js` holds the strict output checker the tests use, and the XSS corpus is in `safeHtml.test.js`.
- **Task lists, footnotes and emoji.** The task-list plugin is our own (the ISC `markdown-it-task-lists` has not been updated since 2022, and it is about 70 lines). Its checkbox tokens are app-generated token types with their own render rules, not `html_inline`, so they do not depend on how raw HTML is handled. The checkboxes are drawn by `styles.css` (`appearance: none`): the system's disabled checkbox is too faint, and the check needs a colour that suits each theme and the print stylesheet. Footnotes use `markdown-it-footnote` for parsing (nested blocks, labels, repeat references) and replace its markup in `footnotes.js`: ids are `fn:<n>` and `fnref:<n>[:<k>]`, numbered by first reference. `slugify` removes colons, so they can never equal a heading id. The ids are the same in both panes when one file is open twice, so `usePaneNavigation.js` looks them up inside one pane's article (`findHeading`, which now also matches `li.footnote-item` and `sup.footnote-ref`); a link to one is an ordinary `#` link, so it is a history step like a heading link. A definition with no reference is turned back into a paragraph of text by `footnote_orphans`, because the library drops it. Emoji use the library's `full` table (about 50 kB, 15 kB gzipped; the `light` table has no `:tada:` or `:+1:`) with its emoticon shortcuts turned off.
- **Navigation history** is recorded by watching which document each pane shows, so new ways of changing tabs don't need to report it.
- **Don't add `content-visibility: auto` to the preview.** Off-screen blocks then have no real height, and smooth scrolls to a heading miss by thousands of pixels in long documents. It does make layout of very large files about twice as fast.
- **Restoring a scroll position** re-applies it for a short while, because images and diagrams finish loading late.
- **Mermaid in print** is drawn by Mermaid, so the print stylesheet cannot recolour it. `diagrams.js` `withLightDiagrams` wraps every `api.print()`/`api.printPdf()` call (toolbar and menu): in dark mode it redraws the diagrams with Mermaid's light theme, runs the native print/export, then redraws them in the app theme in a `finally` (so Cancel and failures restore them). The source is kept in `data-source` (set before the first draw, because Mermaid replaces it with the SVG). It is done in the renderer around the commands, not in `beforeprint`/`afterprint`: those do fire in WKWebView for the native `NSPrintOperation` (tested), but a listener cannot make the print wait for Mermaid's asynchronous redraw. Mermaid's `initialize` is global, so each pass sets its own theme first.
- **Preview HTML** is memoised. React 19 rewrites `innerHTML` whenever the `dangerouslySetInnerHTML` object changes, which discards rendered Mermaid diagrams.
- **Local images** are rewritten to `mdasset://localhost/<path>?v=<version>`. The protocol serves only image types, with `Cache-Control: no-store`. The version changes on every render, so Refresh always shows the current file. This replaces mdviewer's read-bytes-over-IPC-into-blob approach.
- **File drops vs tab dragging.** On macOS, Tauri's file-drop handler claims *every* AppKit drag session in the webview, including HTML5 drags inside the page. It is kept so Finder drops arrive with real paths (`WindowEvent::DragDrop`), and tab dragging was rewritten with pointer events (`beginTabDrag` in App.jsx). Don't reintroduce HTML5 `draggable` tabs.
- **PDF export** uses `WKWebView.printOperationWithPrintInfo` with `NSPrintSaveJob` + `NSPrintJobSavingURL`, run with `runOperationModalForWindow` (the synchronous `runOperation` produces blank pages). Paper is A4 with zero NSPrintInfo margins, so the stylesheet's `@page` margins apply, like Electron's `preferCSSPageSize`. The print view's frame must be set to the webview's bounds. `WKPreferences.shouldPrintBackgrounds` (macOS 13.3+) matches `printBackground: true`. NSPrintOperation doesn't retain its delegate, so `macos.rs` keeps delegates alive in a thread-local until they fire.
- **PDF name, title and author.** Both come from the renderer (`documentTitle.js`) and reach AppKit as the print job's title (`NSPrintOperation.jobTitle`): WebKit's PDF writer takes the Title from the job title, not from `document.title` (checked by exporting with the two set differently), so the window's own title is never touched. The Title is the frontmatter `title:` if it is non-empty, else the first level-1 heading as plain text (markdown-it's inline tokens, so a `#` in a code block is not a heading), else the file name without its Markdown extension. Export PDF suggests `<file name>.pdf` in the save panel and passes the Title. The Print panel names a PDF saved from it after the job title too, and cannot show a different Title, so there the job title is the file name without extension: the file is `notes.pdf` and its Title is `notes`, not the heading. The app cannot edit a file the Print panel's own PDF service saves, so that path keeps whatever Author the system writes. For Export PDF the app writes the file itself and then blanks any `/Author` string in place (`pdf.rs`: same length, padded with spaces, so the cross-reference table stays valid); the system writer did not write an Author for that path when we measured, so this is a safeguard. The visual test reads Title and Author back from exported files (`visual_test_pdf_info`).
- **Finder can deliver "open documents" before `setup` runs** when it launches the app with a file. `open_files` queues paths in `EARLY_OPEN` until `AppState` exists. Calling `app.state()` there used to abort the app.
- **Window lifecycle**: closing the window keeps the app running (macOS convention). Clicking the Dock icon or opening a file recreates the window. Only Quit (`app.exit(0)`) exits.
- **Find**: Electron's `findInPage` has no WebKit equivalent. `find.js` walks rendered text nodes (skipping KaTeX's hidden MathML) and paints matches with `CSS.highlights`. In edit mode it searches the textarea instead.
- **Watcher**: parent directories are watched non-recursively, and event paths are compared both canonically and non-canonically (`/var` vs `/private/var`, symlinked documents). This catches editors' atomic saves.
- **Visual test snapshots**: the webview extends under the title bar (full-size content view). WebKit insets the page, so snapshots are cropped to `contentLayoutRect`.
- **DMG builds** need `CI=true`. Otherwise `bundle_dmg.sh` scripts Finder over AppleEvents, which fails in non-interactive sessions.
- **Updates**: see README. Moving to `tauri-plugin-updater` would need a signing key pair and notarized release artifacts.

## Porting upstream changes

1. `git diff <last-synced-commit>..<new> -- src/ main.cjs preload.cjs` in mdviewer (last synced commit is in NOTICE.md).
2. Apply `src/` changes directly. New preload APIs go in `api.js` plus a command in `commands.rs`. New `main.cjs` behaviour goes in the matching Rust module.
3. Update the synced commit in NOTICE.md and run `npm run check && npm run test:visual`.

## Release

1. Bump `version` in `package.json` (Tauri reads it) and `src-tauri/Cargo.toml`, and add a CHANGELOG section.
2. Push a `v<version>` tag. `.github/workflows/release.yml` builds the DMG and publishes a GitHub release with notes from CHANGELOG.md (`scripts/release-notes.mjs`).
