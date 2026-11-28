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
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  BookOpen,
  Command,
  Download,
  Ellipsis,
  FileOutput,
  GalleryVerticalEnd,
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
import { Popover, PopoverAnchor, PopoverContent } from "../../../components/ui/popover";
import { Separator } from "../../../components/ui/separator";
import { Tip } from "../../../components/ui/tooltip";
import { listDocumentShares } from "../../../lib/api";
import { cn } from "../../../lib/utils";
import { ExportList } from "../../export/ExportList";
import { isActive, type ExportItem } from "../../export/useExports";
import { shortcutText as keys } from "../commands/keys";
import { useOptionalAnnotationRows } from "../annotations/useAnnotationSync";
import { useColorMeanings } from "../annotations/ColorMeanings";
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
      className="tw:flex tw:size-4 tw:items-center tw:justify-center tw:rounded-full tw:text-[8px] tw:leading-none tw:font-semibold tw:ring-1 tw:ring-black/15"
      style={{ background: paper, color: ink }}
    >
      A
    </span>
  );
}

type Person = { id: number; username: string; first_name?: string; last_name?: string };
type Collaborator = { user: Person; role: string };

function initials(p: Person) {
  if (p.first_name && p.last_name) return (p.first_name[0] + p.last_name[0]).toUpperCase();
  return p.username.slice(0, 2).toUpperCase();
}

const AVATAR_COLORS = ["#E8590C", "#1C7ED6", "#2F9E44", "#AE3EC9", "#0C8599", "#D6336C", "#5F3DC4"];

