/**
 * Safe, editorial Markdown renderer for AI answers and article summaries.
 * Uses `react-markdown` + `remark-gfm` with `skipHtml`, strict URL scheme filtering,
 * and zero `dangerouslySetInnerHTML`.
 */
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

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
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
};

export function Markdown({ text, className = '' }: { text: string; className?: string }) {
  return (
    <div className={`pp-markdown ${className}`.trim()}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={safeMarkdownUrl}
        components={MARKDOWN_COMPONENTS}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
