import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Folder as FolderIcon,
  FolderPlus,
  Home,
  Loader2,
  Plus,
  Search,
} from "lucide-react";

import { Button } from "../../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog";
import { Input } from "../../../components/ui/input";
import { apiErrorMessage } from "../../../lib/errors";
import { cn } from "../../../lib/utils";
import { foldForSearch, type FolderTrees, type IndexFolderNode } from "../libraryIndex";

export type MoveModalProps = {
  open: boolean;
  /** "Move to folder" by default; e.g. `Move 3 items` for a bulk move. */
  title?: string;
  /** The user's folders, straight from the library index: opening makes no request. */
  trees: FolderTrees;
  /** Where the item(s) are now (null = My Library root), preselected when the dialog opens.
   *  `undefined` when a bulk selection spans several folders. */
  sourceFolderId?: number | null;
  /** Folders that cannot be chosen (a moved folder and its subfolders). */
  disabledFolderIds?: readonly number[];
  onClose: () => void;
  onConfirm: (destFolderId: number | null) => Promise<unknown> | void;
  /** Creates a folder (refreshing the index) and resolves with it. */
  onCreateFolder: (name: string, parentId: number | null) => Promise<{ id: number; name: string }>;
};

const ROOT_KEY = "root" as const;
type ExpandedKey = number | typeof ROOT_KEY;

interface VisibleNode {
  node: IndexFolderNode;
  children: VisibleNode[];
}

function allFolderIds(nodes: readonly IndexFolderNode[], out: Set<ExpandedKey>): Set<ExpandedKey> {
  for (const n of nodes) {
    out.add(n.folder.id);
    allFolderIds(n.children, out);
  }
  return out;
}

/** Keeps folders whose name matches (with their ancestors), or everything when `q` is empty. */
function filterNodes(nodes: readonly IndexFolderNode[], q: string): VisibleNode[] {
  const out: VisibleNode[] = [];
  for (const node of nodes) {
    const children = filterNodes(node.children, q);
    if (!q || foldForSearch(node.folder.name).includes(q) || children.length > 0) {
      out.push({ node, children });
    }
  }
  return out;
}

