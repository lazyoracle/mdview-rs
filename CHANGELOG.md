# Changelog

## v0.6.0 - 2026-12-23

### Added

- A safe subset of raw HTML in documents: `<!-- comments -->` are no longer shown, and `<details>`, `<kbd>`, `<sub>`, `<sup>`, `<mark>`, `<br>`, links, `<img>` and `<picture>` (relative paths work as in Markdown), tables, lists and the other common text tags render instead of appearing as literal text. Scripts, styles, frames, forms, SVG, event handlers and `javascript:` links are never rendered. A tag like that which is never closed (a stray `<select>` on a line of its own) is shown as text instead of hiding the rest of the file.
- Task lists (`- [ ]` and `- [x]`) are shown as read-only checkboxes, footnotes (`[^1]` and `[^1]: text`) as superscript links with a Footnotes section at the end and ↩ links back (each jump is a step in the pane's back/forward history), and emoji shortcodes such as `:tada:` as emoji, but not inside code.
- Tabs can be dragged along their tab bar to rearrange them, with a marker showing where the tab will land. When there are more tabs than fit, the bar scrolls as you hold the tab near either end.
- Hovering a link (or tabbing to it) shows where it goes in the status bar: the address of a web link, the `#section` of an in-page link, or the full path of a link to another file.

### Fixed

- Switching between the view and the editor keeps your place, in both directions: the editor opens at the line you were reading, and View opens at the part of the document you were editing, instead of both jumping to the top.
- An exported PDF carries its document's details: its Title is the frontmatter `title:`, else the first `#` heading as plain text, else the file name without `.md` (it was always "MDView"), the Author is left blank, and the Print panel's "Save as PDF" suggests the Markdown file's name instead of `MDView.pdf`.
- Syntax-highlighted code blocks are readable in dark mode: plain code and every highlight colour were dark on the dark block, and now use GitHub's dark colours, in every theme colour. Light mode and PDF export look as before.
- Inline code is readable in a PDF exported from dark mode: it printed dark text on a dark background.
- Mermaid diagrams in a PDF exported or printed from dark mode now use the light theme, like the rest of the page, instead of dark boxes with pale lines. The diagrams on screen go back to dark afterwards, also if you cancel.

## v0.5.0 - 2026-12-19

### Added

- The divider between the two document panes can be dragged (or moved with the arrow keys, double-clicked to even out). Its position is remembered.
- The Outline section of the sidebar can be collapsed, and stays collapsed next time.
- A × appears when hovering a recent file, to remove it from the list.

### Fixed

- A first launch no longer starts with the narrowest sidebar: with no saved width it now uses the intended default.
- In a narrow pane the toolbar buttons wrap below the file name instead of being clipped.

## v0.4.0 - 2026-12-19

### Added

- Callouts: GitHub alerts (`> [!NOTE]`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`) and Obsidian callouts, with their other types and aliases, custom titles, `+` and `-` folding, and nesting.

### Fixed

- Table text now wraps within the page width instead of scrolling sideways. As on GitHub, a table only scrolls when its whole words can't fit, and long links and code break instead of forcing a scroll.

## v0.3.0 - 2026-12-18

### Added

- A Theme Colour button in the toolbar, with six presets that recolour the interface in both light and dark mode.
- Back and forward navigation in each pane, with ← → buttons, ⌘[ and ⌘], and mouse side buttons. Scroll positions are restored, closed files reopen, and deleted files are skipped.

### Changed

- A link to another Markdown file now opens in the current tab. ⌘-click opens a new tab, and a tab with unsaved edits is never replaced.

### Fixed

- Links to a section of another file now scroll to that section.
- In-page and outline links now land on their heading in long documents with code blocks or images, instead of stopping well short. Very large documents take longer to lay out and zoom.
- In split view, in-page and outline links no longer scroll the other pane.
- Links and images with spaces or accented characters in their file names now work.
- Mermaid diagrams no longer disappear when the interface updates, for example when opening a menu.

## v0.2.1 - 2026-12-17

### Added

- YAML frontmatter is shown as a table at the top of the document instead of being rendered as Markdown.

### Fixed

- PDF export no longer leaves out images that haven't been scrolled into view.

## v0.2.0 - 2026-12-16

First MDView release: a Rust + Tauri port of mdviewer v0.1.10 for macOS. Upstream entries below cover the features this release has in common with mdviewer.

### Changed

- Replaced Electron with Tauri 2 and the system WebKit. The app bundle drops from 280 MB to 5.3 MB and memory use roughly halves.
- Paginated A4 PDF export and printing now use WebKit's native print pipeline. CSS backgrounds are printed.
- Find in page highlights every match and marks the current one.
- Local images load through the uncached `mdasset://` protocol, so they always refresh.
- Update checks open the GitHub release page instead of installing in place.
- Menu zoom (⌘+/⌘−/⌘0) controls the saved document zoom.

### Added

- File → Export PDF… (⇧⌘E), Close Window (⇧⌘W), a standard macOS app menu, and trackpad pinch zoom.
- First launch imports mdviewer's settings (zoom, theme, recent files).
- A second launch from the command line opens its files in the running instance.
- The visual test checks find, live reload after an atomic save, split view and tab dragging, in addition to producing screenshots and the PDF.

### Removed

- Linux and Windows packaging (see upstream mdviewer).

## v0.1.10 - 2026-07-11

### Added

- Added middle-click tab closing.
- Added an automated visual test fixture for light mode, dark mode, and A4 PDF output, covering tables, math, Mermaid, code, and images.

### Changed

- Improved dark-theme contrast and active-pane styling.
- Reduced PDF typography and page margins while keeping tables and other wide content within the A4 printable area.

## v0.1.9 - 2026-07-07

### Added

- Added drag and keyboard resizing for the sidebar, with the chosen width restored on restart.

## v0.1.8 - 2026-07-07

### Fixed

- Markdown tables wider than the preview pane now scroll horizontally instead of overflowing out of view.

## v0.1.7 - 2026-06-30

### Added

- Added drag-and-drop tab movement between split panes.
- Added tab context menu actions for **Split Left**, **Split Right**, moving to the other pane, and closing the tab.
- Added an in-app **Help** menu with **Check for Updates...** for environments where the native menu is hidden.
- Added update prompt support for skipping a specific available version during startup checks.
- Added Windows x64 NSIS installer packaging for GitHub Releases.

### Changed

- Manual and startup update installs now use a single confirmation before downloading, installing, and restarting.
- PDF export now defaults to the active Markdown document name, ensures a `.pdf` extension, and exports the active document content instead of the app chrome.
- Release publishing now builds Linux and Windows artifacts only; macOS is source-only until signed and notarized packages are available.

## v0.1.6 - 2026-06-30

### Fixed

- Refresh now reloads changed local images embedded in the open Markdown document, even when the Markdown text itself did not change.

## v0.1.5 - 2026-06-26

### Changed

- Re-enabled Electron hardware acceleration for smoother document scrolling.
- Removed GPU-disabling launch flags from local development and Linux desktop registration.
- Added `MDVIEWER_DISABLE_GPU=1` as an opt-out for environments with GPU driver issues.
- Reduced preview repaint work for heavy images, code blocks, and Mermaid diagrams.

## v0.1.4 - 2026-06-26

### Added

- Startup update checks for packaged builds using GitHub Releases.
- User confirmation before downloading an available update and before restarting to install it.
- Manual **Help > Check for Updates...** menu action.

### Changed

- Documented update behavior and the current macOS signing caveat.

## v0.1.3 - 2026-06-26

### Added

- Mermaid diagram rendering for fenced `mermaid` code blocks.
- README screenshot showing a real document with tabs, outline entries, LaTeX math, and a Mermaid diagram.
- Sample Markdown files used to capture the README screenshot.

### Changed

- Expanded install instructions for `.deb`, `.AppImage`, and `.dmg` packages, including what does and does not register OS file associations automatically.

## v0.1.2 - 2026-06-26

Initial public release of Markdown Viewer.

### Added

- Desktop Markdown viewer for Linux and macOS.
- File manager integration for Markdown files on Linux.
- Multiple tabs with optional split panes.
- Reuse of an existing tab when the same file is opened again.
- Automatic file refresh when open Markdown files change on disk.
- Light editing mode with save and revert actions.
- LaTeX math rendering through KaTeX.
- Light and dark mode toggle.
- Ctrl+scroll zoom and toolbar zoom controls.
- Outline, recent files, in-page search, print, and PDF export.
- CSS overrides from `~/.config/mdviewer/user.css`.

### Packaging

- Linux `.deb` and `.AppImage` packages.
- macOS `.dmg` and `.zip` packages.
- GitHub Releases publishing for installable artifacts.
