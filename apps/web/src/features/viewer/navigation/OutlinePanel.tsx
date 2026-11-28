/**
 * The PDF's outline (its bookmarks) as a tree: click an item to go there; the item for where
 * you're reading is marked. The engine reads the outline only once this asks for it. An item
 * goes where a link would (the link plugin), so it can only move the view or open a web address.
 */
import { useEffect, useRef } from "react";
import { AlertCircle, ChevronRight, TableOfContents, Loader2 } from "lucide-react";
import { useOutline, useOutlineState } from "@embedpdf/react/outline";

import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/utils";
import { OVERLAY_QUERY } from "../shell/layout";
import { useViewer } from "../store";

export function OutlinePanel() {
  const outline = useOutline();
  const rows = useOutlineState((s) => s.rows);
  const current = useOutlineState((s) => s.current);
  const status = useOutlineState((s) => s.status);
  const { setRailOpen } = useViewer();
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    outline.ensureLoaded().catch(() => undefined);
  }, [outline]);

  // Bring the current item's row into view as you read.
  useEffect(() => {
    if (!current) return;
    list.current?.querySelector(`[data-ref="${current.objectNumber}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  if (status === "idle" || status === "loading") {
    return (
      <div role="status" className="tw:flex tw:items-center tw:gap-2 tw:p-4 tw:text-sm tw:text-muted-foreground">
        <Loader2 className="tw:size-4 tw:animate-spin" aria-hidden /> Reading the contents…
      </div>
    );
  }
  if (status === "error" || status === "forbidden") {
    return (
      <div role="alert" className="tw:flex tw:flex-col tw:items-center tw:gap-2 tw:px-6 tw:py-10 tw:text-center">
        <AlertCircle className="tw:size-5 tw:text-destructive" aria-hidden />
        <p className="tw:text-sm tw:font-medium">The contents couldn't be read.</p>
        {status === "error" && (
          <Button size="sm" variant="outline" onClick={() => void outline.ensureLoaded().catch(() => undefined)}>
            Retry
          </Button>
        )}
      </div>
    );
  }
  if (!rows.length) {
    return (
      <div className="tw:flex tw:flex-col tw:items-center tw:gap-2 tw:px-6 tw:py-10 tw:text-center tw:text-sm tw:text-muted-foreground">
        <TableOfContents className="tw:size-6 tw:opacity-60" />
        <p>This PDF has no table of contents.</p>
        <p className="tw:text-xs">Use the thumbnails or search to find your way around.</p>
      </div>
    );
  }

  return (
    <ul ref={list} role="tree" aria-label="Contents" className="tw:min-h-0 tw:flex-1 tw:overflow-y-auto tw:p-2 tw:text-sm">
      {rows.map(({ item, depth, hasChildren, expanded }) => {
        const isCurrent = item.ref.objectNumber === current?.objectNumber;
        return (
          <li
            key={item.ref.objectNumber}
            role="treeitem"
            aria-level={depth + 1}
            aria-expanded={hasChildren ? expanded : undefined}
            aria-current={isCurrent ? "location" : undefined}
            data-ref={item.ref.objectNumber}
            className="tw:flex tw:items-start"
            style={{ paddingInlineStart: depth * 14 }}
          >
            {hasChildren ? (
              <button
                type="button"
                aria-label={expanded ? `Collapse ${item.title}` : `Expand ${item.title}`}
                className="tw:mt-1 tw:flex tw:size-6 tw:shrink-0 tw:items-center tw:justify-center tw:rounded tw:text-muted-foreground tw:hover:bg-accent"
                onClick={() => outline.toggle(item.ref)}
              >
                <ChevronRight className={cn("tw:size-3.5 tw:transition-transform", expanded && "tw:rotate-90")} />
              </button>
            ) : (
              <span className="tw:size-6 tw:shrink-0" />
            )}
            <button
              type="button"
              className={cn(
                "tw:min-w-0 tw:flex-1 tw:rounded-md tw:px-2 tw:py-1.5 tw:text-left tw:leading-snug tw:hover:bg-accent",
                isCurrent && "tw:bg-accent tw:font-medium tw:text-primary",
                item.bold && "tw:font-semibold",
                item.italic && "tw:italic",
              )}
              style={item.color && !isCurrent ? { color: item.color } : undefined}
              onClick={() => {
                outline.activate(item.ref);
                // On phones and narrow tablets the sidebar is an overlay: close it to show where you went.
                if (window.matchMedia(OVERLAY_QUERY).matches) setRailOpen(false);
              }}
            >
              {item.title || "Untitled"}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
