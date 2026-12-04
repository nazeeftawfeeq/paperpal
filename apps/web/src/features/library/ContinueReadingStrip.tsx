import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";

import type { IndexDocument } from "../../lib/api";
import { displayTitle } from "./libraryIndex";
import { formatShortRelativeTime } from "./libraryUtils";

export interface ContinueReadingStripProps {
  items: readonly IndexDocument[];
  total: number;
  fromPath: string;
}

export function ContinueReadingStrip({
  items,
  total,
  fromPath,
}: ContinueReadingStripProps) {
  if (items.length === 0) return null;

  return (
    <section
      aria-label="Continue reading"
      data-testid="continue-reading-strip"
      data-guide="continue-reading"
      className="border-b border-border/80 bg-muted/15 px-3 py-2.5 @[680px]/library:px-6"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          Continue reading
        </h2>
        {total > items.length && (
          <Link
            to="/library/reading"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-primary"
          >
            See all
            <ArrowRight className="size-3" aria-hidden />
          </Link>
        )}
      </div>

      <div className="mt-2 flex snap-x snap-mandatory gap-2 overflow-x-auto pb-0.5 @[520px]/library:grid @[520px]/library:grid-cols-[repeat(auto-fill,minmax(240px,340px))] @[520px]/library:overflow-visible @[520px]/library:pb-0">
        {items.map((doc) => {
          const title = displayTitle(doc);
          const page = doc.last_read_page ?? 1;
          const totalPages = doc.page_count;
          const pct =
            totalPages > 0 ? Math.min(100, Math.max(4, Math.round((page / totalPages) * 100))) : 0;
          const rel = doc.last_read_at ? formatShortRelativeTime(doc.last_read_at) : "";
          const pageLabel =
            totalPages > 0 ? `p. ${page} of ${totalPages}` : `p. ${page}`;

          return (
            <Link
              key={doc.id}
              to={`/doc/${doc.id}`}
              state={{ from: fromPath }}
              title={title}
              className="group relative flex min-w-[220px] snap-start flex-col justify-between gap-1 overflow-hidden rounded-md border border-border/55 bg-muted/30 px-3 py-2 transition-colors hover:border-border hover:bg-accent/55 @[520px]/library:min-w-0"
            >
              <div className="line-clamp-1 text-[13px] font-medium text-foreground transition-colors group-hover:text-primary">
                {title}
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums text-muted-foreground">
                <span>{pageLabel}</span>
                {rel && <span className="truncate">{rel}</span>}
              </div>

              {totalPages > 0 && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-foreground/10"
                >
                  <div
                    className="h-full bg-primary/80 transition-[width]"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              )}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