export default function MoveModal({
  open,
  title = "Move to folder",
  trees,
  sourceFolderId,
  disabledFolderIds = [],
  onClose,
  onConfirm,
  onCreateFolder,
}: MoveModalProps) {
  const initialSelection = sourceFolderId ?? null;
  const [expanded, setExpanded] = useState<Set<ExpandedKey>>(() => new Set([ROOT_KEY]));
  const [selected, setSelected] = useState<number | null>(initialSelection);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");

  // Inline "+ New folder" form (no native prompt).
  const [creatingParentId, setCreatingParentId] = useState<number | null | undefined>(undefined);
  const [newFolderName, setNewFolderName] = useState("");
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const newFolderInputRef = useRef<HTMLInputElement>(null);
  const treesRef = useRef(trees);
  useEffect(() => {
    treesRef.current = trees;
  });

  // Reset each time the dialog opens; every folder starts expanded (the tree is already in memory).
  useEffect(() => {
    if (!open) return;
    setSelected(initialSelection);
    setQuery("");
    setCreatingParentId(undefined);
    setNewFolderName("");
    setCreateError(null);
    setExpanded(allFolderIds(treesRef.current.ownedRoots, new Set<ExpandedKey>([ROOT_KEY])));
    const frame = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, initialSelection]);

  useEffect(() => {
    if (creatingParentId === undefined) return;
    const frame = requestAnimationFrame(() => newFolderInputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [creatingParentId]);

  // A folder deleted elsewhere while the dialog is open falls back to the root.
  const selectedFolder = selected === null ? null : (trees.byId.get(selected) ?? null);
  const effectiveSelected =
    selectedFolder && selectedFolder.my_role === "owner" ? selectedFolder.id : null;

  const disabledSet = useMemo(() => new Set(disabledFolderIds), [disabledFolderIds]);
  const q = foldForSearch(query.trim());
  const visible = useMemo(() => filterNodes(trees.ownedRoots, q), [trees.ownedRoots, q]);

  const nameOf = (id: number | null) =>
    id === null ? "My Library" : (trees.byId.get(id)?.name ?? "Folder");
  const alreadyHere = sourceFolderId !== undefined && effectiveSelected === (sourceFolderId ?? null);

  const toggleExpand = (key: ExpandedKey) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const startNewFolder = (parentId: number | null) => {
    setCreatingParentId(parentId);
    setNewFolderName("");
    setCreateError(null);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingParentId === undefined) return;
    const trimmed = newFolderName.trim();
    if (!trimmed) return;

    setCreatingFolder(true);
    setCreateError(null);
    try {
      const created = await onCreateFolder(trimmed, creatingParentId);
      const parentKey: ExpandedKey = creatingParentId === null ? ROOT_KEY : creatingParentId;
      setExpanded((prev) => new Set(prev).add(parentKey));
      setSelected(created.id);
      setCreatingParentId(undefined);
      setNewFolderName("");
    } catch (err) {
      setCreateError(apiErrorMessage(err, "Couldn't create folder."));
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleSubmit = async () => {
    setBusy(true);
    try {
      await onConfirm(effectiveSelected);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const itemKeyDown = (e: React.KeyboardEvent, select: () => void) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      select();
    }
  };

  const renderNode = ({ node, children }: VisibleNode, depth: number) => {
    const { folder } = node;
    const isExpanded = expanded.has(folder.id) || Boolean(q);
    const hasChildren = children.length > 0;
    const isSelected = effectiveSelected === folder.id;
    const disabled = disabledSet.has(folder.id);
    const isSource = sourceFolderId !== undefined && sourceFolderId === folder.id;

    return (
      <div key={folder.id} role="none">
        <div
          role="treeitem"
          aria-level={depth + 1}
          aria-selected={isSelected}
          aria-expanded={hasChildren ? isExpanded : undefined}
          aria-disabled={disabled || undefined}
          aria-label={folder.name}
          tabIndex={disabled ? -1 : 0}
          data-folder-id={folder.id}
          onClick={() => !disabled && setSelected(folder.id)}
          onKeyDown={(e) => !disabled && itemKeyDown(e, () => setSelected(folder.id))}
          title={disabled ? "Can't move a folder into itself" : undefined}
          style={{ paddingLeft: `${depth * 18 + 6}px` }}
          className={cn(
            "group flex items-center gap-1.5 rounded-md py-1.5 pr-1.5 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer hover:bg-accent/70",
            isSelected && !disabled && "bg-primary/10 font-medium text-primary hover:bg-primary/15",
          )}
        >
          <button
            type="button"
            tabIndex={-1}
            disabled={!hasChildren || Boolean(q)}
            onClick={(e) => {
              e.stopPropagation();
              toggleExpand(folder.id);
            }}
            aria-label={isExpanded ? `Collapse ${folder.name}` : `Expand ${folder.name}`}
            className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground disabled:opacity-0"
          >
            {hasChildren &&
              (isExpanded ? (
                <ChevronDown className="size-3.5" aria-hidden />
              ) : (
                <ChevronRight className="size-3.5" aria-hidden />
              ))}
          </button>

          <FolderIcon
            className={cn(
              "size-4 shrink-0",
              isSelected && !disabled ? "text-primary" : "text-amber-600/80 dark:text-amber-400/80",
            )}
            aria-hidden
          />
          <span className="min-w-0 flex-1 truncate">{folder.name}</span>
          {isSource && (
            <span className="shrink-0 text-[11px] font-normal text-muted-foreground">Current</span>
          )}

          {!disabled && (
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                startNewFolder(folder.id);
              }}
              title={`New folder in ${folder.name}`}
              aria-label={`New folder in ${folder.name}`}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 hover:bg-background hover:text-foreground"
            >
              <Plus className="size-3.5" aria-hidden />
            </button>
          )}
        </div>

        {isExpanded && !disabled && hasChildren && (
          <div role="group">{children.map((child) => renderNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  const rootSelected = effectiveSelected === null;
  const rootExpanded = expanded.has(ROOT_KEY) || Boolean(q);
  const rootIsSource = sourceFolderId === null;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Choose a destination folder or create a new one below.</DialogDescription>
        </DialogHeader>

        {/* Search + inline New folder button */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search folders…"
              aria-label="Search folders"
              className="pl-8"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => startNewFolder(effectiveSelected)}
            disabled={
              busy ||
              creatingFolder ||
              (effectiveSelected !== null && disabledSet.has(effectiveSelected))
            }
            className="h-9 shrink-0"
          >
            <FolderPlus className="size-4" aria-hidden />
            New folder
          </Button>
        </div>

        {/* Inline new folder form */}
        {creatingParentId !== undefined && (
          <form
            onSubmit={(e) => void handleCreateFolder(e)}
            className="grid gap-2 rounded-lg border border-border bg-muted/40 p-2.5"
          >
            <div className="flex items-center gap-2">
              <Input
                ref={newFolderInputRef}
                value={newFolderName}
                onChange={(e) => {
                  setNewFolderName(e.target.value);
                  if (createError) setCreateError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setCreatingParentId(undefined);
                  }
                }}
                placeholder={`New folder in ${nameOf(creatingParentId)}…`}
                aria-label="New folder name"
                disabled={creatingFolder}
                className="h-8 flex-1 text-xs"
              />
              <Button type="submit" size="sm" disabled={creatingFolder || !newFolderName.trim()}>
                {creatingFolder && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                Create
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={creatingFolder}
                onClick={() => setCreatingParentId(undefined)}
              >
                Cancel
              </Button>
            </div>
            {createError && (
              <p role="alert" className="text-xs text-destructive">
                {createError}
              </p>
            )}
          </form>
        )}

        {/* Folder tree, read from the library index */}
        <div
          role="tree"
          aria-label="Destination folders"
          className="max-h-64 min-h-44 overflow-y-auto rounded-lg border border-border bg-muted/25 p-1.5"
        >
          <div
            role="treeitem"
            aria-level={1}
            aria-selected={rootSelected}
            aria-expanded={visible.length > 0 ? rootExpanded : undefined}
            aria-label="My Library"
            tabIndex={0}
            onClick={() => setSelected(null)}
            onKeyDown={(e) => itemKeyDown(e, () => setSelected(null))}
            className={cn(
              "group flex cursor-pointer items-center gap-1.5 rounded-md py-1.5 pr-1.5 pl-1.5 text-sm transition-colors outline-none hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring",
              rootSelected && "bg-primary/10 font-medium text-primary hover:bg-primary/15",
            )}
          >
            <button
              type="button"
              tabIndex={-1}
              disabled={visible.length === 0 || Boolean(q)}
              onClick={(e) => {
                e.stopPropagation();
                toggleExpand(ROOT_KEY);
              }}
              aria-label={rootExpanded ? "Collapse My Library" : "Expand My Library"}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground disabled:opacity-0"
            >
              {visible.length > 0 &&
                (rootExpanded ? (
                  <ChevronDown className="size-3.5" aria-hidden />
                ) : (
                  <ChevronRight className="size-3.5" aria-hidden />
                ))}
            </button>
            <Home
              className={cn("size-4 shrink-0", rootSelected ? "text-primary" : "text-muted-foreground")}
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate">My Library</span>
            {rootIsSource && (
              <span className="shrink-0 text-[11px] font-normal text-muted-foreground">Current</span>
            )}
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                startNewFolder(null);
              }}
              title="New folder in My Library"
              aria-label="New folder in My Library"
              className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 hover:bg-background hover:text-foreground"
            >
              <Plus className="size-3.5" aria-hidden />
            </button>
          </div>

          {rootExpanded && visible.length > 0 && (
            <div role="group">{visible.map((v) => renderNode(v, 1))}</div>
          )}

          {visible.length === 0 && q && (
            <p className="py-6 text-center text-xs text-muted-foreground">
              No folders match &ldquo;{query.trim()}&rdquo;.
            </p>
          )}
        </div>

        <DialogFooter className="sm:items-center sm:justify-between">
          <p className="truncate text-xs text-muted-foreground" aria-live="polite">
            {alreadyHere ? (
              "Already in this folder"
            ) : (
              <>
                Destination:{" "}
                <span className="font-medium text-foreground">{nameOf(effectiveSelected)}</span>
              </>
            )}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy || alreadyHere}
              onClick={() => void handleSubmit()}
            >
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {busy ? "Moving…" : "Move here"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
