/**
 * The right icon rail (specs/viewer.md §3), the mirror of the left rail: one button per panel
 * (shell/panels.tsx). A click opens that panel, or closes it when it is the one open. Hidden in
 * focus mode, like the left rail, and on phones, where the panels are a bottom sheet with tabs.
 */
import { useRef, useState } from "react";

import { Button } from "../../../components/ui/button";
import { Tip } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";
import { shortcutText } from "../commands/keys";
import { useAnnotationRows } from "../annotations/useAnnotationSync";
import { ANNOTATION_DRAG_MIME, hasDraggedAnnotation, parseDragAnnotation } from "../panels/notes/quote";
import { useViewer } from "../store";
import { PANELS } from "./panels";
import { useIsPhone } from "./RightPanel";

export function RightRail() {
  const { panelOpen, tab, openPanel, setPanelOpen, focusMode, addQuoteToNotebook } = useViewer();
  const { unreadCount } = useAnnotationRows();
  const phone = useIsPhone();
  const [notesDropHover, setNotesDropHover] = useState(false);
  const hoverTimerRef = useRef<number | null>(null);

  if (phone || focusMode) return null;

  const clearHoverTimer = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  return (
    <nav aria-label="Side panels" className="pp-ui tw:flex tw:h-full tw:w-11 tw:shrink-0 tw:flex-col tw:items-center tw:gap-1 tw:border-l tw:border-border tw:bg-background tw:py-2">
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
          <Tip key={id} label={tipLabel} side="left">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={label}
              aria-pressed={active}
              data-unread-count={isComments ? unreadCount : undefined}
              className={cn(
                "tw:relative",
                active && "tw:bg-accent tw:text-primary",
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
                  className="tw:absolute tw:top-1.5 tw:right-1.5 tw:size-2 tw:rounded-full tw:bg-primary tw:ring-2 tw:ring-background"
                />
              )}
            </Button>
          </Tip>
        );
      })}
    </nav>
  );
}
