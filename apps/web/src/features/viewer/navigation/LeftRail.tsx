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
      <div className="tw:flex tw:h-10 tw:shrink-0 tw:items-center tw:gap-1 tw:border-b tw:border-border tw:px-2">
        <Tabs
          value={railTab}
          onValueChange={(t) => (t === "search" ? focusSearch() : openRail(t as RailTab))}
          className="tw:min-w-0 tw:flex-1 tw:gap-0"
        >
          <TabsList className="tw:h-7 tw:w-full">
            {TABS.map(({ id, label, short, keys }) => (
              <Tip key={id} label={`${label} (${shortcutText(keys)})`} side="bottom">
                <TabsTrigger value={id} className="tw:px-1.5 tw:text-xs">
                  {short}
                </TabsTrigger>
              </Tip>
            ))}
          </TabsList>
        </Tabs>
        <Tip label="Close sidebar" side="bottom">
          <Button variant="ghost" size="icon-sm" className="tw:size-7 tw:shrink-0" aria-label="Close sidebar" onClick={() => setRailOpen(false)}>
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
      <div className="tw:fixed tw:inset-0 tw:z-[1060] tw:bg-black/30 tw:animate-in tw:fade-in-0" onClick={() => setRailOpen(false)} />
      <section
        aria-label="Pages, contents and search"
        className="pp-ui tw:fixed tw:inset-x-0 tw:bottom-0 tw:z-[1070] tw:flex tw:h-[min(80dvh,calc(100dvh-2.5rem))] tw:flex-col tw:rounded-t-2xl tw:border-t tw:border-border tw:bg-background tw:pb-[env(safe-area-inset-bottom)] tw:shadow-2xl tw:animate-in tw:slide-in-from-bottom"
      >
        <div className="tw:mx-auto tw:mt-2 tw:h-1 tw:w-10 tw:shrink-0 tw:rounded-full tw:bg-muted-foreground/30" aria-hidden />
        <Tabs
          value={railTab}
          onValueChange={(t) => (t === "search" ? focusSearch() : openRail(t as RailTab))}
          className="tw:min-h-0 tw:flex-1 tw:gap-0"
        >
          <div className="tw:flex tw:items-center tw:gap-2 tw:border-b tw:border-border tw:px-3 tw:py-2">
            <TabsList className="tw:h-11 tw:flex-1">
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
            <TabsContent key={id} value={id} className="tw:flex tw:min-h-0 tw:flex-col">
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
          className="tw:absolute tw:inset-0 tw:z-20 tw:bg-black/25 tw:animate-in tw:fade-in-0"
          onClick={() => setRailOpen(false)}
        />
        <aside
          aria-label={current.label}
          data-testid="left-sidebar"
          data-layout="drawer"
          className="pp-ui tw:absolute tw:inset-y-0 tw:left-0 tw:z-25 tw:flex tw:flex-col tw:border-r tw:border-border tw:bg-background tw:shadow-xl tw:animate-in tw:slide-in-from-left tw:duration-200"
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
      className="pp-ui tw:flex tw:h-full tw:shrink-0 tw:flex-col tw:border-r tw:border-border tw:bg-background"
      style={{ width: RAIL_PANEL_WIDTH }}
    >
      <SidebarBody />
    </aside>
  );
}
