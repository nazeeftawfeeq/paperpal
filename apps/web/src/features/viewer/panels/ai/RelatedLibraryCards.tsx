/**
 * Editorial "From your library" related-paper cards shared by the PDF Viewer (`AIMessage`)
 * and the Editorial Article Reader (`ArticleRightRail`).
 */
import { Link } from "react-router-dom";
import { FileText } from "lucide-react";

import { Badge } from "../../../../components/ui/badge";
import type { WebClipRelatedDocument } from "../../../../lib/api";
import { cn } from "../../../../lib/utils";
import { semanticMatchTier } from "../../../library/semanticDisplay";

export function RelatedLibraryCards({
  documents,
  backUrl,
  className,
}: {
  documents: readonly WebClipRelatedDocument[];
  backUrl?: string;
  className?: string;
}) {
  if (!documents.length) return null;

  return (
    <div
      data-testid="related-library-cards"
      className={cn("mt-3 space-y-1.5 border-t border-border/70 pt-2.5", className)}
    >
      <p className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
        From your library
      </p>
      <div className="flex flex-col gap-1.5">
        {documents.map((doc) => {
          const title = doc.extracted_title || doc.title;
          const matchTier = semanticMatchTier(doc.similarity_score);
          const href = doc.best_page != null ? `/doc/${doc.id}?page=${doc.best_page}` : `/doc/${doc.id}`;
          return (
            <Link
              key={`${doc.id}-${doc.best_page ?? "na"}`}
              to={href}
              state={backUrl ? { from: backUrl } : undefined}
              className="group block rounded-lg border border-border/80 bg-card/60 px-2.5 py-2 text-xs transition-colors hover:border-primary/40 hover:bg-accent/60"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5">
                  <FileText
                    className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-primary"
                    aria-hidden
                  />
                  <span className="truncate font-medium text-foreground">{title}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <Badge
                    variant={matchTier.tier === "good" ? "secondary" : "outline"}
                    className={cn(
                      "h-4.5 px-1.5 py-0 text-[10px] font-medium",
                      matchTier.tier === "strong" && "border-primary/30 bg-primary/10 text-primary",
                      matchTier.tier === "related" && "text-muted-foreground",
                    )}
                  >
                    {matchTier.label}
                  </Badge>
                  {doc.best_page != null && (
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums text-muted-foreground">
                      p. {doc.best_page}
                    </span>
                  )}
                </span>
              </div>
              {doc.excerpt?.trim() && (
                <p className="mt-1 line-clamp-2 pl-5 text-[11.5px] leading-relaxed text-muted-foreground">
                  {doc.excerpt.trim()}
                </p>
              )}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
