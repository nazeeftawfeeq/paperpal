/**
 * The one right-hand panel, with tabs (AI and Chat for now; Notes, Annotations and
 * Comments come in later phases). Resizable on desktop; a bottom sheet below `md`.
 */
import { useEffect, useRef, useState } from "react";
import { BotMessageSquare, MessagesSquare, X } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { cn } from "../../../lib/utils";
import { PHONE_QUERY, useViewer, type PanelTab } from "../store";
import { AIPanel } from "../panels/ai/AIPanel";
import { ChatPanel } from "../panels/chat/ChatPanel";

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

function PanelTabs({ onClose }: { onClose: () => void }) {
  const { tab, openPanel } = useViewer();
  return (
    <Tabs value={tab} onValueChange={(t) => openPanel(t as PanelTab)} className="tw:h-full tw:min-h-0 tw:gap-0">
      <div className="tw:flex tw:items-center tw:gap-2 tw:border-b tw:border-border tw:px-3 tw:py-2">
        <TabsList className="tw:flex-1 tw:md:flex-none">
          <TabsTrigger value="ai">
            <BotMessageSquare /> AI
          </TabsTrigger>
          <TabsTrigger value="chat">
            <MessagesSquare /> Chat
          </TabsTrigger>
        </TabsList>
        <div className="tw:hidden tw:flex-1 tw:md:block" />
        <Button variant="ghost" size="icon-sm" aria-label="Close panel" onClick={onClose}>
          <X />
        </Button>
      </div>
      <TabsContent value="ai" className="tw:min-h-0">
        <AIPanel />
      </TabsContent>
      <TabsContent value="chat" className="tw:min-h-0">
        <ChatPanel />
      </TabsContent>
    </Tabs>
  );
}

export function RightPanel() {
  const { panelOpen, setPanelOpen, panelWidth, setPanelWidth, focusMode } = useViewer();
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
          <PanelTabs onClose={() => setPanelOpen(false)} />
        </section>
      </>
    );
  }

  return (
    <aside
      aria-label="Side panel"
      className="pp-ui tw:relative tw:flex tw:h-full tw:shrink-0 tw:flex-col tw:border-l tw:border-border tw:bg-background"
      style={{ width: panelWidth }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        tabIndex={0}
        className={cn(
          "tw:absolute tw:inset-y-0 tw:-left-1 tw:z-10 tw:w-2 tw:cursor-col-resize tw:transition-colors tw:hover:bg-primary/30",
        )}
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
      <PanelTabs onClose={() => setPanelOpen(false)} />
    </aside>
  );
}
