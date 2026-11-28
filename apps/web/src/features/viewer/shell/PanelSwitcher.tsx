/**
 * Compact segmented panel switcher in the desktop/tablet top bar (specs/viewer.md Phase 7b):
 * replaces the old permanent 44 px right icon rail. Clicking opens, switches to, or closes
 * each workspace panel (AI, Notes, Annotations, Comments). Preserves the Comments unread dot
 * and drag-and-drop onto Notes (visual highlight, 250 ms spring-load hover, drop-to-insert).
 */
import { useEffect, useRef, useState } from "react";

import { Tip } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";
import { shortcutText } from "../commands/keys";
import { useOptionalAnnotationRows } from "../annotations/useAnnotationSync";
import { ANNOTATION_DRAG_MIME, hasDraggedAnnotation, parseDragAnnotation } from "../panels/notes/quote";
import { useViewer } from "../store";
import { PANELS } from "./panels";

export function PanelSwitcher() {
  const { panelOpen, tab, openPanel, setPanelOpen, focusMode, addQuoteToNotebook } = useViewer();
  const sync = useOptionalAnnotationRows();
  const unreadCount = sync?.unreadCount ?? 0;
  const [notesDropHover, setNotesDropHover] = useState(false);
  const hoverTimerRef = useRef<number | null>(null);

  const clearHoverTimer = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  useEffect(() => () => clearHoverTimer(), []);

  if (focusMode) return null;

  return (
    <nav
      aria-label="Side panels"
      className="tw:inline-flex tw:h-8 tw:shrink-0 tw:items-center tw:gap-0.5 tw:rounded-lg tw:bg-muted/80 tw:p-0.5 tw:ring-1 tw:ring-border/60"
    >
      {PANELS.map(({ id, label, icon: Icon, keys }) => {
        const active = panelOpen && tab === id;
        const isNotes = id === "notes";
        const isComments = id === "comments";
        const hasUnread = isComments && unreadCount > 0;
        const tipLabel = hasUnread
          ? `${label} (${unreadCount} unread)${keys ? ` (${shortcutText(keys)})` : ""}`
          : keys
            ? `${label} (${shortcutText(keys)})`
            : label;
        return (
          <Tip key={id} label={tipLabel} side="bottom">
            <button
              type="button"
              aria-label={label}
              aria-pressed={active}
              data-unread-count={isComments ? unreadCount : undefined}
              className={cn(
                "tw:relative tw:flex tw:h-7 tw:w-8 tw:items-center tw:justify-center tw:rounded-md tw:transition-colors tw:[&_svg]:size-4",
                active
                  ? "tw:bg-background tw:text-primary tw:shadow-xs"
                  : "tw:text-muted-foreground tw:hover:bg-background/60 tw:hover:text-foreground",
                isNotes && notesDropHover && "tw:bg-primary/15 tw:text-primary tw:ring-2 tw:ring-primary",
              )}
              onClick={() => (active ? setPanelOpen(false) : openPanel(id))}
              onDragOver={
                isNotes
                  ? (e) => {
                      if (!hasDraggedAnnotation(e.dataTransfer)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "copy";
                      if (!notesDropHover) {
                        setNotesDropHover(true);
                        // Spring-load the Notes panel if the user holds an annotation over its icon.
                        if (!active) {
                          clearHoverTimer();
                          hoverTimerRef.current = window.setTimeout(() => {
                            hoverTimerRef.current = null;
                            openPanel("notes");
                          }, 250);
                        }
                      }
                    }
                  : undefined
              }
              onDragLeave={
                isNotes
                  ? () => {
                      setNotesDropHover(false);
                      clearHoverTimer();
                    }
                  : undefined
              }
              onDrop={
                isNotes
                  ? (e) => {
                      if (!hasDraggedAnnotation(e.dataTransfer)) return;
                      e.preventDefault();
                      setNotesDropHover(false);
                      clearHoverTimer();
                      const attrs = parseDragAnnotation(e.dataTransfer.getData(ANNOTATION_DRAG_MIME));
                      if (attrs) addQuoteToNotebook(attrs);
                    }
                  : undefined
              }
            >
              <Icon />
              {hasUnread && (
                <span
                  data-testid="comments-rail-unread"
                  aria-hidden
                  className="tw:pointer-events-none tw:absolute tw:top-1 tw:right-1 tw:size-1.5 tw:rounded-full tw:bg-primary tw:ring-2 tw:ring-background"
                />
              )}
            </button>
          </Tip>
        );
      })}
    </nav>
  );
}
