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
import { emitGuideEvent } from "../../guide/GuideContext";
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
      data-guide="panel-switcher"
      className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-lg bg-muted/80 p-0.5 ring-1 ring-border/60"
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
                "relative flex h-7 w-8 items-center justify-center rounded-md transition-colors [&_svg]:size-4",
                active
                  ? "bg-background text-primary shadow-xs"
                  : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
                isNotes && notesDropHover && "bg-primary/15 text-primary ring-2 ring-primary",
              )}
              onClick={() => {
                if (active) {
                  emitGuideEvent("panel-closed");
                  setPanelOpen(false);
                } else {
                  openPanel(id);
                }
              }}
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
                  className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-primary ring-2 ring-background"
                />
              )}
            </button>
          </Tip>
        );
      })}
    </nav>
  );
}
