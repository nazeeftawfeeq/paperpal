/**
 * The collapsible left document sidebar (specs/viewer.md §3, Phase 7b): no permanent icon rail.
 * Toggled from the top bar (or Alt+1 / Alt+2 / Ctrl+F).
 * - Desktop (>= 1200px) & landscape tablet (900–1199px): docked 264 px panel with a compact
 *   40 px header containing segmented Pages | Contents | Search tabs and a close button.
 * - Portrait tablet (768–899px): overlay slide-over drawer anchored left below the static top
 *   bar with a backdrop (never squeezing the PDF).
 * - Phone (< 768px): 80dvh bottom sheet with the same tabs.
 */
import { GalleryVerticalEnd, Search, TableOfContents, X, type LucideIcon } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { Tip } from "../../../components/ui/tooltip";
import { shortcutText } from "../commands/keys";
import { RAIL_PANEL_WIDTH, useViewport } from "../shell/layout";
import { useViewer, type RailTab } from "../store";
import { OutlinePanel } from "./OutlinePanel";
import { SearchPanel } from "./SearchPanel";
import { Thumbnails } from "./Thumbnails";

const TABS: { id: RailTab; label: string; short: string; icon: LucideIcon; keys: string }[] = [
  { id: "thumbnails", label: "Page thumbnails", short: "Pages", icon: GalleryVerticalEnd, keys: "Alt+1" },
  { id: "outline", label: "Contents", short: "Contents", icon: TableOfContents, keys: "Alt+2" },
  { id: "search", label: "Search", short: "Search", icon: Search, keys: "Mod+F" },
];

function RailContent({ tab }: { tab: RailTab }) {
  if (tab === "thumbnails") return <Thumbnails />;
  if (tab === "outline") return <OutlinePanel />;
  return <SearchPanel />;
}

function SidebarBody() {
  const { railTab, openRail, focusSearch, setRailOpen } = useViewer();
  return (
    <>
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-2">
        <Tabs
          value={railTab}
          onValueChange={(t) => (t === "search" ? focusSearch() : openRail(t as RailTab))}
          className="min-w-0 flex-1 gap-0"
        >
          <TabsList className="h-7 w-full">
            {TABS.map(({ id, label, short, keys }) => (
              <Tip key={id} label={`${label} (${shortcutText(keys)})`} side="bottom">
                <TabsTrigger value={id} className="px-1.5 text-xs">
                  {short}
                </TabsTrigger>
              </Tip>
            ))}
          </TabsList>
        </Tabs>
        <Tip label="Close sidebar" side="bottom">
          <Button variant="ghost" size="icon-sm" className="size-7 shrink-0" aria-label="Close sidebar" onClick={() => setRailOpen(false)}>
            <X />
          </Button>
        </Tip>
      </div>
      <RailContent tab={railTab} />
    </>
  );
}

function PhoneSheet() {
  const { railTab, openRail, focusSearch, setRailOpen } = useViewer();
  return (
    <>
      <div className="fixed inset-0 z-[1060] bg-black/30 animate-in fade-in-0" onClick={() => setRailOpen(false)} />
      <section
        aria-label="Pages, contents and search"
        className="fixed inset-x-0 bottom-0 z-[1070] flex h-[min(80dvh,calc(100dvh-2.5rem))] flex-col rounded-t-2xl border-t border-border bg-background pb-[env(safe-area-inset-bottom)] shadow-2xl animate-in slide-in-from-bottom"
      >
        <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/30" aria-hidden />
        <Tabs
          value={railTab}
          onValueChange={(t) => (t === "search" ? focusSearch() : openRail(t as RailTab))}
          className="min-h-0 flex-1 gap-0"
        >
          <div className="flex items-center gap-2 border-b border-border px-3 py-2">
            <TabsList className="h-11 flex-1">
              {TABS.map(({ id, short, icon: Icon }) => (
                <TabsTrigger key={id} value={id}>
                  <Icon /> {short}
                </TabsTrigger>
              ))}
            </TabsList>
            <Button variant="ghost" size="icon-sm" className="pp-sheet-btn" aria-label="Close" onClick={() => setRailOpen(false)}>
              <X />
            </Button>
          </div>
          {TABS.map(({ id }) => (
            <TabsContent key={id} value={id} className="flex min-h-0 flex-col">
              {railTab === id && <RailContent tab={id} />}
            </TabsContent>
          ))}
        </Tabs>
      </section>
    </>
  );
}

export function LeftRail() {
  const { railOpen, railTab, setRailOpen, focusMode } = useViewer();
  const { tier, isPhone } = useViewport();

  if (!railOpen || (focusMode && !isPhone)) return null;
  if (isPhone) return <PhoneSheet />;

  const current = TABS.find((t) => t.id === railTab) ?? TABS[0];

  if (tier === "tablet-narrow") {
    return (
      <>
        <div
          data-testid="panel-backdrop"
          className="absolute inset-0 z-20 bg-black/25 animate-in fade-in-0"
          onClick={() => setRailOpen(false)}
        />
        <aside
          aria-label={current.label}
          data-testid="left-sidebar"
          data-layout="drawer"
          className="absolute inset-y-0 left-0 z-25 flex flex-col border-r border-border bg-background shadow-xl animate-in slide-in-from-left duration-200"
          style={{ width: RAIL_PANEL_WIDTH }}
        >
          <SidebarBody />
        </aside>
      </>
    );
  }

  return (
    <aside
      aria-label={current.label}
      data-testid="left-sidebar"
      data-layout="docked"
      className="flex h-full shrink-0 flex-col border-r border-border bg-background"
      style={{ width: RAIL_PANEL_WIDTH }}
    >
      <SidebarBody />
    </aside>
  );
}
