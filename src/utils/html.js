const ALLOWED_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'br', 'hr',
  'ul', 'ol', 'li',
  'strong', 'b', 'em', 'i', 'u', 's', 'mark', 'small', 'sub', 'sup',
  'blockquote', 'pre', 'code',
  'a', 'img',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'figure', 'figcaption',
  'div', 'span', 'section', 'article',
]);

const VOID_TAGS = new Set(['br', 'hr', 'img']);
const DROP_TAGS = new Set(['script', 'iframe', 'form', 'object', 'embed', 'style', 'link', 'meta', 'base', 'textarea', 'input', 'button', 'select', 'option']);

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeUrl(value, { allowDataImage = false } = {}) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.startsWith('#') || raw.startsWith('/') || raw.startsWith('./') || raw.startsWith('../')) return raw;
  try {
    const url = new URL(raw);
    const protocol = url.protocol.toLowerCase();
    if (['http:', 'https:', 'mailto:', 'tel:'].includes(protocol)) return raw;
    if (allowDataImage && protocol === 'data:' && /^data:image\/(png|jpeg|jpg|gif|webp);/i.test(raw)) return raw;
  } catch {
    return '';
  }
  return '';
}

function sanitizeAttributes(tag, attrsRaw) {
  const attrs = [];
  const attrRegex = /([a-zA-Z_:][a-zA-Z0-9_:\-.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = attrRegex.exec(attrsRaw)) !== null) {
    const name = match[1].toLowerCase();
    const value = (match[2] ?? match[3] ?? match[4] ?? '').trim();
    if (!name) continue;
    if (name.startsWith('on')) continue; // event handler
    if (name === 'style') continue; // keep it simple/safe
    if (name === 'srcdoc') continue;
    if (['id', 'class', 'title', 'alt', 'loading', 'width', 'height', 'target', 'rel'].includes(name)) {
      if (name === 'target') {
        if (value === '_blank') attrs.push('target="_blank"');
        continue;
      }
      if (name === 'rel') {
        const safeRel = value
          .split(/\s+/)
          .filter((v) => ['noopener', 'noreferrer', 'nofollow', 'ugc'].includes(v.toLowerCase()));
        if (safeRel.length) attrs.push(`rel="${escapeHtml(safeRel.join(' '))}"`);
        continue;
      }
      attrs.push(`${name}="${escapeHtml(value)}"`);
      continue;
    }
    if (name === 'href' && tag === 'a') {
      const safe = sanitizeUrl(value);
      if (safe) attrs.push(`href="${escapeHtml(safe)}"`);
      continue;
    }
    if (name === 'src' && tag === 'img') {
      const safe = sanitizeUrl(value, { allowDataImage: false });
      if (safe) attrs.push(`src="${escapeHtml(safe)}"`);
      continue;
    }
  }

  if (tag === 'a') {
    const hasRel = attrs.some((a) => a.startsWith('rel="'));
    const isBlank = attrs.some((a) => a === 'target="_blank"');
    if (isBlank && !hasRel) attrs.push('rel="noopener noreferrer"');
  }
  if (tag === 'img') {
    const hasAlt = attrs.some((a) => a.startsWith('alt="'));
    if (!hasAlt) attrs.push('alt=""');
    attrs.push('loading="lazy"');
  }
  return attrs.length ? ' ' + attrs.join(' ') : '';
}

export function sanitizeArticleHtml(input) {
  if (typeof input !== 'string') return '';
  let html = input.replace(/\r\n/g, '\n').trim();
  if (!html) return '';

  // Remove comments
  html = html.replace(/<!--[\s\S]*?-->/g, '');

  // Remove dangerous paired tags and their content
  for (const tag of DROP_TAGS) {
    const re = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi');
    html = html.replace(re, '');
    const self = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    html = html.replace(self, '');
  }

  // Process remaining tags
  html = html.replace(/<\s*(\/)?\s*([a-zA-Z0-9]+)([^>]*)>/g, (full, slash, tagName, attrsRaw) => {
    const tag = tagName.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) {
      // Drop unknown tag but keep inner text by returning empty string
      return '';
    }
    const isClosing = Boolean(slash);
    if (isClosing) {
      if (VOID_TAGS.has(tag)) return '';
      return `</${tag}>`;
    }
    if (VOID_TAGS.has(tag)) {
      return `<${tag}${sanitizeAttributes(tag, attrsRaw || '')} />`;
    }
    return `<${tag}${sanitizeAttributes(tag, attrsRaw || '')}>`;
  });

  // Decode/neutralize stray angle brackets that may remain from malformed input
  // (any remaining '<' not forming a tag was already handled; this is a light pass)
  html = html.replace(/<\s*(?=[^a-zA-Z\/!])/g, '&lt;');

  // Trim excessive blank lines
  html = html.replace(/\n{3,}/g, '\n\n').trim();
  return html;
}

export function htmlToPlainText(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h1|h2|h3|h4|h5|h6|li|blockquote|tr|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+\n/g, '\n')
    .replace(/\n\s+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
