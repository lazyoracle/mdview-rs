// For tests only: checks that HTML is nothing but allowed tags with allowed
// attributes. It is deliberately strict about syntax (double-quoted values, no
// stray `<`), because the filter's output is rebuilt from scratch.
import { ALLOWED_TAGS } from './safeHtml.js';

const TAG = /<(\/?)([A-Za-z][A-Za-z0-9]*)((?: [A-Za-z][A-Za-z:-]*(?:="[^"<>]*")?)*)(\/?)>/y;
const ATTRIBUTE = / ([A-Za-z][A-Za-z:-]*)(?:="([^"]*)")?/y;
const OWN_CLASSES = ['markdown-table-wrapper', 'html-details'];
const URL_ATTRIBUTES = ['href', 'src', 'srcset'];
const SAFE_URL = /^(?:(?:https?|mailto|file|mdasset):|data:image\/(?:png|jpeg|jpg|gif|webp)[;,]|[^:]*$)/i;

const decode = (value) =>
  value.replace(/&(quot|amp|lt|gt|#39|#96);/g, (_, name) => ({ quot: '"', amp: '&', lt: '<', gt: '>', '#39': "'", '#96': '`' })[name]);

// `appTags` are tags the app itself generates in the document under test
// (callout icons, say, and their classes and data attributes); they get the same bans on events and style.
export function inspectOutput(html, { appTags = [], appClasses = [], appAttributes = [] } = {}) {
  const problems = [];
  for (let i = html.indexOf('<'); i !== -1; i = html.indexOf('<', i + 1)) {
    TAG.lastIndex = i;
    const match = TAG.exec(html);
    if (!match) {
      problems.push(`stray "<" at ${i}: ${html.slice(i, i + 40)}`);
      continue;
    }
    const [, closing, rawName, attributes, selfClosing] = match;
    const name = rawName.toLowerCase();
    const spec = ALLOWED_TAGS[name];
    if (name !== rawName) problems.push(`tag name not lowercase: ${rawName}`);
    if (!spec && !appTags.includes(name)) problems.push(`tag not allowed: ${name}`);
    if (selfClosing && spec) problems.push(`self-closing allowed tag: ${match[0]}`);
    if (closing) {
      if (attributes) problems.push(`end tag with attributes: ${match[0]}`);
      continue;
    }
    const seen = new Set();
    for (let position = 0; position < attributes.length; ) {
      ATTRIBUTE.lastIndex = position;
      const attribute = ATTRIBUTE.exec(attributes);
      position = ATTRIBUTE.lastIndex;
      const attributeName = attribute[1].toLowerCase();
      const value = decode(attribute[2] ?? '');
      if (seen.has(attributeName)) problems.push(`duplicate attribute ${attributeName} in ${match[0]}`);
      seen.add(attributeName);
      if (/^on/.test(attributeName) || attributeName === 'style' || attributeName === 'srcdoc' || /formaction|xlink/.test(attributeName)) {
        problems.push(`attribute not allowed: ${attributeName} in ${match[0]}`);
      }
      if (URL_ATTRIBUTES.includes(attributeName)) {
        const urls = attributeName === 'srcset' ? value.split(',').map((part) => part.trim().split(/\s+/)[0]) : [value];
        for (const url of urls) {
          if (!SAFE_URL.test(url) || /[\u0000-\u0020\u007f]/.test(url.replace(/ /g, ''))) problems.push(`url not allowed: ${url}`);
        }
      }
      if (!spec || appAttributes.includes(attributeName)) continue;
      const allowed = [...spec.attrs, 'id', 'class', 'rel'];
      if (!allowed.includes(attributeName)) problems.push(`attribute ${attributeName} not allowed on ${name}`);
      if (attributeName === 'id' && !value.startsWith('user-content-')) problems.push(`id without prefix: ${value}`);
      if (attributeName === 'class' && ![...OWN_CLASSES, ...appClasses].includes(value)) problems.push(`class not allowed: ${value}`);
      if (attributeName === 'rel' && name !== 'a') problems.push(`rel on ${name}`);
    }
  }
  return problems;
}
