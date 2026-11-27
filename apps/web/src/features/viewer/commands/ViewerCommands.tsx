/**
 * The viewer's keyboard shortcuts, its command palette (Ctrl/⌘+K) and its shortcuts sheet (?),
 * all from one list of commands (useViewerCommands).
 */
import { Fragment, useEffect, useRef, useState } from "react";
import { Hash, Search } from "lucide-react";
import { useStage, useStageState } from "@embedpdf/react/stage";

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "../../../components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../../components/ui/dialog";
import { useViewer } from "../store";
import { commandScore, isMac, isTypingTarget, keyLabels, matchesKey } from "./keys";
import { COMMAND_GROUPS, useViewerCommands, type DocumentActions, type ViewerCommand } from "./useViewerCommands";

/** Space presses a focused button or link: leave it to them. */
const PRESS_KEYS = new Set(["Space", "Shift+Space"]);
/** Keys that move within a tab list, tree, menu, slider or radio group: leave them to it. */
const MOVE_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
const MOVES_WITH_KEYS = "[role=tablist], [role=tree], [role=radiogroup], [role=slider], [role=separator], [role=listbox], [role=menu], [role=grid]";

function useShortcuts(commands: ViewerCommand[], setPaletteOpen: (open: boolean) => void) {
  const latest = useRef(commands);
  useEffect(() => {
    latest.current = commands;
  }, [commands]);

  useEffect(() => {
    const mac = isMac();
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      // Ctrl/⌘+K in the palette closes it; while it fades out, it opens it again.
      const palette = latest.current.find((c) => c.id === "help:palette");
      const inPalette = target?.closest?.("[role=dialog]:has([cmdk-root])");
      if (palette && inPalette && palette.keys?.some((k) => matchesKey(e, k, mac))) {
        e.preventDefault();
        setPaletteOpen(inPalette.getAttribute("data-state") === "closed");
        return;
      }
      // An open dialog or menu (the palette, a share dialog, a dropdown) has the keyboard to
      // itself; one that is fading out (Radix's data-state="closed") no longer does.
      const overlay = target?.closest?.("[role=dialog], [role=alertdialog], [role=menu], [role=listbox]");
      if (overlay && overlay.getAttribute("data-state") !== "closed") return;
      // A text field in a dialog that is going away isn't being typed in any more.
      const typing = !overlay && isTypingTarget(target);
      const onButton = !!target?.closest?.("button, a[href], [role=button], [role=tab], [role=treeitem], [role=option], [role=radio]");
      const inWidget = !!target?.closest?.(MOVES_WITH_KEYS);
      for (const command of latest.current) {
        const spec = command.keys?.find((k) => matchesKey(e, k, mac));
        if (!spec) continue;
        if (command.enabled === false) return;
        // In a text field only a command's Ctrl/⌘/Alt and F-key shortcuts work: "/" still types.
        if (typing && !(command.whileTyping && /(^|\+)(Mod|Ctrl|Alt)\+|^(Shift\+)?F\d+$/.test(spec))) return;
        if ((onButton && PRESS_KEYS.has(spec)) || (inWidget && MOVE_KEYS.has(spec))) return;
        if (e.repeat && !command.repeat) {
          e.preventDefault();
          return;
        }
        e.preventDefault();
        command.run();
        return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setPaletteOpen]);
}

function Keys({ spec }: { spec: string }) {
  return (
    <span className="tw:inline-flex tw:items-center tw:gap-0.5 tw:align-middle">
      {keyLabels(spec).map((k, i) => (
        <kbd
          key={i}
          className="tw:inline-flex tw:h-5 tw:min-w-5 tw:items-center tw:justify-center tw:rounded tw:border tw:border-border tw:bg-muted tw:px-1 tw:font-sans tw:text-[11px] tw:leading-none tw:font-medium tw:text-muted-foreground"
        >
          {k}
        </kbd>
      ))}
    </span>
  );
}

function Palette({ commands }: { commands: ViewerCommand[] }) {
  const { paletteOpen, setPaletteOpen, focusSearch } = useViewer();
  const stage = useStage();
  const pageCount = useStageState((s) => s.pageCount);
  const [query, setQuery] = useState("");

  // "12" offers to jump to page 12; any text offers to search the document for it.
  const trimmed = query.trim();
  const pageNumber = /^\d{1,6}$/.test(trimmed) ? Number(trimmed) : null;
  const run = (fn: () => void) => {
    setPaletteOpen(false);
    // After the dialog has closed and given focus back, so a command that focuses something keeps it.
    window.setTimeout(fn, 0);
  };

  return (
    <CommandDialog
      open={paletteOpen}
      onOpenChange={(open) => {
        setPaletteOpen(open);
        if (!open) setQuery("");
      }}
      // No vim bindings: they take Ctrl+K (up) from the shortcut that opens and closes the palette.
      commandProps={{ loop: true, filter: commandScore, vimBindings: false }}
    >
      <CommandInput placeholder="Type a command, a page number or text to find…" value={query} onValueChange={setQuery} />
      <CommandList>
        {/* Text that matches no command still offers to search for it, so "nothing found" is only for numbers. */}
        {(!trimmed || pageNumber !== null) && <CommandEmpty>No matching command.</CommandEmpty>}
        {pageNumber !== null && pageNumber >= 1 && pageNumber <= pageCount && (
          <CommandGroup heading="Go to">
            <CommandItem value={`go to page ${pageNumber}`} keywords={[trimmed]} onSelect={() => run(() => stage.goToPage(pageNumber - 1))}>
              <Hash /> Go to page {pageNumber}
            </CommandItem>
          </CommandGroup>
        )}
        {COMMAND_GROUPS.map((group) => {
          const rows = commands.filter((c) => c.group === group && !c.paletteHidden);
          if (!rows.length) return null;
          return (
            <CommandGroup key={group} heading={group}>
              {rows.map((c) => {
                const Icon = c.icon;
                return (
                  <CommandItem
                    key={c.id}
                    value={`${c.label} ${c.id}`}
                    keywords={c.keywords}
                    disabled={c.enabled === false}
                    onSelect={() => run(c.run)}
                  >
                    {Icon && <Icon />}
                    <span className="tw:truncate">{c.label}</span>
                    {c.keys?.[0] && (
                      <CommandShortcut>
                        <Keys spec={c.keys[0]} />
                      </CommandShortcut>
                    )}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          );
        })}
        {trimmed && pageNumber === null && (
          <CommandGroup heading="Search" forceMount>
            <CommandItem
              value={`search document for ${trimmed}`}
              keywords={[trimmed]}
              // Always offered: cmdk would otherwise hide it when the text matches no command.
              forceMount
              onSelect={() => run(() => focusSearch(trimmed))}
            >
              <Search /> Find “{trimmed}” in the document
            </CommandItem>
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}

function ShortcutsSheet({ commands }: { commands: ViewerCommand[] }) {
  const { shortcutsOpen, setShortcutsOpen } = useViewer();
  return (
    <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
      <DialogContent className="tw:sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Press <Keys spec="Mod+K" /> for every command, or <Keys spec="?" /> to see this again.
          </DialogDescription>
        </DialogHeader>
        <div className="tw:columns-1 tw:gap-8 tw:sm:columns-2">
          {COMMAND_GROUPS.map((group) => {
            const rows = commands.filter((c) => c.group === group && c.keys?.length);
            if (!rows.length) return null;
            return (
              <section key={group} className="tw:mb-5 tw:break-inside-avoid">
                <h3 className="tw:mb-1.5 tw:text-xs tw:font-semibold tw:tracking-wide tw:text-muted-foreground tw:uppercase">{group}</h3>
                <dl className="tw:grid tw:grid-cols-[1fr_auto] tw:gap-x-4 tw:gap-y-1.5 tw:text-sm">
                  {rows.map((c) => (
                    <Fragment key={c.id}>
                      <dt className="tw:font-normal">{c.label}</dt>
                      <dd className="tw:m-0 tw:flex tw:flex-wrap tw:items-center tw:justify-end tw:gap-1.5">
                        {c.keys!.slice(0, 2).map((k, i) => (
                          <Fragment key={k}>
                            {i > 0 && <span className="tw:text-xs tw:text-muted-foreground">or</span>}
                            <Keys spec={k} />
                          </Fragment>
                        ))}
                      </dd>
                    </Fragment>
                  ))}
                </dl>
              </section>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ViewerCommands(actions: DocumentActions) {
  const commands = useViewerCommands(actions);
  const { setPaletteOpen } = useViewer();
  useShortcuts(commands, setPaletteOpen);
  return (
    <>
      <Palette commands={commands} />
      <ShortcutsSheet commands={commands} />
    </>
  );
}