function Avatars({ people }: { people: Collaborator[] }) {
  if (people.length < 2) return null;
  const shown = people.slice(0, 4);
  return (
    <div className="tw:mr-1 tw:hidden tw:items-center tw:-space-x-1.5 tw:lg:flex" aria-label={`${people.length} people have access`}>
      {shown.map(({ user, role }) => (
        <Tip key={`${user.id}-${user.username}`} label={`${user.first_name || user.username} · ${role}`}>
          <span
            className="tw:flex tw:size-7 tw:items-center tw:justify-center tw:rounded-full tw:text-[10px] tw:font-semibold tw:text-white tw:ring-2 tw:ring-background"
            style={{ background: AVATAR_COLORS[(user.id || user.username.length) % AVATAR_COLORS.length] }}
          >
            {initials(user)}
          </span>
        </Tip>
      ))}
      {people.length > shown.length && (
        <span className="tw:flex tw:size-7 tw:items-center tw:justify-center tw:rounded-full tw:bg-muted tw:text-[10px] tw:font-semibold tw:ring-2 tw:ring-background">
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
    let alive = true;
    listDocumentShares(doc.id)
      .then((shares: Collaborator[]) => {
        if (!alive) return;
        const owner: Collaborator =
          doc.my_role === "owner"
            ? { user: { id: me.id, username: me.username, first_name: me.first_name, last_name: me.last_name }, role: "owner" }
            : { user: { id: 0, username: doc.owner }, role: "owner" };
        setPeople([owner, ...shares]);
      })
      .catch(() => setPeople([]));
    return () => {
      alive = false;
    };
  }, [doc.id, doc.my_role, doc.owner, me, sharesVersion]);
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
  const { openEditor: openColorMeanings } = useColorMeanings();
  const { isPhone: phone } = useViewport();
  const unreadCount = useOptionalAnnotationRows()?.unreadCount ?? 0;
  const people = useCollaborators(sharesVersion);
  const title = doc.extracted_title || doc.title;
  const back = doc.folder && doc.my_role === "owner" ? `/library/f/${doc.folder}` : "/library";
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
        "pp-ui tw:z-30 tw:flex tw:h-12 tw:shrink-0 tw:items-center tw:gap-1 tw:border-b tw:border-border tw:px-2 tw:text-foreground",
        floating
          ? cn(
              "tw:absolute tw:inset-x-0 tw:top-0 tw:pt-[env(safe-area-inset-top)] tw:transition-transform tw:duration-200 tw:ease-out",
              // Solid background on phones avoids a full-width GPU backdrop-blur pass over the live PDF canvas every frame.
              phone ? "tw:bg-background" : "tw:bg-background/95 tw:backdrop-blur",
            )
          : "tw:relative tw:bg-background",
        floating && barHidden && "tw:-translate-y-full tw:shadow-none",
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
              className={cn(railOpen && "tw:bg-accent tw:text-primary")}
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
              className={cn(searchOpen && "tw:bg-accent tw:text-primary")}
              onClick={() => (searchOpen ? setRailOpen(false) : focusSearch())}
            >
              <Search />
            </Button>
          </Tip>
        </>
      )}

      <h1 className="tw:min-w-0 tw:flex-1 tw:truncate tw:px-1 tw:text-sm tw:font-semibold" title={title}>
        {title}
      </h1>

      {focusMode && (
        <Button variant="secondary" size="sm" onClick={() => setFocusMode(false)}>
          <Minimize2 /> <span className="tw:hidden tw:sm:inline">Leave focus mode</span>
        </Button>
      )}

      {!phone && (
        <>
          <PanelSwitcher />
          {!focusMode && <Separator orientation="vertical" className="tw:mx-1 tw:data-[orientation=vertical]:h-5" />}
          <Avatars people={people} />
          <Tip label={shareLabel} side="bottom">
            <Button variant="ghost" size="icon-sm" aria-label={shareLabel} onClick={onShare}>
              <ShareIcon />
            </Button>
          </Tip>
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
            className={cn("pp-top-btn tw:relative", panelOpen && "tw:bg-accent tw:text-primary")}
            onClick={() => setPanelOpen(!panelOpen)}
          >
            <PanelRight />
            {showPhoneUnread && (
              <span
                data-testid="phone-panels-unread"
                aria-hidden
                className="tw:pointer-events-none tw:absolute tw:top-1.5 tw:right-1.5 tw:size-2 tw:rounded-full tw:bg-primary tw:ring-2 tw:ring-background"
              />
            )}
          </Button>
        </>
      )}

      <Popover open={exportsOpen && exports.length > 0} onOpenChange={onExportsOpenChange}>
        <DropdownMenu>
          <PopoverAnchor asChild>
            {/* data-pinned keeps the bar out while the export list is open (AutoHideBar). */}
            <span className="tw:relative tw:inline-flex" data-pinned={(exportsOpen && exports.length > 0) || undefined}>
              <Tip label="More" side="bottom">
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" className="pp-top-btn tw:data-[state=open]:bg-accent" aria-label="More">
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
              </Tip>
              {running > 0 && (
                <span
                  aria-label={`${running} export${running > 1 ? "s" : ""} in progress`}
                  className="tw:pointer-events-none tw:absolute tw:top-0.5 tw:right-0.5 tw:flex tw:size-3.5 tw:items-center tw:justify-center tw:rounded-full tw:bg-primary tw:text-[9px] tw:font-semibold tw:text-primary-foreground tw:ring-2 tw:ring-background"
                >
                  {running}
                </span>
              )}
            </span>
          </PopoverAnchor>
          <DropdownMenuContent align="end" className="tw:w-64">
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
              <DropdownMenuSubContent className="tw:w-40">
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
          </DropdownMenuContent>
        </DropdownMenu>
        <PopoverContent
          align="end"
          className="tw:w-80 tw:p-2"
          aria-label="Exports"
          // It opens as the export dialog closes, which hands the focus back elsewhere: only a
          // click outside or Escape closes it.
          onFocusOutside={(e) => e.preventDefault()}
        >
          <div className="tw:px-2 tw:pb-1 tw:text-xs tw:font-medium tw:text-muted-foreground">Exports</div>
          <ExportList exports={exports} {...exportActions} />
        </PopoverContent>
      </Popover>
    </header>
  );
}
