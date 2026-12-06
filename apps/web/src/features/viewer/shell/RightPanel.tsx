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
import { emitGuideEvent } from "../../guide/GuideContext";
import { useViewer, type PanelTab } from "../store";
import { PanelActionsSlot } from "../panels/shared";
import { effectiveRightPanelWidth, maxRightPanelWidth, useViewport, useViewportWidth } from "./layout";
import { PANELS, panelDef } from "./panels";

/** The open panel under a header; `phone` adds the 4-panel tab bar below the header. */
function PanelBody({ phone }: { phone: boolean }) {
  const { tab, openPanel, setPanelOpen } = useViewer();
  const { unreadCount } = useAnnotationRows();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const current = panelDef(tab);
  return (
    <PanelActionsSlot.Provider value={slot}>
      <div className="flex min-h-11 shrink-0 items-center gap-1 border-b border-border py-1 pr-1.5 pl-3">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{current.label}</h2>
        <div ref={setSlot} className="flex items-center" />
        <Button
          variant="ghost"
          size="icon-sm"
          className={phone ? "pp-sheet-btn" : undefined}
          aria-label="Close panel"
          onClick={() => {
            emitGuideEvent("panel-closed");
            setPanelOpen(false);
          }}
        >
          <X />
        </Button>
      </div>
      {phone && (
        <div className="shrink-0 border-b border-border px-2 py-1.5">
          <Tabs value={tab} onValueChange={(t) => openPanel(t as PanelTab)} className="w-full">
            <TabsList className="flex h-11 w-full">
              {PANELS.map(({ id, short, icon: Icon }) => {
                const hasUnread = id === "comments" && unreadCount > 0;
                return (
                  <TabsTrigger key={id} value={id} className="relative flex-auto gap-1 px-1.5 text-xs [&_svg]:size-3.5">
                    <Icon className="shrink-0" /> <span>{short}</span>
                    {hasUnread && (
                      <span
                        data-testid="comments-tab-unread"
                        aria-hidden
                        className="size-1.5 shrink-0 rounded-full bg-primary"
                      />
                    )}
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col" key={tab}>
        {current.render()}
      </div>
    </PanelActionsSlot.Provider>
  );
}

export function RightPanel() {
  const { panelOpen, setPanelOpen, panelWidth, setPanelWidth, focusMode, railOpen, tab } = useViewer();
  const { tier, isPhone } = useViewport();
  const viewportWidth = useViewportWidth();
  const drag = useRef<{ x: number; w: number } | null>(null);

  // Focus mode puts the docked/drawer panel away (restoring it on exit); a phone's sheet still opens.
  if (!panelOpen || (focusMode && !isPhone)) return null;

  if (isPhone) {
    return (
      <>
        <div
          className="fixed inset-0 z-[1060] bg-black/30 animate-in fade-in-0"
          onClick={() => {
            emitGuideEvent("panel-closed");
            setPanelOpen(false);
          }}
        />
        <section
          aria-label="Side panel"
          className="fixed inset-x-0 bottom-0 z-[1070] flex h-[min(80dvh,calc(100dvh-2.5rem))] flex-col rounded-t-2xl border-t border-border bg-background pb-[env(safe-area-inset-bottom)] shadow-2xl animate-in slide-in-from-bottom"
        >
          <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/30" aria-hidden />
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
          className="absolute inset-0 z-20 bg-black/25 animate-in fade-in-0"
          onClick={() => {
            emitGuideEvent("panel-closed");
            setPanelOpen(false);
          }}
        />
        <aside
          aria-label={panelDef(tab).label}
          data-testid="right-panel"
          data-layout="drawer"
          className="absolute inset-y-0 right-0 z-25 flex flex-col border-l border-border bg-background shadow-xl animate-in slide-in-from-right duration-200"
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
      className="relative flex h-full shrink-0 flex-col border-l border-border bg-background"
      style={{ width: effectiveWidth }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        tabIndex={0}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize transition-colors hover:bg-primary/30 focus-visible:bg-primary/40"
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
