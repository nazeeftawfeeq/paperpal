/**
 * Clean semantic HTML DOM -> GitHub Flavored Markdown (GFM) converter.
 *
 * Converts Readability's sanitized article HTML into crisp Markdown for PaperPal's
 * Editorial Reader View (`/article/:id`), preserving headings, paragraphs, inline
 * emphasis, nested lists, blockquotes, fenced code blocks, GFM tables, and safe
 * `http(s)` links/images while stripping scripts, styles, forms, and unsafe URLs.
 *
 * Pure TypeScript — zero external dependencies, zero Chrome APIs.
 */

export const MAX_MARKDOWN_CHARS = 120_000;

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'SVG',
  'CANVAS',
  'FORM',
  'INPUT',
  'BUTTON',
  'SELECT',
  'TEXTAREA',
  'TEMPLATE',
  'AUDIO',
  'VIDEO',
]);

const HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);

function resolveSafeHttpUrl(raw: string | null, baseUrl?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  // Block javascript:, data:, vbscript:, file:, blob:
  if (/^(?:javascript|data|vbscript|file|blob):/i.test(trimmed)) return null;
  try {
    const resolved = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    return resolved.href;
  } catch {
    return null;
  }
}

function collapseInlineWhitespace(text: string): string {
  return text.replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ');
}

