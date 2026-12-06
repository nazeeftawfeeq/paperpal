/**
 * Safe, editorial Markdown renderer for AI answers and article summaries.
 * Uses `react-markdown` + `remark-gfm` with `skipHtml`, strict URL scheme filtering,
 * zero external image beacons, and inline `[n]` citation rendering via `remarkCitations`
 * without remounting chips during streaming.
 */
import { createContext, useContext, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { remarkCitations } from './citations';

export function safeMarkdownUrl(url: string): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    ) {
      return parsed.href;
    }
    return '';
  } catch {
    return '';
  }
}

const RenderCitationContext = createContext<((numbers: number[]) => ReactNode) | undefined>(
  undefined
);

function citedNumbers(node: unknown, props: Record<string, unknown>): number[] {
  const raw =
    (node as { properties?: { dataSources?: unknown } } | undefined)?.properties?.dataSources ??
    props['data-sources'];
  return String(raw ?? '')
    .split(',')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
}

function CiteNode({ node, ...props }: { node?: unknown } & Record<string, unknown>) {
  const renderCitation = useContext(RenderCitationContext);
  return <>{renderCitation?.(citedNumbers(node, props))}</>;
}

const MARKDOWN_COMPONENTS: Components = {
  a: ({ href, children }) => {
    const safeHref = href ? safeMarkdownUrl(href) : '';
    if (!safeHref) {
      return <span>{children}</span>;
    }
    return (
      <a href={safeHref} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  },
  img: ({ alt }) => (alt ? <span>{alt}</span> : null),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
  cite: CiteNode as Components['span'],
};

export function Markdown({
  text,
  className = '',
  sourceCount = 0,
  renderCitation,
}: {
  text: string;
  className?: string;
  sourceCount?: number;
  renderCitation?: (numbers: number[]) => ReactNode;
}) {
  return (
    <div className={`pp-markdown ${className}`.trim()}>
      <RenderCitationContext.Provider value={renderCitation}>
        <ReactMarkdown
          remarkPlugins={
            sourceCount > 0 ? [remarkGfm, [remarkCitations, { count: sourceCount }]] : [remarkGfm]
          }
          skipHtml
          urlTransform={safeMarkdownUrl}
          components={MARKDOWN_COMPONENTS}
        >
          {text}
        </ReactMarkdown>
      </RenderCitationContext.Provider>
    </div>
  );
}
