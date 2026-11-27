/**
 * The one right-hand panel (specs/viewer.md §3), switched from the right icon rail (RightRail):
 * a header with the panel's name, its own buttons (PanelActions) and close, then the panel.
 * Resizable on desktop, its width remembered. Below `md` it is a bottom sheet with the panels as
 * tabs, since phones have no rail.
 */
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { useAnnotationRows } from "../annotations/useAnnotationSync";
import { PHONE_QUERY, useViewer, type PanelTab } from "../store";
import { PanelActionsSlot } from "../panels/shared";
import { PANELS, panelDef } from "./panels";

// eslint-disable-next-line react-refresh/only-export-components
export function useIsPhone() {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const on = () => setPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return phone;
}

/** The open panel under a header; `phone` swaps the heading for tabs. */
function PanelBody({ phone }: { phone: boolean }) {
  const { tab, openPanel, setPanelOpen } = useViewer();
  const { unreadCount } = useAnnotationRows();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const current = panelDef(tab);
  return (
    <PanelActionsSlot.Provider value={slot}>
      <div className="tw:flex tw:min-h-11 tw:shrink-0 tw:items-center tw:gap-1 tw:border-b tw:border-border tw:py-1 tw:pr-1.5 tw:pl-3">
        <h2 className="tw:min-w-0 tw:flex-1 tw:truncate tw:text-sm tw:font-semibold">{current.label}</h2>
        <div ref={setSlot} className="tw:flex tw:items-center" />
        <Button variant="ghost" size="icon-sm" className={phone ? "pp-sheet-btn" : undefined} aria-label="Close panel" onClick={() => setPanelOpen(false)}>
          <X />
        </Button>
      </div>
      {phone && (
        <div className="tw:shrink-0 tw:border-b tw:border-border tw:px-2 tw:py-1.5">
          <Tabs value={tab} onValueChange={(t) => openPanel(t as PanelTab)} className="tw:w-full">
            <TabsList className="tw:flex tw:h-9 tw:w-full">
              {PANELS.map(({ id, short, icon: Icon }) => {
                const hasUnread = id === "comments" && unreadCount > 0;
                return (
                  <TabsTrigger key={id} value={id} className="tw:relative tw:flex-auto tw:gap-1 tw:px-1.5 tw:text-xs tw:[&_svg]:size-3.5">
                    <Icon className="tw:shrink-0" /> <span>{short}</span>
                    {hasUnread && (
                      <span
                        data-testid="comments-tab-unread"
                        aria-hidden
                        className="tw:size-1.5 tw:shrink-0 tw:rounded-full tw:bg-primary"
                      />
                    )}
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>
        </div>
      )}
      <div className="tw:flex tw:min-h-0 tw:flex-1 tw:flex-col" key={tab}>
        {current.render()}
      </div>
    </PanelActionsSlot.Provider>
  );
}

export function RightPanel() {
  const { panelOpen, setPanelOpen, panelWidth, setPanelWidth, focusMode, tab } = useViewer();
  const phone = useIsPhone();
  const drag = useRef<{ x: number; w: number } | null>(null);

  // Focus mode puts the docked panel away (it comes back as it was); a phone's sheet still opens.
  if (!panelOpen || (focusMode && !phone)) return null;

  if (phone) {
    return (
      <>
        <div className="tw:fixed tw:inset-0 tw:z-[1060] tw:bg-black/30 tw:animate-in tw:fade-in-0" onClick={() => setPanelOpen(false)} />
        <section
          aria-label="Side panel"
          className="pp-ui tw:fixed tw:inset-x-0 tw:bottom-0 tw:z-[1070] tw:flex tw:h-[80dvh] tw:flex-col tw:rounded-t-2xl tw:border-t tw:border-border tw:bg-background tw:shadow-2xl tw:animate-in tw:slide-in-from-bottom"
        >
          <div className="tw:mx-auto tw:mt-2 tw:h-1 tw:w-10 tw:shrink-0 tw:rounded-full tw:bg-muted-foreground/30" aria-hidden />
          <PanelBody phone />
        </section>
      </>
    );
  }

  return (
    <aside
      aria-label={panelDef(tab).label}
      className="pp-ui tw:relative tw:flex tw:h-full tw:shrink-0 tw:flex-col tw:border-l tw:border-border tw:bg-background"
      style={{ width: panelWidth }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        tabIndex={0}
        className="tw:absolute tw:inset-y-0 tw:-left-1 tw:z-10 tw:w-2 tw:cursor-col-resize tw:transition-colors tw:hover:bg-primary/30"
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, w: panelWidth };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current) setPanelWidth(drag.current.w + (drag.current.x - e.clientX));
        }}
        onPointerUp={() => (drag.current = null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setPanelWidth(panelWidth + 24);
          if (e.key === "ArrowRight") setPanelWidth(panelWidth - 24);
        }}
      />
      <PanelBody phone={false} />
    </aside>
  );
}
