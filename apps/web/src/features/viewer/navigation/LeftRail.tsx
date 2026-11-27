/**
 * The left rail (specs/viewer.md §3): a strip of buttons (thumbnails, contents, search, and the
 * shortcuts sheet) and, when one is picked, its panel beside the pages. Its tab and open state
 * are remembered. Below `md` it is a bottom sheet with the same tabs, opened from the top bar.
 */
import { Keyboard, GalleryVerticalEnd, TableOfContents, Search, X, type LucideIcon } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { Tip } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";
import { shortcutText } from "../commands/keys";
import { useIsPhone } from "../shell/RightPanel";
import { useViewer, type RailTab } from "../store";
import { OutlinePanel } from "./OutlinePanel";
import { SearchPanel } from "./SearchPanel";
import { Thumbnails } from "./Thumbnails";

const TABS: { id: RailTab; label: string; short: string; icon: LucideIcon; keys: string }[] = [
  { id: "thumbnails", label: "Page thumbnails", short: "Pages", icon: GalleryVerticalEnd, keys: "Alt+1" },
  { id: "outline", label: "Contents", short: "Contents", icon: TableOfContents, keys: "Alt+2" },
  { id: "search", label: "Search", short: "Search", icon: Search, keys: "Mod+F" },
];

export const RAIL_PANEL_WIDTH = 264;

function RailContent({ tab }: { tab: RailTab }) {
  if (tab === "thumbnails") return <Thumbnails />;
  if (tab === "outline") return <OutlinePanel />;
  return <SearchPanel />;
}

function PhoneSheet() {
  const { railTab, openRail, setRailOpen } = useViewer();
  return (
    <>
      <div className="tw:fixed tw:inset-0 tw:z-[1060] tw:bg-black/30 tw:animate-in tw:fade-in-0" onClick={() => setRailOpen(false)} />
      <section
        aria-label="Pages, contents and search"
        className="pp-ui tw:fixed tw:inset-x-0 tw:bottom-0 tw:z-[1070] tw:flex tw:h-[80dvh] tw:flex-col tw:rounded-t-2xl tw:border-t tw:border-border tw:bg-background tw:shadow-2xl tw:animate-in tw:slide-in-from-bottom"
      >
        <div className="tw:mx-auto tw:mt-2 tw:h-1 tw:w-10 tw:shrink-0 tw:rounded-full tw:bg-muted-foreground/30" aria-hidden />
        <Tabs value={railTab} onValueChange={(t) => openRail(t as RailTab)} className="tw:min-h-0 tw:flex-1 tw:gap-0">
          <div className="tw:flex tw:items-center tw:gap-2 tw:border-b tw:border-border tw:px-3 tw:py-2">
            <TabsList className="tw:flex-1">
              {TABS.map(({ id, short, icon: Icon }) => (
                <TabsTrigger key={id} value={id}>
                  <Icon /> {short}
                </TabsTrigger>
              ))}
            </TabsList>
            <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={() => setRailOpen(false)}>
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
  const { railOpen, railTab, openRail, setRailOpen, setShortcutsOpen, focusSearch, focusMode } = useViewer();
  const phone = useIsPhone();

  if (phone) return railOpen ? <PhoneSheet /> : null;
  if (focusMode) return null;

  const current = TABS.find((t) => t.id === railTab) ?? TABS[0];
  return (
    <div className="pp-ui tw:flex tw:h-full tw:shrink-0">
      <nav aria-label="Document navigation" className="tw:flex tw:w-11 tw:flex-col tw:items-center tw:gap-1 tw:border-r tw:border-border tw:bg-background tw:py-2">
        {TABS.map(({ id, label, icon: Icon, keys }) => {
          const active = railOpen && railTab === id;
          return (
            <Tip key={id} label={`${label} (${shortcutText(keys)})`} side="right">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={label}
                aria-pressed={active}
                className={cn(active && "tw:bg-accent tw:text-primary")}
                onClick={() => {
                  if (active) setRailOpen(false);
                  else if (id === "search") focusSearch();
                  else openRail(id);
                }}
              >
                <Icon />
              </Button>
            </Tip>
          );
        })}
        <div className="tw:flex-1" />
        <Tip label="Keyboard shortcuts (?)" side="right">
          <Button variant="ghost" size="icon-sm" aria-label="Keyboard shortcuts" onClick={() => setShortcutsOpen(true)}>
            <Keyboard />
          </Button>
        </Tip>
      </nav>
      {railOpen && (
        <aside
          aria-label={current.label}
          className="tw:flex tw:h-full tw:flex-col tw:border-r tw:border-border tw:bg-background"
          style={{ width: RAIL_PANEL_WIDTH }}
        >
          <div className="tw:flex tw:h-10 tw:shrink-0 tw:items-center tw:justify-between tw:border-b tw:border-border tw:pr-1 tw:pl-3">
            <h2 className="tw:text-sm tw:font-semibold">{current.label}</h2>
            <Button variant="ghost" size="icon-sm" aria-label={`Close ${current.label.toLowerCase()}`} onClick={() => setRailOpen(false)}>
              <X />
            </Button>
          </div>
          <RailContent tab={current.id} />
        </aside>
      )}
    </div>
  );
}
