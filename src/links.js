// Turning hrefs from rendered Markdown into file paths and heading ids.

function normalizePath(filePath) {
  const parts = [];
  for (const part of filePath.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return `/${parts.join('/')}`;
}

function fileUrlFromPath(filePath) {
  return `file://${filePath.split('/').map(encodeURIComponent).join('/')}`;
}

// markdown-it percent-encodes hrefs; a stray % that isn't an escape stays as is.
function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function resolveLocalReference(rawHref, baseDirectory) {
  if (!rawHref || /^(https?:|mailto:|data:|#)/i.test(rawHref)) return rawHref;
  if (/^file:\/\//i.test(rawHref)) return rawHref;
  const [withoutHash, hash = ''] = rawHref.split('#');
  const [withoutQuery, query = ''] = withoutHash.split('?');
  const path = decode(withoutQuery);
  const resolvedPath = path.startsWith('/') ? normalizePath(path) : normalizePath(`${baseDirectory}/${path}`);
  const querySuffix = query ? `?${query}` : '';
  const hashSuffix = hash ? `#${hash}` : '';
  return `${fileUrlFromPath(resolvedPath)}${querySuffix}${hashSuffix}`;
}

export function parseFileUrl(value) {
  const [location, fragment = ''] = value.replace(/^file:\/\//i, '').split('#');
  return { path: decode(location.split('?')[0]), fragment };
}

// What to show for a link under the pointer: web addresses and in-page links as
// written, links to local files as the path (and section) they open.
export function linkLabel(href) {
  if (!href) return '';
  if (!/^file:\/\//i.test(href)) return href;
  const { path, fragment } = parseFileUrl(href);
  return fragment ? `${path}#${fragment}` : path;
}

// Ids written in a document's own HTML (id="x", <a name="x">) get this prefix, so
// a document cannot take over an id the app uses itself.
export const ANCHOR_PREFIX = 'user-content-';

export function slugify(value) {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || 'heading';
}

// Heading ids a link's #fragment may mean: the id itself, or the heading's text.
export function headingIds(fragment) {
  if (!fragment) return [];
  const id = decode(fragment);
  return [...new Set([id, slugify(id)])];
}
