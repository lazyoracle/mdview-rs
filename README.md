# MDView

MDView is a fast, lightweight Markdown viewer for macOS, with light editing. It is a Rust + [Tauri](https://tauri.app) fork of [mdviewer](https://github.com/dainakai/mdviewer) by dainakai, with the same features. Instead of bundling Chromium, it uses the WebKit engine built into macOS.

| | mdviewer (Electron) | MDView (Tauri) |
| --- | --- | --- |
| App bundle | 280 MB | 5.3 MB (3.6 MB DMG) |
| Memory, one document open (all processes) | ~231 MB | ~125 MB |

Measured on Apple Silicon, macOS 27, with `docs/examples/analysis-notes.md` open. Memory is the physical footprint reported by `footprint`.

![Screenshot](docs/screenshot.png)

## Features

- Open Markdown files from Finder ("Open With", double-click, drag onto the window or Dock icon) or from the command line
- Multiple tabs with split panes, with draggable dividers for the sidebar and between the panes
- Drag tabs along the tab bar to rearrange them (the bar scrolls when you hold a tab near its ends), or between split panes; split tabs left or right from the tab context menu
- Opening a file that is already open reuses its tab
- Back and forward in each pane (⌘[ and ⌘], the ← → buttons, or mouse side buttons), across documents and in-page links
- Links to other Markdown files open in the current tab; ⌘-click opens a new tab
- Hovering a link shows its destination in the status bar
- Automatic refresh when files change on disk, including atomic saves by editors
- Simple edit mode with save/revert
- LaTeX math (KaTeX), Mermaid diagrams, syntax highlighting
- YAML frontmatter shown as a table at the top of the document
- Task lists (`- [x]`, shown as read-only checkboxes), footnotes (`[^1]`, with ↩ links back that work with back and forward) and emoji shortcodes (`:tada:`)
- Callouts, both GitHub alerts (`> [!NOTE]`) and Obsidian callouts (`> [!tip]- Custom title`, foldable and nestable)
- A safe subset of raw HTML, since documents are not trusted: `<!-- comments -->` are hidden, and `<details>`/`<summary>`, `<kbd>`, `<sub>`/`<sup>`, `<mark>`, `<br>`, `<a>`, `<img>`/`<picture>`, tables, lists, headings and a few more text tags render (relative links and images work as in Markdown). Scripts, styles, frames, forms, SVG/MathML, event handlers, `class`/`style`, and `javascript:` or `data:` links never do
- Light/dark mode toggle, with six theme colours (green, blue, purple, rose, orange, graphite)
- Zoom with ⌘+/⌘−/⌘0, Ctrl+scroll, or trackpad pinch
- Outline (collapsible), recent files (remove one with its ×), find in page with highlighted matches, print, and paginated A4 PDF export (named after the file, titled from the document, no author)
- Checks for new versions on GitHub Releases at startup and from the Help menu, with per-version skip
- CSS overrides from `~/.config/mdviewer/user.css` (same path as mdviewer)
- Imports mdviewer's settings (zoom, theme, recent files) on first launch

## Install

Download `MDView_<version>_aarch64.dmg` from [Releases](https://github.com/lazyoracle/mdview-rs/releases) and drag **MDView** into Applications.

Builds are ad-hoc signed, not notarized. The first time, right-click MDView in Applications and choose **Open**, or run:

```bash
xattr -dr com.apple.quarantine /Applications/MDView.app
```

To make MDView the default app for Markdown: in Finder, select a `.md` file, choose **Get Info → Open with → MDView**, then click **Change All…**.

### Command line

```bash
/Applications/MDView.app/Contents/MacOS/mdview-rs README.md docs/*.md
# or
open -a MDView README.md
```

If MDView is already running, the files open in the existing window.

## Develop

Requirements: macOS 13+, Xcode Command Line Tools, Rust (stable), Node.js 20+.

```bash
npm install
npm run dev          # Vite + Tauri with hot reload
npm run check        # JS unit tests, web build, clippy (warnings are errors), Rust unit tests
npm run test:visual  # release binary: screenshots, A4 PDF, functional smoke test
npm run build        # MDView.app + DMG in src-tauri/target/release/bundle/
```

`npm run test:visual` writes `light.png`, `dark.png` and `print-a4.pdf` to `tmp/visual-test/`. It also checks find, live reload, split view and tab dragging, and exits non-zero on failure.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the app is put together.

## Differences from mdviewer

- **macOS only** (Apple Silicon and Intel builds from source; releases are Apple Silicon).
- **Updates**: MDView checks GitHub Releases and opens the download page; it doesn't replace itself in place. Self-replacing installs would need notarized, signed update artifacts.
- **Menu zoom** (⌘+/⌘−/⌘0) changes the document zoom that is saved in settings, instead of a separate page-zoom level.
- **Additions**: File → Export PDF… (⇧⌘E), Close Window (⇧⌘W), trackpad pinch zoom, and a standard macOS app menu (About, Services, Hide).
- **Links to executables** (`.app`, `.command`, scripts) in a document are revealed in Finder instead of launched.

## License

MIT. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md) for upstream attribution and third-party notices.
