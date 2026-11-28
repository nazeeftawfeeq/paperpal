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
      <div role="status" className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Reading the contents…
      </div>
    );
  }
  if (status === "error" || status === "forbidden") {
    return (
      <div role="alert" className="flex flex-col items-center gap-2 px-6 py-10 text-center">
        <AlertCircle className="size-5 text-destructive" aria-hidden />
        <p className="text-sm font-medium">The contents couldn't be read.</p>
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
      <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
        <TableOfContents className="size-6 opacity-60" />
        <p>This PDF has no table of contents.</p>
        <p className="text-xs">Use the thumbnails or search to find your way around.</p>
      </div>
    );
  }

  return (
    <ul ref={list} role="tree" aria-label="Contents" className="min-h-0 flex-1 overflow-y-auto p-2 text-sm">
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
            className="flex items-start"
            style={{ paddingInlineStart: depth * 14 }}
          >
            {hasChildren ? (
              <button
                type="button"
                aria-label={expanded ? `Collapse ${item.title}` : `Expand ${item.title}`}
                className="mt-1 flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent"
                onClick={() => outline.toggle(item.ref)}
              >
                <ChevronRight className={cn("size-3.5 transition-transform", expanded && "rotate-90")} />
              </button>
            ) : (
              <span className="size-6 shrink-0" />
            )}
            <button
              type="button"
              className={cn(
                "min-w-0 flex-1 rounded-md px-2 py-1.5 text-left leading-snug hover:bg-accent",
                isCurrent && "bg-accent font-medium text-primary",
                item.bold && "font-semibold",
                item.italic && "italic",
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
