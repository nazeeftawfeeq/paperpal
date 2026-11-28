import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Folder as FolderIcon, FolderPlus, Loader2, Plus, Search } from "lucide-react";
import { toast } from "sonner";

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
import { Skeleton } from "../../../components/ui/skeleton";
import { createFolder, listFolders } from "../../../lib/api";
import { apiErrorMessage } from "../../../lib/errors";
import { cn } from "../../../lib/utils";

export type MoveModalProps = {
  open: boolean;
  /** The folder that currently contains the item (or null for root). */
  currentFolderId: number | null;
  /** Folders that cannot be chosen as destinations (e.g. a folder being moved). */
  disabledFolderIds?: number[];
  onClose: () => void;
  onConfirm: (destFolderId: number | null) => Promise<void> | void;
};

type TreeNode = {
  id: number | null;
  name: string;
  parent: number | null;
  children: TreeNode[];
  loaded: boolean;
};

type ExpandedKey = number | "root";

function updateNode(node: TreeNode, targetId: number, fn: (n: TreeNode) => TreeNode): TreeNode {
  if (node.id === targetId) return fn(node);
  if (!node.children.length) return node;
  return {
    ...node,
    children: node.children.map((c) => updateNode(c, targetId, fn)),
  };
}

function findNodeInTree(id: number | null, node: TreeNode): TreeNode | null {
  if (node.id === id) return node;
  for (const c of node.children) {
    const got = findNodeInTree(id, c);
    if (got) return got;
  }
  return null;
}

