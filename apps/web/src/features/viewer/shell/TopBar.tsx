/**
 * The viewer's top bar: back to the library, the title, collaborators, and the document
 * actions (share, cite, export, theme, AI and chat). Below `md` the secondary actions
 * fold into a "more" menu.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  BotMessageSquare,
  FileDown,
  MessagesSquare,
  Moon,
  MoreHorizontal,
  Quote,
  Share2,
  Sun,
} from "lucide-react";

import { Button } from "../../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { Tip } from "../../../components/ui/tooltip";
import { listDocumentShares } from "../../../lib/api";
import { cn } from "../../../lib/utils";
import { ExportList } from "../../export/ExportList";
import { isActive, type ExportItem } from "../../export/useExports";
import { useViewer, type PanelTab } from "../store";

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
    <div className="tw:hidden tw:items-center tw:-space-x-1.5 tw:lg:flex" aria-label={`${people.length} people have access`}>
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

export function TopBar({
  onShare,
  onCite,
  onExport,
  exports,
  exportActions,
  sharesVersion,
}: {
  onShare: () => void;
  onCite: () => void;
  onExport: () => void;
  exports: ExportItem[];
  exportActions: Omit<React.ComponentProps<typeof ExportList>, "exports">;
  sharesVersion: number;
}) {
  const { doc, me, theme, setTheme, panelOpen, tab, openPanel, setPanelOpen } = useViewer();
  const [people, setPeople] = useState<Collaborator[]>([]);
  const title = doc.extracted_title || doc.title;
  const back = doc.folder && doc.my_role === "owner" ? `/library/f/${doc.folder}` : "/library";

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

  const togglePanel = (t: PanelTab) => (panelOpen && tab === t ? setPanelOpen(false) : openPanel(t));
  const running = exports.filter(isActive).length;

  return (
    <header className="pp-ui tw:flex tw:h-12 tw:shrink-0 tw:items-center tw:gap-1 tw:border-b tw:border-border tw:bg-background tw:px-2 tw:pt-[env(safe-area-inset-top)] tw:text-foreground">
      <Tip label="Back to library">
        <Button variant="ghost" size="icon-sm" asChild>
          <Link to={back} aria-label="Back to library">
            <ArrowLeft />
          </Link>
        </Button>
      </Tip>
      <h1 className="tw:min-w-0 tw:flex-1 tw:truncate tw:px-1 tw:text-sm tw:font-semibold" title={title}>
        {title}
      </h1>

      <Avatars people={people} />

      {/* md+: every action as a button */}
      <div className="tw:hidden tw:items-center tw:gap-0.5 tw:md:flex">
        <Tip label="Share">
          <Button variant="ghost" size="sm" onClick={onShare}>
            <Share2 /> Share
          </Button>
        </Tip>
        <Tip label="Cite">
          <Button variant="ghost" size="icon-sm" aria-label="Cite" onClick={onCite}>
            <Quote />
          </Button>
        </Tip>
        <Tip label="Export PDF">
          <Button variant="ghost" size="icon-sm" aria-label="Export PDF" onClick={onExport}>
            <FileDown />
          </Button>
        </Tip>
      </div>

      {exports.length > 0 && (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Exports" className="tw:relative">
              <FileDown />
              {running > 0 && (
                <span className="tw:absolute tw:top-0.5 tw:right-0.5 tw:flex tw:size-3.5 tw:items-center tw:justify-center tw:rounded-full tw:bg-primary tw:text-[9px] tw:text-primary-foreground">
                  {running}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="tw:w-80 tw:p-2">
            <div className="tw:px-2 tw:pb-1 tw:text-xs tw:font-medium tw:text-muted-foreground">Exports</div>
            <ExportList exports={exports} {...exportActions} />
          </PopoverContent>
        </Popover>
      )}

      <Tip label={theme === "dark" ? "Light theme" : "Dark theme"}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={theme === "dark" ? "Light theme" : "Dark theme"}
          className="tw:hidden tw:md:inline-flex"
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        >
          {theme === "dark" ? <Sun /> : <Moon />}
        </Button>
      </Tip>

      <div className="tw:mx-1 tw:hidden tw:h-5 tw:w-px tw:bg-border tw:md:block" />

      <Tip label="Ask PaperPal">
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={panelOpen && tab === "ai"}
          className={cn(panelOpen && tab === "ai" && "tw:bg-accent")}
          onClick={() => togglePanel("ai")}
        >
          <BotMessageSquare /> <span className="tw:hidden tw:sm:inline">AI</span>
        </Button>
      </Tip>
      <Tip label="Chat with collaborators">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Chat"
          aria-pressed={panelOpen && tab === "chat"}
          className={cn(panelOpen && tab === "chat" && "tw:bg-accent")}
          onClick={() => togglePanel("chat")}
        >
          <MessagesSquare />
        </Button>
      </Tip>

      {/* phones: the rest in a menu */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="More" className="tw:md:hidden">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onShare}>
            <Share2 /> Share
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onCite}>
            <Quote /> Cite
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onExport}>
            <FileDown /> Export PDF
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? <Sun /> : <Moon />} {theme === "dark" ? "Light theme" : "Dark theme"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