function escapeInlineCode(code: string): string {
  // Pick a backtick fence longer than any run of backticks inside `code`
  const runs = code.match(/`+/g);
  const maxRun = runs ? Math.max(...runs.map((r) => r.length)) : 0;
  const fence = '`'.repeat(maxRun + 1);
  const needsPad = code.startsWith('`') || code.endsWith('`');
  return needsPad ? `${fence} ${code} ${fence}` : `${fence}${code}${fence}`;
}

function extractCodeLanguage(el: Element): string {
  const candidates = [el.getAttribute('class') || '', el.parentElement?.getAttribute('class') || ''];
  for (const cls of candidates) {
    const match = /(?:^|\s)(?:language|lang)-([a-z0-9_+#.-]+)/i.exec(cls);
    if (match) return match[1].toLowerCase();
  }
  const dataLang = el.getAttribute('data-language') || el.getAttribute('data-lang');
  if (dataLang && /^[a-z0-9_+#.-]+$/i.test(dataLang.trim())) {
    return dataLang.trim().toLowerCase();
  }
  return '';
}

function renderCodeBlock(preEl: Element): string {
  const codeEl = preEl.querySelector('code');
  const lang = extractCodeLanguage(codeEl ?? preEl);
  const rawText = (codeEl ?? preEl).textContent ?? '';
  const body = rawText.replace(/^\n+|\n+$/g, '');
  if (!body) return '';

  const fenceRuns = body.match(/`{3,}/g);
  const maxFence = fenceRuns ? Math.max(...fenceRuns.map((r) => r.length)) : 2;
  const fence = '`'.repeat(Math.max(3, maxFence + 1));
  return `\n\n${fence}${lang}\n${body}\n${fence}\n\n`;
}

function renderTable(tableEl: Element, baseUrl?: string): string {
  const rows = Array.from(tableEl.querySelectorAll('tr'));
  if (rows.length === 0) return '';

  const matrix: string[][] = [];
  for (const row of rows) {
    const cells = Array.from(row.children).filter(
      (child) => child.tagName === 'TH' || child.tagName === 'TD'
    );
    if (cells.length === 0) continue;
    const renderedCells = cells.map((cell) =>
      renderInlineChildren(cell, baseUrl)
        .replace(/\n+/g, ' ')
        .replace(/\|/g, '\\|')
        .trim()
    );
    matrix.push(renderedCells);
  }

  if (matrix.length === 0) return '';
  const colCount = Math.max(...matrix.map((r) => r.length));
  if (colCount === 0) return '';

  const padRow = (row: string[]): string[] => {
    const copy = row.slice();
    while (copy.length < colCount) copy.push('');
    return copy;
  };

  const header = padRow(matrix[0]);
  const separator = Array(colCount).fill('---');
  const bodyRows = matrix.slice(1).map(padRow);

  const lines = [
    `| ${header.join(' | ')} |`,
    `| ${separator.join(' | ')} |`,
    ...bodyRows.map((r) => `| ${r.join(' | ')} |`),
  ];

  return `\n\n${lines.join('\n')}\n\n`;
}

function isTrackingPixel(img: Element): boolean {
  const w = Number.parseInt(img.getAttribute('width') || '', 10);
  const h = Number.parseInt(img.getAttribute('height') || '', 10);
  if ((w > 0 && w <= 2) || (h > 0 && h <= 2)) return true;
  return false;
}

function renderInlineChildren(el: Element, baseUrl?: string): string {
  let out = '';
  for (let i = 0; i < el.childNodes.length; i += 1) {
    out += renderNode(el.childNodes[i], { baseUrl, listDepth: 0, inInline: true });
  }
  return out;
}

interface RenderContext {
  baseUrl?: string;
  listDepth: number;
  inInline?: boolean;
}

function renderList(listEl: Element, ordered: boolean, ctx: RenderContext): string {
  const items = Array.from(listEl.children).filter((child) => child.tagName === 'LI');
  if (items.length === 0) return '';

  const startAttr = Number.parseInt(listEl.getAttribute('start') || '1', 10);
  const startNum = Number.isFinite(startAttr) && startAttr > 0 ? startAttr : 1;
  const indent = '  '.repeat(ctx.listDepth);

  const lines: string[] = [];
  items.forEach((li, idx) => {
    const marker = ordered ? `${startNum + idx}. ` : '- ';
    const parts: string[] = [];
    const nestedLists: string[] = [];

    for (let i = 0; i < li.childNodes.length; i += 1) {
      const child = li.childNodes[i];
      if (child.nodeType === 1) {
        const tag = (child as Element).tagName;
        if (tag === 'UL' || tag === 'OL') {
          const nested = renderList(child as Element, tag === 'OL', {
            baseUrl: ctx.baseUrl,
            listDepth: ctx.listDepth + 1,
          });
          if (nested.trim()) nestedLists.push(nested.trimEnd());
          continue;
        }
      }
      parts.push(renderNode(child, { baseUrl: ctx.baseUrl, listDepth: ctx.listDepth + 1 }));
    }

    const content = parts.join('').replace(/\n{2,}/g, '\n').trim();
    if (content) {
      const indentedContent = content
        .split('\n')
        .map((line, lineIdx) => (lineIdx === 0 ? `${indent}${marker}${line}` : `${indent}  ${line}`))
        .join('\n');
      lines.push(indentedContent);
    }
    for (const nested of nestedLists) {
      lines.push(nested.replace(/^\n+/, ''));
    }
  });

  if (lines.length === 0) return '';
  return ctx.listDepth === 0 ? `\n\n${lines.join('\n')}\n\n` : `\n${lines.join('\n')}`;
}

function renderNode(node: Node, ctx: RenderContext): string {
  // Text node
  if (node.nodeType === 3) {
    return collapseInlineWhitespace(node.nodeValue || '');
  }
  // Ignore comments / non-element nodes
  if (node.nodeType !== 1) return '';

  const el = node as Element;
  const tag = el.tagName;

  if (SKIP_TAGS.has(tag)) return '';

  if (tag === 'BR') return '  \n';
  if (tag === 'HR') return '\n\n---\n\n';

  if (HEADING_TAGS.has(tag)) {
    const level = Number.parseInt(tag[1], 10);
    const text = renderInlineChildren(el, ctx.baseUrl).replace(/\n+/g, ' ').trim();
    if (!text) return '';
    return `\n\n${'#'.repeat(level)} ${text}\n\n`;
  }

  if (tag === 'PRE') {
    return renderCodeBlock(el);
  }

  if (tag === 'CODE') {
    const code = (el.textContent || '').replace(/\r?\n/g, ' ').trim();
    if (!code) return '';
    return escapeInlineCode(code);
  }

  if (tag === 'STRONG' || tag === 'B') {
    const inner = renderInlineChildren(el, ctx.baseUrl).trim();
    return inner ? `**${inner}**` : '';
  }

  if (tag === 'EM' || tag === 'I') {
    const inner = renderInlineChildren(el, ctx.baseUrl).trim();
    return inner ? `*${inner}*` : '';
  }

  if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') {
    const inner = renderInlineChildren(el, ctx.baseUrl).trim();
    return inner ? `~~${inner}~~` : '';
  }

  if (tag === 'A') {
    const inner = renderInlineChildren(el, ctx.baseUrl).replace(/\n+/g, ' ').trim();
    const href = resolveSafeHttpUrl(el.getAttribute('href'), ctx.baseUrl);
    if (!inner) return '';
    if (!href) return inner;
    return `[${inner}](${href})`;
  }

  if (tag === 'IMG') {
    if (isTrackingPixel(el)) return '';
    const src = resolveSafeHttpUrl(
      el.getAttribute('src') || el.getAttribute('data-src'),
      ctx.baseUrl
    );
    if (!src) return '';
    const alt = (el.getAttribute('alt') || '').replace(/[\[\]\n\r]/g, ' ').trim();
    return `![${alt}](${src})`;
  }

  if (tag === 'BLOCKQUOTE') {
    const inner = Array.from(el.childNodes)
      .map((child) => renderNode(child, { baseUrl: ctx.baseUrl, listDepth: 0 }))
      .join('')
      .trim();
    if (!inner) return '';
    const quoted = inner
      .split('\n')
      .map((line) => (line.trim() ? `> ${line}` : '>'))
      .join('\n');
    return `\n\n${quoted}\n\n`;
  }

  if (tag === 'UL') return renderList(el, false, ctx);
  if (tag === 'OL') return renderList(el, true, ctx);
  if (tag === 'TABLE') return renderTable(el, ctx.baseUrl);

  if (tag === 'FIGURE') {
    const parts: string[] = [];
    for (let i = 0; i < el.childNodes.length; i += 1) {
      const rendered = renderNode(el.childNodes[i], { baseUrl: ctx.baseUrl, listDepth: 0 }).trim();
      if (rendered) parts.push(rendered);
    }
    return parts.length > 0 ? `\n\n${parts.join('\n\n')}\n\n` : '';
  }

  if (tag === 'FIGCAPTION') {
    const caption = renderInlineChildren(el, ctx.baseUrl).replace(/\n+/g, ' ').trim();
    return caption ? `*${caption}*` : '';
  }

  if (tag === 'P') {
    const inner = renderInlineChildren(el, ctx.baseUrl).trim();
    return inner ? `\n\n${inner}\n\n` : '';
  }

  // Generic block/container elements: recurse transparently
  let out = '';
  for (let i = 0; i < el.childNodes.length; i += 1) {
    out += renderNode(el.childNodes[i], ctx);
  }
  const isBlock =
    tag === 'DIV' ||
    tag === 'SECTION' ||
    tag === 'ARTICLE' ||
    tag === 'MAIN' ||
    tag === 'HEADER' ||
    tag === 'FOOTER';
  if (isBlock && out.trim() && !ctx.inInline) {
    return `\n\n${out.trim()}\n\n`;
  }
  return out;
}

/**
 * Convert an HTML Element subtree to clean GFM Markdown.
 */
export function elementToMarkdown(root: Element, baseUrl?: string): string {
  let raw = '';
  for (let i = 0; i < root.childNodes.length; i += 1) {
    raw += renderNode(root.childNodes[i], { baseUrl, listDepth: 0 });
  }
  return raw
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_MARKDOWN_CHARS);
}

/**
 * Parse an HTML fragment string (e.g. `@mozilla/readability`'s `article.content`)
 * and convert it to clean GFM Markdown without executing scripts.
 */
export function htmlToMarkdown(html: string, baseUrl?: string): string {
  if (!html || !html.trim()) return '';
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<!DOCTYPE html><body>${html}</body>`, 'text/html');
  return elementToMarkdown(doc.body, baseUrl);
}
