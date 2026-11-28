/**
 * The right-hand workspace panel (specs/viewer.md §3, Phase 7b), switched from the top-bar
 * PanelSwitcher (desktop/tablet) or rendered as a tabbed bottom sheet on phones:
 * - Wide desktop (>= 1200px) & landscape tablet (900–1199px): docked, resizable, width clamped
 *   so the PDF canvas never gets squeezed below its floor.
 * - Portrait tablet (768–899px): overlay slide-over drawer anchored right below the static top
 *   bar with a backdrop.
 * - Phone (< 768px): 80dvh bottom sheet with the 4 panels as tabs.
 */
import { useRef, useState } from "react";
import { X } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { useAnnotationRows } from "../annotations/useAnnotationSync";
import { useViewer, type PanelTab } from "../store";
import { PanelActionsSlot } from "../panels/shared";
import { effectiveRightPanelWidth, maxRightPanelWidth, useViewport } from "./layout";
import { PANELS, panelDef } from "./panels";

/** The open panel under a header; `phone` adds the 4-panel tab bar below the header. */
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
            <TabsList className="tw:flex tw:h-11 tw:w-full">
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
  const { panelOpen, setPanelOpen, panelWidth, setPanelWidth, focusMode, railOpen, tab } = useViewer();
  const { width: viewportWidth, tier, isPhone } = useViewport();
  const drag = useRef<{ x: number; w: number } | null>(null);

  // Focus mode puts the docked/drawer panel away (restoring it on exit); a phone's sheet still opens.
  if (!panelOpen || (focusMode && !isPhone)) return null;

  if (isPhone) {
    return (
      <>
        <div className="tw:fixed tw:inset-0 tw:z-[1060] tw:bg-black/30 tw:animate-in tw:fade-in-0" onClick={() => setPanelOpen(false)} />
        <section
          aria-label="Side panel"
          className="pp-ui tw:fixed tw:inset-x-0 tw:bottom-0 tw:z-[1070] tw:flex tw:h-[min(80dvh,calc(100dvh-2.5rem))] tw:flex-col tw:rounded-t-2xl tw:border-t tw:border-border tw:bg-background tw:pb-[env(safe-area-inset-bottom)] tw:shadow-2xl tw:animate-in tw:slide-in-from-bottom"
        >
          <div className="tw:mx-auto tw:mt-2 tw:h-1 tw:w-10 tw:shrink-0 tw:rounded-full tw:bg-muted-foreground/30" aria-hidden />
          <PanelBody phone />
        </section>
      </>
    );
  }

  const leftDockedOpen = railOpen && !focusMode && tier === "desktop";
  const effectiveWidth = effectiveRightPanelWidth({
    viewportWidth,
    tier,
    preferredWidth: panelWidth,
    leftDockedOpen,
  });
  const maxWidth = maxRightPanelWidth({ viewportWidth, tier, leftDockedOpen });

  if (tier === "tablet-narrow") {
    return (
      <>
        <div
          data-testid="panel-backdrop"
          className="tw:absolute tw:inset-0 tw:z-20 tw:bg-black/25 tw:animate-in tw:fade-in-0"
          onClick={() => setPanelOpen(false)}
        />
        <aside
          aria-label={panelDef(tab).label}
          data-testid="right-panel"
          data-layout="drawer"
          className="pp-ui tw:absolute tw:inset-y-0 tw:right-0 tw:z-25 tw:flex tw:flex-col tw:border-l tw:border-border tw:bg-background tw:shadow-xl tw:animate-in tw:slide-in-from-right tw:duration-200"
          style={{ width: effectiveWidth }}
        >
          <PanelBody phone={false} />
        </aside>
      </>
    );
  }

  return (
    <aside
      aria-label={panelDef(tab).label}
      data-testid="right-panel"
      data-layout="docked"
      className="pp-ui tw:relative tw:flex tw:h-full tw:shrink-0 tw:flex-col tw:border-l tw:border-border tw:bg-background"
      style={{ width: effectiveWidth }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        tabIndex={0}
        className="tw:absolute tw:inset-y-0 tw:-left-1 tw:z-10 tw:w-2 tw:cursor-col-resize tw:transition-colors tw:hover:bg-primary/30 tw:focus-visible:bg-primary/40"
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, w: effectiveWidth };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current) setPanelWidth(Math.min(maxWidth, drag.current.w + (drag.current.x - e.clientX)));
        }}
        onPointerUp={() => (drag.current = null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setPanelWidth(Math.min(maxWidth, effectiveWidth + 24));
          if (e.key === "ArrowRight") setPanelWidth(effectiveWidth - 24);
        }}
      />
      <PanelBody phone={false} />
    </aside>
  );
}
