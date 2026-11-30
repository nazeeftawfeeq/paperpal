import { memo, useState } from "react";
import { useMouseCloseNoRefocus } from "./useMouseCloseNoRefocus";
import { Ellipsis, ExternalLink, Globe, Info } from "lucide-react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "../../components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import type { WebClip } from "../../lib/api";
import { cn } from "../../lib/utils";
import { formatRelativeDate } from "./libraryUtils";
import { WebClipRowMenuItems } from "./RowMenuItems";
import type { LibraryDensity } from "./types";

export interface WebClipRowProps {
  clip: WebClip;
  rowIndex: number;
  selected: boolean;
  focused: boolean;
  hasSelection: boolean;
  density: LibraryDensity;
  isPhone: boolean;
  isDemo: boolean;
  onFocusRow: (key: string) => void;
  onPreviewRow: (key: string) => void;
  onOpenClip: (clip: WebClip) => void;
  onInspectClip: (clip: WebClip) => void;
  onToggleSelect: (key: string, index: number) => void;
  onSelectRange: (index: number) => void;
  onDelete: (clip: WebClip) => void;
}

export const WebClipRow = memo(function WebClipRow({
  clip,
  rowIndex,
  selected,
  focused,
  hasSelection,
  density,
  isPhone,
  isDemo,
  onFocusRow,
  onPreviewRow,
  onOpenClip,
  onInspectClip,
  onToggleSelect,
  onSelectRange,
  onDelete,
}: WebClipRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuFocus = useMouseCloseNoRefocus();
  const key = `webclip:${clip.id}`;
  const title = clip.title || clip.domain;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="row"
          data-row-key={key}
          data-focused={focused ? "true" : undefined}
          aria-selected={selected || focused}
          onClick={(e) => {
            if (!e.currentTarget.contains(e.target as Node)) return;
            if (
              (e.target as HTMLElement).closest(
                "button, a, [role=checkbox], [role=menuitem], [role=menu]",
              )
            ) {
              return;
            }
            if (e.shiftKey) {
              onSelectRange(rowIndex);
              return;
            }
            if (e.ctrlKey || e.metaKey || hasSelection) {
              onToggleSelect(key, rowIndex);
              return;
            }
            if (isPhone) {
              onOpenClip(clip);
              return;
            }
            onFocusRow(key);
            onPreviewRow(key);
          }}
          onDoubleClick={(e) => {
            if (!e.currentTarget.contains(e.target as Node)) return;
            if (
              (e.target as HTMLElement).closest(
                "button, a, [role=checkbox], [role=menuitem], [role=menu]",
              )
            ) {
              return;
            }
            onOpenClip(clip);
          }}
          className={cn(
            "group cursor-pointer transition-colors",
            selected
              ? "bg-primary/[0.08]"
              : focused
                ? "bg-accent/70"
                : "hover:bg-accent/45",
          )}
        >
          <div
            className={cn(
              "grid w-full grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3 px-3 @[680px]/library:grid-cols-[20px_minmax(0,1fr)_180px_116px] @[680px]/library:px-6 @[1200px]/library:grid-cols-[20px_minmax(0,1fr)_220px_124px]",
              density === "compact" ? "py-1.5" : "py-2.5",
            )}
          >
            <div
              role="cell"
              className={cn(
                "flex shrink-0 items-center justify-center transition-opacity",
                selected || hasSelection
                  ? "opacity-100"
                  : "opacity-70 @[680px]/library:opacity-0 @[680px]/library:group-hover:opacity-100 @[680px]/library:group-has-[:focus-visible]:opacity-100",
              )}
            >
              <Checkbox
                aria-label={`Select ${title}`}
                checked={selected}
                onCheckedChange={() => onToggleSelect(key, rowIndex)}
              />
            </div>

            <div role="cell" className="flex min-w-0 items-start gap-2.5">
              <Globe className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <a
                  href={clip.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className={cn(
                    "block min-w-0 text-sm font-medium leading-snug text-foreground transition-colors hover:text-primary",
                    density === "compact"
                      ? "truncate"
                      : "line-clamp-2 @[680px]/library:line-clamp-1",
                  )}
                >
                  {title}
                </a>
                {density === "comfortable" && (clip.author || clip.domain) && (
                  <div className="mt-0.5 flex items-center gap-2 truncate text-xs text-muted-foreground">
                    {clip.author && <span className="truncate">{clip.author}</span>}
                    {clip.domain && (
                      <span className="truncate @[680px]/library:hidden">{clip.domain}</span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div
              role="cell"
              className="hidden truncate text-xs text-muted-foreground @[680px]/library:block"
            >
              {clip.domain}
            </div>

            <div role="cell" className="relative flex items-center justify-end">
              {!isPhone && (
                <span
                  className={cn(
                    "truncate text-xs tabular-nums text-muted-foreground transition-opacity",
                    menuOpen
                      ? "opacity-0"
                      : "group-hover:opacity-0 group-has-[:focus-visible]:opacity-0",
                  )}
                >
                  {formatRelativeDate(clip.created_at)}
                </span>
              )}

              <div
                className={cn(
                  "flex items-center justify-end gap-0.5",
                  !isPhone && "absolute right-0 transition-opacity",
                  !isPhone &&
                    (menuOpen
                      ? "opacity-100"
                      : "opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100"),
                )}
              >
                {!isPhone && (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Open URL"
                      aria-label={`Open ${title}`}
                      onClick={() => onOpenClip(clip)}
                      className="size-7 text-muted-foreground hover:text-foreground"
                    >
                      <ExternalLink className="size-3.5" aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Details"
                      aria-label={`Details for ${title}`}
                      onClick={() => onInspectClip(clip)}
                      className="size-7 text-muted-foreground hover:text-foreground"
                    >
                      <Info className="size-3.5" aria-hidden />
                    </Button>
                  </>
                )}

                <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`More actions for ${title}`}
                      className={cn(
                        "text-muted-foreground hover:text-foreground",
                        isPhone ? "size-11 -mr-1.5" : "size-7",
                      )}
                    >
                      <Ellipsis className="size-4" aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    {...menuFocus}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    <WebClipRowMenuItems
                      clip={clip}
                      asContext={false}
                      isDemo={isDemo}
                      onOpen={onOpenClip}
                      onInspect={onInspectClip}
                      onDelete={onDelete}
                    />
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <WebClipRowMenuItems
          clip={clip}
          asContext
          isDemo={isDemo}
          onOpen={onOpenClip}
          onInspect={onInspectClip}
          onDelete={onDelete}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
});
