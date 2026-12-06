/**
 * The viewer's unified top bar (specs/viewer.md §3, Phase 7b):
 * - Desktop & tablet (>= 768px, outside focus mode): static 48 px header row above the workspace
 *   so scrolling never causes bar jitter or vertical panel jumps.
 *   Left zone: Back, Left sidebar toggle, Search, Document title.
 *   Right zone: compact segmented PanelSwitcher (AI, Notes, Annotations, Comments), divider,
 *   collaborator avatars (lg+), Share icon button ("Shared with you" for sharees), and ⋯ menu
 *   (with export progress badge).
 * - Focus mode & phones (< 768px): floating (`absolute inset-x-0 top-0`) and auto-hiding via
 *   AutoHideBar. Phones show Back, title, Search, Workspace panel button (with unread comments
 *   dot when closed), and ⋯.
 */
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ArrowLeft,
  BookOpen,
  Command,
  Compass,
  Download,
  Ellipsis,
  FileOutput,
  GalleryVerticalEnd,
  HelpCircle,
  Keyboard,
  Minimize2,
  Palette,
  PanelLeft,
  PanelRight,
  Search,
  Share2,
  SunMoon,
  TableOfContents,
  TextQuote,
  Users,
} from "lucide-react";

import { Button } from "../../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { Separator } from "../../../components/ui/separator";
import { Tip } from "../../../components/ui/tooltip";
import { listDocumentShares } from "../../../lib/api";
import { displayName, userInitials } from "../../../lib/auth";
import { cn } from "../../../lib/utils";
import { ExportList } from "../../export/ExportList";
import { isActive, type ExportItem } from "../../export/useExports";
import { useOptionalGuide } from "../../guide/GuideContext";
import { shortcutText as keys } from "../commands/keys";
import { useOptionalAnnotationRows } from "../annotations/useAnnotationSync";
import { useColorMeanings } from "../annotations/ColorMeanings";
import { resolveViewerBackUrl } from "../navigation/viewerRoute";
import { THEMES, useViewer, type Theme } from "../store";
import { useViewport } from "./layout";
import { PanelSwitcher } from "./PanelSwitcher";

/** Each theme as a swatch of its paper and ink, like a reading app's theme picker. */
const THEME_META: Record<Theme, { label: string; paper: string; ink: string }> = {
  light: { label: "Light", paper: "#ffffff", ink: "#27272a" },
  sepia: { label: "Sepia", paper: "#f4ecd8", ink: "#5b4636" },
  dark: { label: "Dark", paper: "#232326", ink: "#f4f4f5" },
};

function ThemeSwatch({ theme }: { theme: Theme }) {
  const { paper, ink } = THEME_META[theme];
  return (
    <span
      aria-hidden
      className="flex size-4 items-center justify-center rounded-full text-[8px] leading-none font-semibold ring-1 ring-black/15"
      style={{ background: paper, color: ink }}
    >
      A
    </span>
  );
}

type Person = {
  id: number;
  username: string;
  first_name?: string;
  last_name?: string;
  display_name?: string;
};
type Collaborator = { user: Person; role: string };

function personLabel(p: Person): string {
  return p.display_name?.trim() || displayName(p);
}

const AVATAR_COLORS = ["#E8590C", "#1C7ED6", "#2F9E44", "#AE3EC9", "#0C8599", "#D6336C", "#5F3DC4"];

function Avatars({ people }: { people: Collaborator[] }) {
  if (people.length < 2) return null;
  const shown = people.slice(0, 4);
  return (
    <div className="mr-1 hidden items-center -space-x-1.5 lg:flex" aria-label={`${people.length} people have access`}>
      {shown.map(({ user, role }) => {
        const label = personLabel(user);
        return (
          <Tip key={`${user.id}-${user.username}`} label={`${label} · ${role}`}>
            <span
              className="flex size-7 items-center justify-center rounded-full text-[10px] font-semibold text-white ring-2 ring-background"
              style={{ background: AVATAR_COLORS[(user.id || user.username.length) % AVATAR_COLORS.length] }}
            >
              {userInitials(label)}
            </span>
          </Tip>
        );
      })}
      {people.length > shown.length && (
        <span className="flex size-7 items-center justify-center rounded-full bg-muted text-[10px] font-semibold ring-2 ring-background">
          +{people.length - shown.length}
        </span>
      )}
    </div>
  );
}

function useCollaborators(sharesVersion: number) {
  const { doc, me } = useViewer();
  const [people, setPeople] = useState<Collaborator[]>([]);
  useEffect(() => {
    // Unshared owned documents have no collaborators; skip the round-trip unless shares changed.
    if (doc.my_role === "owner" && !doc.is_shared && sharesVersion === 0) {
      setPeople([]);
      return;
    }
    let alive = true;
    listDocumentShares(doc.id)
      .then((shares: Collaborator[]) => {
        if (!alive) return;
        const owner: Collaborator =
          doc.my_role === "owner"
            ? { user: { id: me.id, username: me.username, first_name: me.first_name, last_name: me.last_name }, role: "owner" }
            : { user: { id: 0, username: doc.owner, display_name: doc.owner_display_name }, role: "owner" };
        setPeople([owner, ...shares]);
      })
      .catch(() => setPeople([]));
    return () => {
      alive = false;
    };
  }, [doc.id, doc.is_shared, doc.my_role, doc.owner, doc.owner_display_name, me, sharesVersion]);
  return people;
}

