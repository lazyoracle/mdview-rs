# Notices

## Origin

MDView (mdview-rs) is a fork and Rust + Tauri port of **mdviewer** by dainakai:
<https://github.com/dainakai/mdviewer>, MIT License, Copyright (c) 2026 dainakai.
The port starts from upstream commit `3a91d3cd58a8a476b158aa97adb6566666891c1a` (v0.1.10).

Files taken from mdviewer, then modified for this port:

| File | Changes |
| --- | --- |
| `src/App.jsx` | Uses the Tauri bridge in `src/api.js`. Loads local images through `mdasset://`. Images load immediately, so PDF export includes them. Tab dragging uses pointer events. Panes have back/forward history, and links open in the current tab. Adds menu zoom, PDF and pinch handlers. MDView branding. |
| `src/styles.css` | Adds styles for tab dragging, find highlights, printed backgrounds and theme colour presets. |
| `index.html`, `vite.config.mjs` | The CSP moved to `tauri.conf.json`; new title. |
| `docs/examples/*.md` | Test fixtures, unchanged except for frontmatter added to `visual-test.md`. |
| `docs/screenshot.png` | Retaken from MDView. |
| `scripts/release-notes.mjs` | Unchanged. |
| `scripts/visual-test.mjs` | Rewritten to drive the Tauri binary. |
| `CHANGELOG.md` | Upstream history kept; MDView entries added on top. |

The Rust backend (`src-tauri/`) reimplements mdviewer's Electron main process (`main.cjs`) and preload bridge (`preload.cjs`).

## Third-party software

The app bundle contains the following JavaScript libraries:

| Package | License |
| --- | --- |
| react, react-dom | MIT |
| markdown-it | MIT |
| markdown-it-footnote, markdown-it-emoji | MIT |
| @mdit/plugin-tex | MIT |
| KaTeX (including its fonts) | MIT |
| mermaid (and its bundled dependencies, e.g. cytoscape, d3, dagre) | MIT / BSD-3-Clause / ISC |
| highlight.js | BSD-3-Clause |
| yaml | ISC |
| lucide-react | ISC |
| @tauri-apps/api | Apache-2.0 OR MIT |

Rust crates are statically linked; run `cargo metadata` in `src-tauri/` for the full list. They are permissively licensed (MIT, Apache-2.0, BSD, ISC, Zlib, Unicode-3.0, CC0). The exception is a handful of MPL-2.0 crates, which are used unmodified; their source is available from crates.io. Main crates: tauri, wry, tao (Apache-2.0 OR MIT), objc2 family (MIT), notify (CC0-1.0 / MIT OR Apache-2.0), serde (MIT OR Apache-2.0).

The full license texts ship inside each package in `node_modules/` and in the cargo registry.
