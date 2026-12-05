/**
 * Safe, publication-grade Markdown renderer for saved Articles (Editorial Reader View).
 * Uses `react-markdown` + `remark-gfm` with `skipHtml`, `safeUrl`, and zero `dangerouslySetInnerHTML`.
 * Allows safe `http(s)` links (opened in a new tab) and safe `http(s)` images (lazy-loaded, no referrer).
 */
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { safeUrl } from "../viewer/panels/ai/citations";

function safeImageUrl(src: string | undefined): string {
  if (!src) return "";
  const trimmed = src.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : "";
}

const ARTICLE_COMPONENTS: Components = {
  a: ({ href, children }) =>
    href ? (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ src, alt }) => {
    const cleanSrc = safeImageUrl(src);
    if (!cleanSrc) {
      return alt ? <span className="text-sm text-muted-foreground">[{alt}]</span> : null;
    }
    const caption = alt?.trim();
    const showCaption = Boolean(caption && !/\.(png|jpe?g|gif|webp|svg)$/i.test(caption));
    return (
      <figure className="pp-article-figure">
        <img src={cleanSrc} alt={caption ?? ""} loading="lazy" referrerPolicy="no-referrer" />
        {showCaption && <figcaption>{caption}</figcaption>}
      </figure>
    );
  },
  table: ({ children }) => (
    <div className="pp-article-table">
      <table>{children}</table>
    </div>
  ),
};

export function ArticleMarkdown({ markdown }: { markdown: string }) {
  return (
    <div className="pp-article-prose" data-testid="article-prose">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={safeUrl}
        components={ARTICLE_COMPONENTS}
      >
        {markdown}
      </Markdown>
    </div>
  );
}