/** The menu item hint for a shortcut, in the menu's right-hand column. */
function Keys({ k }: { k: string }) {
  return <DropdownMenuShortcut>{keys(k)}</DropdownMenuShortcut>;
}

export function TopBar({
  onShare,
  onCite,
  onExport,
  exports,
  exportActions,
  exportsOpen,
  onExportsOpenChange,
  sharesVersion,
}: {
  onShare: () => void;
  onCite: () => void;
  onExport: () => void;
  exports: ExportItem[];
  exportActions: Omit<React.ComponentProps<typeof ExportList>, "exports">;
  /** The export list, a popover under ⋯ (it opens by itself when an export starts). */
  exportsOpen: boolean;
  onExportsOpenChange: (open: boolean) => void;
  sharesVersion: number;
}) {
  const {
    doc,
    role,
    theme,
    setTheme,
    railOpen,
    railTab,
    setRailOpen,
    openRail,
    focusSearch,
    panelOpen,
    setPanelOpen,
    barHidden,
    focusMode,
    setFocusMode,
    setPaletteOpen,
    setShortcutsOpen,
  } = useViewer();
  const location = useLocation();
  const guide = useOptionalGuide();
  const [helpOpen, setHelpOpen] = useState(false);
  const { openEditor: openColorMeanings } = useColorMeanings();
  const { isPhone: phone } = useViewport();
  const unreadCount = useOptionalAnnotationRows()?.unreadCount ?? 0;
  const people = useCollaborators(sharesVersion);
  const title = doc.extracted_title || doc.title;
  const back = resolveViewerBackUrl(doc, location.state);
  const owner = role === "owner";
  const running = exports.filter(isActive).length;
  const shareLabel = owner ? "Share" : "Shared with you";
  const ShareIcon = owner ? Share2 : Users;
  const floating = focusMode || phone;
  const searchOpen = railOpen && railTab === "search" && !focusMode;
  const showPhoneUnread = phone && unreadCount > 0 && !panelOpen;

  return (
    <header
      data-topbar
      data-floating={floating || undefined}
      data-hidden={(floating && barHidden) || undefined}
      className={cn(
        " z-30 flex h-12 shrink-0 items-center gap-1 border-b border-border px-2 text-foreground",
        floating
          ? cn(
              "absolute inset-x-0 top-0 pt-[env(safe-area-inset-top)] transition-transform duration-200 ease-out",
              // Solid background on phones avoids a full-width GPU backdrop-blur pass over the live PDF canvas every frame.
              phone ? "bg-background" : "bg-background/95 backdrop-blur",
            )
          : "relative bg-background",
        floating && barHidden && "-translate-y-full shadow-none",
      )}
    >
      <Tip label="Back to library" side="bottom">
        <Button variant="ghost" size="icon-sm" className="pp-top-btn" asChild>
          <Link to={back} aria-label="Back to library">
            <ArrowLeft />
          </Link>
        </Button>
      </Tip>

      {!phone && !focusMode && (
        <>
          <Tip label={`Document sidebar (${keys("Alt+1")} / ${keys("Alt+2")})`} side="bottom">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Document sidebar"
              aria-pressed={railOpen}
              className={cn(railOpen && "bg-accent text-primary")}
              onClick={() => setRailOpen(!railOpen)}
            >
              <PanelLeft />
            </Button>
          </Tip>
          <Tip label={`Search (${keys("Mod+F")})`} side="bottom">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Search in document"
              aria-pressed={searchOpen}
              className={cn(searchOpen && "bg-accent text-primary")}
              onClick={() => (searchOpen ? setRailOpen(false) : focusSearch())}
            >
              <Search />
            </Button>
          </Tip>
        </>
      )}

      <h1 className="min-w-0 flex-1 truncate px-1 text-sm font-semibold" title={title}>
        {title}
      </h1>

      {focusMode && (
        <Button variant="secondary" size="sm" onClick={() => setFocusMode(false)}>
          <Minimize2 /> <span className="hidden sm:inline">Leave focus mode</span>
        </Button>
      )}

      {!phone && (
        <>
          <PanelSwitcher />
          {!focusMode && <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-5" />}
          <Avatars people={people} />
          <Tip label={shareLabel} side="bottom">
            <Button variant="ghost" size="icon-sm" aria-label={shareLabel} onClick={onShare}>
              <ShareIcon />
            </Button>
          </Tip>
          <Popover open={helpOpen} onOpenChange={setHelpOpen}>
            <span className="relative inline-flex" data-pinned={helpOpen || undefined}>
              <Tip label="Help & guide" side="bottom">
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Help and guide"
                    aria-expanded={helpOpen}
                    data-guide-anchor="help"
                    className="data-[state=open]:bg-accent"
                  >
                    <HelpCircle />
                  </Button>
                </PopoverTrigger>
              </Tip>
            </span>
            <PopoverContent align="end" side="bottom" sideOffset={8} className="w-56 p-1.5">
              <button
                type="button"
                onClick={() => {
                  setHelpOpen(false);
                  guide?.startGuide("viewer");
                }}
                className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-accent"
              >
                <Compass className="size-4 text-muted-foreground" aria-hidden />
                <span>Start viewer guide</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setHelpOpen(false);
                  setShortcutsOpen(true);
                }}
                className="flex w-full items-center justify-between gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-accent"
              >
                <span className="inline-flex items-center gap-2.5">
                  <Keyboard className="size-4 text-muted-foreground" aria-hidden />
                  <span>Keyboard shortcuts</span>
                </span>
                <span className="text-xs text-muted-foreground">{keys("?")}</span>
              </button>
            </PopoverContent>
          </Popover>
        </>
      )}

      {phone && (
        <>
          <Button variant="ghost" size="icon-sm" className="pp-top-btn" aria-label="Search in document" onClick={() => focusSearch()}>
            <Search />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Workspace panels"
            aria-pressed={panelOpen}
            data-unread-count={unreadCount}
            className={cn("pp-top-btn relative", panelOpen && "bg-accent text-primary")}
            onClick={() => setPanelOpen(!panelOpen)}
          >
            <PanelRight />
            {showPhoneUnread && (
              <span
                data-testid="phone-panels-unread"
                aria-hidden
                className="pointer-events-none absolute top-1.5 right-1.5 size-2 rounded-full bg-primary ring-2 ring-background"
              />
            )}
          </Button>
        </>
      )}

      <Popover open={exportsOpen && exports.length > 0} onOpenChange={onExportsOpenChange}>
        <DropdownMenu>
          <PopoverAnchor asChild>
            {/* data-pinned keeps the bar out while the export list is open (AutoHideBar). */}
            <span className="relative inline-flex" data-pinned={(exportsOpen && exports.length > 0) || undefined}>
              <Tip label="More" side="bottom">
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    data-guide="viewer-more"
                    data-guide-anchor="help-phone"
                    className="pp-top-btn data-[state=open]:bg-accent"
                    aria-label="More"
                  >
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
              </Tip>
              {running > 0 && (
                <span
                  aria-label={`${running} export${running > 1 ? "s" : ""} in progress`}
                  className="pointer-events-none absolute top-0.5 right-0.5 flex size-3.5 items-center justify-center rounded-full bg-primary text-[9px] font-semibold text-primary-foreground ring-2 ring-background"
                >
                  {running}
                </span>
              )}
            </span>
          </PopoverAnchor>
          <DropdownMenuContent align="end" className="w-64">
            {phone && (
              <>
                <DropdownMenuItem onSelect={onShare}>
                  <ShareIcon /> {shareLabel}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onSelect={onCite}>
              <TextQuote /> Cite
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onExport}>
              <FileOutput /> Export PDF
            </DropdownMenuItem>
            {exports.length > 0 && (
              <DropdownMenuItem onSelect={() => onExportsOpenChange(true)}>
                <Download /> Exports
                <DropdownMenuShortcut>{running > 0 ? `${running} running` : exports.length}</DropdownMenuShortcut>
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            {phone && (
              <>
                <DropdownMenuItem onSelect={() => openRail("thumbnails")}>
                  <GalleryVerticalEnd /> Pages
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openRail("outline")}>
                  <TableOfContents /> Contents
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <SunMoon /> Theme
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-40">
                <DropdownMenuRadioGroup value={theme} onValueChange={(t) => setTheme(t as Theme)}>
                  {THEMES.map((t) => (
                    <DropdownMenuRadioItem key={t} value={t}>
                      <ThemeSwatch theme={t} /> {THEME_META[t].label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem onSelect={openColorMeanings}>
              <Palette /> Colour meanings
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setFocusMode(!focusMode)}>
              <BookOpen /> {focusMode ? "Leave focus mode" : "Focus mode"}
              {!phone && <Keys k="F" />}
            </DropdownMenuItem>
            {!phone && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setShortcutsOpen(true)}>
                  <Keyboard /> Keyboard shortcuts
                  <Keys k="?" />
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setPaletteOpen(true)}>
                  <Command /> Commands
                  <Keys k="Mod+K" />
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => guide?.startGuide("viewer")}>
              <Compass /> Start viewer guide
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <PopoverContent
          align="end"
          className="w-80 p-2"
          aria-label="Exports"
          // It opens as the export dialog closes, which hands the focus back elsewhere: only a
          // click outside or Escape closes it.
          onFocusOutside={(e) => e.preventDefault()}
        >
          <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">Exports</div>
          <ExportList exports={exports} {...exportActions} />
        </PopoverContent>
      </Popover>
    </header>
  );
}
