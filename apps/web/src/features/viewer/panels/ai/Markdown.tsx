/**
 * An AI answer rendered as Markdown (react-markdown + GFM: lists, bold, code, tables), safely:
 * no raw HTML, links only to http(s) and mailto (opened in a new tab), no images (an answer could
 * use one to call out to another server; its alt text shows instead). Citation marks become
 * whatever `renderCitation` draws (citations.ts).
 */
import { createContext, useContext, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { remarkCitations, safeUrl } from "./citations";

const RenderCitationContext = createContext<((numbers: number[]) => ReactNode) | undefined>(undefined);

function citedNumbers(node: unknown, props: Record<string, unknown>): number[] {
  const raw = (node as { properties?: { dataSources?: unknown } } | undefined)?.properties?.dataSources ?? props["data-sources"];
  return String(raw ?? "")
    .split(",")
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
}

function CiteNode({ node, ...props }: { node?: unknown } & Record<string, unknown>) {
  const renderCitation = useContext(RenderCitationContext);
  return <>{renderCitation?.(citedNumbers(node, props))}</>;
}

const MARKDOWN_COMPONENTS: Components = {
  a: ({ href, children }) =>
    href ? (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ alt }) => (alt ? <span>{alt}</span> : null),
  table: ({ children }) => (
    <div className="pp-markdown-table">
      <table>{children}</table>
    </div>
  ),
  cite: CiteNode as Components["span"],
};

export function MarkdownView({
  text,
  sourceCount = 0,
  renderCitation,
}: {
  text: string;
  /** How many sources the answer has; `[n]` marks are read only when there are some. */
  sourceCount?: number;
  renderCitation?: (numbers: number[]) => ReactNode;
}) {
  return (
    <div className="pp-markdown">
      <RenderCitationContext.Provider value={renderCitation}>
        <Markdown
          remarkPlugins={sourceCount > 0 ? [remarkGfm, [remarkCitations, { count: sourceCount }]] : [remarkGfm]}
          skipHtml
          urlTransform={safeUrl}
          components={MARKDOWN_COMPONENTS}
        >
          {text}
        </Markdown>
      </RenderCitationContext.Provider>
    </div>
  );
}