export default function MoveModal({
  open,
  currentFolderId,
  disabledFolderIds = [],
  onClose,
  onConfirm,
}: MoveModalProps) {
  const [root, setRoot] = useState<TreeNode>({
    id: null,
    name: "My Library",
    parent: null,
    loaded: false,
    children: [],
  });
  const [loadingTree, setLoadingTree] = useState(false);
  const [expanded, setExpanded] = useState<Set<ExpandedKey>>(() => new Set(["root"]));
  const [selected, setSelected] = useState<number | null>(currentFolderId ?? null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");

  // Inline "+ New folder" form state (replaces window.prompt).
  const [creatingParentId, setCreatingParentId] = useState<number | null | undefined>(undefined);
  const [newFolderName, setNewFolderName] = useState("");
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const newFolderInputRef = useRef<HTMLInputElement>(null);

  const loadSubtree = useCallback(async (parentId: number | null): Promise<TreeNode[]> => {
    const items = await listFolders(parentId);
    const nodes: TreeNode[] = await Promise.all(
      items.map(async (f) => ({
        id: f.id,
        name: f.name,
        parent: f.parent ?? null,
        loaded: true,
        children: await loadSubtree(f.id),
      })),
    );
    return nodes;
  }, []);

  const refreshTree = useCallback(async () => {
    setLoadingTree(true);
    try {
      const children = await loadSubtree(null);
      setRoot({ id: null, name: "My Library", parent: null, loaded: true, children });
      const allKeys = new Set<ExpandedKey>(["root"]);
      const collect = (nodes: TreeNode[]) => {
        for (const n of nodes) {
          if (n.id !== null) allKeys.add(n.id);
          collect(n.children);
        }
      };
      collect(children);
      setExpanded(allKeys);
    } catch (err) {
      toast.error(apiErrorMessage(err, "Couldn't load folders."));
    } finally {
      setLoadingTree(false);
    }
  }, [loadSubtree]);

  useEffect(() => {
    if (!open) return;
    setSelected(currentFolderId ?? null);
    setQuery("");
    setCreatingParentId(undefined);
    setNewFolderName("");
    setCreateError(null);
    void refreshTree();
    const frame = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, currentFolderId, refreshTree]);

  useEffect(() => {
    if (creatingParentId !== undefined) {
      const frame = requestAnimationFrame(() => newFolderInputRef.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
  }, [creatingParentId]);

  const toggleExpand = (id: number | null) => {
    const key: ExpandedKey = id === null ? "root" : id;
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
      const created = await createFolder(trimmed, creatingParentId);
      const newNode: TreeNode = {
        id: created.id,
        name: created.name,
        parent: creatingParentId,
        loaded: true,
        children: [],
      };
      if (creatingParentId === null) {
        setRoot((prev) => ({
          ...prev,
          children: [...prev.children, newNode].sort((a, b) => a.name.localeCompare(b.name)),
        }));
      } else {
        setRoot((prev) =>
          updateNode(prev, creatingParentId, (node) => ({
            ...node,
            children: [...node.children, newNode].sort((a, b) => a.name.localeCompare(b.name)),
          })),
        );
      }
      const parentKey: ExpandedKey = creatingParentId === null ? "root" : creatingParentId;
      setExpanded((prev) => new Set(prev).add(parentKey));
      setSelected(created.id);
      setCreatingParentId(undefined);
      setNewFolderName("");
      toast.success(`Created folder "${created.name}"`);
    } catch (err) {
      setCreateError(apiErrorMessage(err, "Couldn't create folder."));
    } finally {
      setCreatingFolder(false);
    }
  };

  const filteredTree = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return root;

    const filterNode = (n: TreeNode): TreeNode | null => {
      const selfMatch = n.name.toLowerCase().includes(q) || n.id === null;
      const childMatches = n.children.map(filterNode).filter(Boolean) as TreeNode[];
      if (selfMatch || childMatches.length) {
        return { ...n, children: childMatches };
      }
      return null;
    };

    return filterNode(root) ?? { ...root, children: [] };
  }, [root, query]);

  const disabledSet = useMemo(() => new Set(disabledFolderIds), [disabledFolderIds]);
  const selectedName = selected === null ? root.name : findNodeInTree(selected, root)?.name ?? "Folder";
  const creatingParentName =
    creatingParentId === undefined
      ? ""
      : creatingParentId === null
        ? root.name
        : findNodeInTree(creatingParentId, root)?.name ?? "Folder";

  const handleSubmit = async () => {
    setBusy(true);
    try {
      await onConfirm(selected ?? null);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const renderNode = (node: TreeNode, depth = 0, ancestorDisabled = false) => {
    const isRoot = node.id === null;
    const key: ExpandedKey = isRoot ? "root" : node.id!;
    const isExpanded = expanded.has(key) || !!query.trim();
    const hasChildren = node.children.length > 0;
    const isSelected = selected === node.id;
    const disabled = ancestorDisabled || (!isRoot && disabledSet.has(node.id!));

    return (
      <div key={String(key)}>
        <div
          role="treeitem"
          aria-selected={isSelected}
          aria-disabled={disabled || undefined}
          onClick={() => !disabled && setSelected(node.id)}
          title={disabled ? "Can't move into this folder" : undefined}
          style={{ paddingLeft: `${depth * 18 + 6}px` }}
          className={cn(
            "tw:group tw:flex tw:items-center tw:gap-1.5 tw:rounded-md tw:py-1.5 tw:pr-1.5 tw:text-sm tw:transition-colors",
            disabled
              ? "tw:cursor-not-allowed tw:opacity-45"
              : "tw:cursor-pointer tw:hover:bg-accent/70",
            isSelected && !disabled && "tw:bg-primary/10 tw:font-medium tw:text-primary tw:hover:bg-primary/15",
          )}
        >
          <button
            type="button"
            disabled={disabled || (!hasChildren && !isRoot)}
            onClick={(e) => {
              e.stopPropagation();
              toggleExpand(node.id);
            }}
            aria-label={isExpanded ? "Collapse" : "Expand"}
            className="pp-compact-icon tw:inline-flex tw:size-5 tw:shrink-0 tw:items-center tw:justify-center tw:rounded tw:text-muted-foreground tw:hover:text-foreground tw:disabled:opacity-0"
          >
            {hasChildren || isRoot ? (
              isExpanded ? (
                <ChevronDown className="tw:size-3.5" aria-hidden />
              ) : (
                <ChevronRight className="tw:size-3.5" aria-hidden />
              )
            ) : null}
          </button>

          <FolderIcon
            className={cn(
              "tw:size-4 tw:shrink-0",
              isSelected && !disabled ? "tw:text-primary" : "tw:text-muted-foreground",
            )}
            aria-hidden
          />
          <span className="tw:min-w-0 tw:flex-1 tw:truncate">{node.name}</span>

          {!disabled && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                startNewFolder(node.id);
              }}
              title={`New folder in ${node.name}`}
              aria-label={`New folder in ${node.name}`}
              className="pp-compact-icon tw:inline-flex tw:size-6 tw:shrink-0 tw:items-center tw:justify-center tw:rounded tw:text-muted-foreground tw:opacity-0 tw:transition-opacity tw:group-hover:opacity-100 tw:focus-visible:opacity-100 tw:hover:bg-background tw:hover:text-foreground"
            >
              <Plus className="tw:size-3.5" aria-hidden />
            </button>
          )}
        </div>

        {isExpanded &&
          !disabled &&
          node.children.map((child) => renderNode(child, depth + 1, disabled))}
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="tw:sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move to folder</DialogTitle>
          <DialogDescription>
            Choose a destination folder or create a new one below.
          </DialogDescription>
        </DialogHeader>

        {/* Search + inline New folder button */}
        <div className="tw:flex tw:items-center tw:gap-2">
          <div className="tw:relative tw:flex-1">
            <Search
              className="tw:pointer-events-none tw:absolute tw:top-1/2 tw:left-2.5 tw:size-4 tw:-translate-y-1/2 tw:text-muted-foreground"
              aria-hidden
            />
            <Input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search folders…"
              aria-label="Search folders"
              className="tw:pl-8"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => startNewFolder(selected)}
            disabled={busy || creatingFolder || (selected !== null && disabledSet.has(selected))}
            className="tw:h-9 tw:shrink-0"
          >
            <FolderPlus className="tw:size-4" aria-hidden />
            New folder
          </Button>
        </div>

        {/* Inline new folder form */}
        {creatingParentId !== undefined && (
          <form
            onSubmit={(e) => void handleCreateFolder(e)}
            className="tw:grid tw:gap-2 tw:rounded-lg tw:border tw:border-border tw:bg-muted/40 tw:p-2.5"
          >
            <div className="tw:flex tw:items-center tw:gap-2">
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
                placeholder={`New folder in ${creatingParentName}…`}
                aria-label="New folder name"
                disabled={creatingFolder}
                className="tw:h-8 tw:flex-1 tw:text-xs"
              />
              <Button type="submit" size="sm" disabled={creatingFolder || !newFolderName.trim()}>
                {creatingFolder && <Loader2 className="tw:size-3.5 tw:animate-spin" aria-hidden />}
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
              <p role="alert" className="tw:text-xs tw:text-destructive">
                {createError}
              </p>
            )}
          </form>
        )}

        {/* Folder tree */}
        <div
          role="tree"
          aria-label="Destination folders"
          className="tw:max-h-64 tw:min-h-44 tw:overflow-y-auto tw:rounded-lg tw:border tw:border-border tw:bg-muted/25 tw:p-1.5"
        >
          {loadingTree && !root.loaded ? (
            <div className="tw:space-y-2 tw:p-2" aria-busy aria-label="Loading folders">
              <Skeleton className="tw:h-6 tw:w-36" />
              <Skeleton className="tw:ml-4 tw:h-6 tw:w-44" />
              <Skeleton className="tw:ml-4 tw:h-6 tw:w-32" />
            </div>
          ) : (
            <>
              {renderNode(filteredTree)}
              {!filteredTree.children.length && query.trim() && (
                <p className="tw:py-6 tw:text-center tw:text-xs tw:text-muted-foreground">
                  No folders match &ldquo;{query.trim()}&rdquo;.
                </p>
              )}
            </>
          )}
        </div>

        <DialogFooter className="tw:sm:items-center tw:sm:justify-between">
          <p className="tw:truncate tw:text-xs tw:text-muted-foreground">
            Destination:{" "}
            <span className="tw:font-medium tw:text-foreground">{selectedName}</span>
          </p>
          <div className="tw:flex tw:flex-col-reverse tw:gap-2 tw:sm:flex-row">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" disabled={busy} onClick={() => void handleSubmit()}>
              {busy && <Loader2 className="tw:size-4 tw:animate-spin" aria-hidden />}
              {busy ? "Moving…" : "Move here"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
