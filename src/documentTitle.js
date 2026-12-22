// The title and file name a PDF gets from its Markdown document.
import MarkdownIt from 'markdown-it';
import { frontmatterTitle, renderFrontmatter } from './frontmatter.js';

const plain = new MarkdownIt();

const MARKDOWN_EXTENSION = /\.(md|markdown|mdown|mkd|mkdn)$/i;

function baseName(fileName) {
  const clean = String(fileName ?? '').replace(/\/$/, '');
  return clean.slice(clean.lastIndexOf('/') + 1);
}

// Text of an inline token without its formatting: emphasis and links keep their
// words, code keeps its text, images give their alt text.
function inlineText(token) {
  return (token.children ?? [])
    .map((child) => {
      if (child.type === 'text' || child.type === 'code_inline') return child.content;
      if (child.type === 'image') return child.content;
      if (child.type === 'softbreak' || child.type === 'hardbreak') return ' ';
      return '';
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function firstHeading(content) {
  const tokens = plain.parse(renderFrontmatter(content).body, {});
  const index = tokens.findIndex((token) => token.type === 'heading_open' && token.tag === 'h1');
  return index < 0 ? '' : inlineText(tokens[index + 1]);
}

// The frontmatter `title:`, else the first `# heading` as plain text, else the
// file name without its Markdown extension.
export function documentTitle(content, fileName) {
  const text = content ?? '';
  return frontmatterTitle(text) || firstHeading(text) || baseName(fileName).replace(MARKDOWN_EXTENSION, '');
}

// `notes.md` -> `notes.pdf`
export function pdfFileName(fileName) {
  const name = baseName(fileName).replace(/\.[^.]+$/, '');
  return `${name || 'markdown'}.pdf`;
}

// Options for `api.printPdf`: where to save, and the Title the PDF carries.
export function pdfExportOptions(doc) {
  return { defaultPath: pdfFileName(doc.name), title: documentTitle(doc.content, doc.name) };
}

// Options for `api.print`. The Print panel names a PDF saved from it after the
// print job, and a PDF's Title is the job's title too, so there the file name
// wins over the heading.
export function printOptions(doc) {
  return doc ? { title: pdfFileName(doc.name).slice(0, -'.pdf'.length) } : undefined;
}
