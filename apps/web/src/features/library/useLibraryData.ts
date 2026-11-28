import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";

import { useUploadProgressContext } from "../../contexts/useUploadProgressContext";
import { useUsage } from "../../contexts/UsageContext";
import {
  bulkUpload,
  cancelDocumentProcessing,
  createFolder,
  deleteDocument,
  deleteFolder,
  deleteWebClip,
  getFolder,
  listDocumentsByFolder,
  listFolders,
  listWebClips,
  moveDocument,
  moveFolder,
  removeMyShareAccess,
  renameDocument,
  renameFolder,
  retryDocumentProcessing,
  semanticSearch,
  uploadDocumentToFolder,
  type CombinedSearchResult,
  type Document,
  type Folder,
  type WebClip,
} from "../../lib/api";
import { apiErrorMessage } from "../../lib/errors";
import {
  filterAndSortRows,
  isItemOwner,
  isPdfFile,
  rowKey,
  selectionItemFromRow,
} from "./libraryUtils";
import type {
  ConfirmPrompt,
  FilterType,
  FolderTreeNode,
  Row,
  SearchMode,
  SelectionItem,
  SortDirection,
  SortField,
  ViewMode,
} from "./types";
import { describeSkippedUploads, uploadErrorMessage } from "./uploadMessages";

type MoveUnshareError = {
  response?: {
    status?: number;
    data?: {
      requires_confirmation?: boolean;
      share_count?: number;
      shared_users?: Array<{ username: string }>;
    };
  };
};

function updateTreeNode(
  nodes: FolderTreeNode[],
  targetId: number,
  updater: (node: FolderTreeNode) => FolderTreeNode,
): FolderTreeNode[] {
  return nodes.map((node) => {
    if (node.folder.id === targetId) return updater(node);
    if (!node.children.length) return node;
    return { ...node, children: updateTreeNode(node.children, targetId, updater) };
  });
}

function flattenTree(nodes: FolderTreeNode[]): Folder[] {
  const out: Folder[] = [];
  for (const n of nodes) {
    out.push(n.folder);
    if (n.children.length) out.push(...flattenTree(n.children));
  }
  return out;
}

export function useLibraryData() {
  const { folderId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const currentFolderId = folderId ? Number(folderId) : null;

  const { uploads, addUpload, removeUpload } = useUploadProgressContext();
  const { refreshUsage } = useUsage();

  const [viewMode, setViewMode] = useState<ViewMode>(
    () => (location.state as { viewMode?: ViewMode } | null)?.viewMode || "all",
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [crumbs, setCrumbs] = useState<Folder[]>([]);
  const [docs, setDocs] = useState<Document[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [webclips, setWebclips] = useState<WebClip[]>([]);

  // Sidebar collapsible folder tree (owned folders)
  const [folderTree, setFolderTree] = useState<FolderTreeNode[]>([]);
  const [expandedFolders, setExpandedFolders] = useState<Set<number>>(() => new Set());
  const [loadingTreeIds, setLoadingTreeIds] = useState<Set<number>>(() => new Set());

  // Focused & inspected item
  const [focusedRow, setFocusedRow] = useState<Row | null>(null);
  const [selectedDoc, setSelectedDoc] = useState<Document | null>(null);
  const [selectedWebClip, setSelectedWebClip] = useState<WebClip | null>(null);

  // Filter / sort / search
  const [searchMode, setSearchMode] = useState<SearchMode>("filter");
  const [filterQuery, setFilterQuery] = useState("");
  const [filterType, setFilterType] = useState<FilterType>("all");
  const [sortField, setSortField] = useState<SortField>("title");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");

  // Semantic search (inline center-pane view)
  const [semanticQuery, setSemanticQuery] = useState("");
  const [submittedSemanticQuery, setSubmittedSemanticQuery] = useState("");
  const [semanticResults, setSemanticResults] = useState<CombinedSearchResult[]>([]);
  const [semanticLoading, setSemanticLoading] = useState(false);
  const [semanticError, setSemanticError] = useState<string | null>(null);
  const [showingSemantic, setShowingSemantic] = useState(false);

  // Multi-select
  const [selectedItems, setSelectedItems] = useState<SelectionItem[]>([]);
  const [lastSelectedIndex, setLastSelectedIndex] = useState<number | null>(null);

  // Busy & confirmation state
  const [uploading, setUploading] = useState(false);
  const [confirmPrompt, setConfirmPrompt] = useState<ConfirmPrompt | null>(null);

  const loadSeqRef = useRef(0);
  const seenCompletedUploadsRef = useRef<Set<number>>(new Set());

  // Restore viewMode from navigation state
  useEffect(() => {
    const state = location.state as { viewMode?: ViewMode } | null;
    if (state?.viewMode) {
      setViewMode(state.viewMode);
    }
  }, [location.state]);

  // Auto-detect shared-with-me view when opening a shared folder by URL
  useEffect(() => {
    if (crumbs.length > 0 && currentFolderId) {
      const hasSharedFolder = crumbs.some((c) => c.my_role && c.my_role !== "owner");
      if (hasSharedFolder && viewMode !== "shared-with-me") {
        setViewMode("shared-with-me");
      }
    }
  }, [crumbs, currentFolderId, viewMode]);

  // Load main view data
  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      if (viewMode === "webclips") {
        const clips = await listWebClips();
        if (seq !== loadSeqRef.current) return;
        setWebclips(clips);
        setDocs([]);
        setFolders([]);
        setSelectedDoc(null);
        setSelectedWebClip((prev) => (prev ? clips.find((c) => c.id === prev.id) ?? null : null));
      } else if (viewMode === "all") {
        const [d, f, clips] = await Promise.all([
          listDocumentsByFolder(currentFolderId ?? null, viewMode),
          listFolders(currentFolderId ?? null, viewMode),
          listWebClips(),
        ]);
        if (seq !== loadSeqRef.current) return;
        setDocs(d);
        setFolders(f);
        setWebclips(clips);
        setSelectedDoc((prev) => (prev ? d.find((x) => x.id === prev.id) ?? null : null));
        setSelectedWebClip((prev) => (prev ? clips.find((x) => x.id === prev.id) ?? null : null));
      } else {
        const [d, f] = await Promise.all([
          listDocumentsByFolder(currentFolderId ?? null, viewMode),
          listFolders(currentFolderId ?? null, viewMode),
        ]);
        if (seq !== loadSeqRef.current) return;
        setDocs(d);
        setFolders(f);
        setWebclips([]);
        setSelectedDoc((prev) => (prev ? d.find((x) => x.id === prev.id) ?? null : null));
        setSelectedWebClip(null);
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setLoadError(apiErrorMessage(err, "Couldn't load your library. Please try again."));
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [currentFolderId, viewMode]);

  const loadBreadcrumb = useCallback(async () => {
    if (currentFolderId === null) {
      setCrumbs([]);
      return;
    }
    try {
      const chain: Folder[] = [];
      let cur: number | null = currentFolderId;
      while (cur !== null) {
        const f = await getFolder(cur);
        chain.push(f);
        cur = (f.parent as number | null) ?? null;
      }
      chain.reverse();
      setCrumbs(chain);
    } catch {
      setCrumbs([]);
    }
  }, [currentFolderId]);

  const refreshFolderTree = useCallback(async () => {
    try {
      const roots = await listFolders(null, "home");
      setFolderTree((prev) => {
        const byId = new Map(prev.map((n) => [n.folder.id, n]));
        return roots.map((folder) => {
          const existing = byId.get(folder.id);
          return existing
            ? { ...existing, folder }
            : { folder, children: [], loaded: folder.children_count === 0 };
        });
      });
    } catch {
      /* sidebar tree is supplementary; main pane handles errors */
    }
  }, []);

  const loadFolderTreeChildren = useCallback(async (parentId: number) => {
    setLoadingTreeIds((prev) => new Set(prev).add(parentId));
    try {
      const kids = await listFolders(parentId, "home");
      setFolderTree((prev) =>
        updateTreeNode(prev, parentId, (node) => ({
          ...node,
          loaded: true,
          children: kids.map((folder) => ({
            folder,
            children: [],
            loaded: folder.children_count === 0,
          })),
        })),
      );
    } finally {
      setLoadingTreeIds((prev) => {
        const next = new Set(prev);
        next.delete(parentId);
        return next;
      });
    }
  }, []);

  const toggleFolderExpanded = useCallback(
    (id: number, nodeLoaded: boolean) => {
      setExpandedFolders((prev) => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
          if (!nodeLoaded) void loadFolderTreeChildren(id);
        }
        return next;
      });
    },
    [loadFolderTreeChildren],
  );

  // Initial folder tree load
  useEffect(() => {
    void refreshFolderTree();
  }, [refreshFolderTree]);

  // Reload whenever folderId or viewMode changes
  useEffect(() => {
    void load();
    void loadBreadcrumb();
    setSelectedItems([]);
    setLastSelectedIndex(null);
    setFocusedRow(null);
    setShowingSemantic(false);
  }, [load, loadBreadcrumb]);

  // Auto-refresh once per completed upload belonging to the current folder
  useEffect(() => {
    let shouldReload = false;
    for (const u of uploads) {
      if (u.status === "completed" && !seenCompletedUploadsRef.current.has(u.id)) {
        seenCompletedUploadsRef.current.add(u.id);
        if (u.folderId === currentFolderId || viewMode === "all") {
          shouldReload = true;
        }
      }
    }
    if (shouldReload) {
      void load();
      void refreshUsage();
    }
  }, [uploads, currentFolderId, viewMode, load, refreshUsage]);

  const rows = useMemo(
    () =>
      filterAndSortRows({
        folders,
        docs,
        webclips,
        query: filterQuery,
        filterType,
        sortField,
        sortDirection,
        viewMode,
      }),
    [folders, docs, webclips, filterQuery, filterType, sortField, sortDirection, viewMode],
  );

  const allTreeFolders = useMemo(() => flattenTree(folderTree), [folderTree]);

  // Selection helpers
  const selectedKeySet = useMemo(
    () => new Set(selectedItems.map((i) => `${i.kind}:${i.id}`)),
    [selectedItems],
  );

  const isSelected = useCallback(
    (kind: SelectionItem["kind"], id: number) => selectedKeySet.has(`${kind}:${id}`),
    [selectedKeySet],
  );

  const toggleSelect = useCallback((kind: SelectionItem["kind"], id: number, index?: number) => {
    if (index !== undefined) setLastSelectedIndex(index);
    setSelectedItems((prev) => {
      const exists = prev.some((x) => x.kind === kind && x.id === id);
      return exists
        ? prev.filter((x) => !(x.kind === kind && x.id === id))
        : [...prev, { kind, id }];
    });
  }, []);

  const selectRange = useCallback(
    (targetIndex: number) => {
      if (lastSelectedIndex === null) {
        const target = rows[targetIndex];
        if (!target) return;
        const item = selectionItemFromRow(target);
        setSelectedItems([item]);
        setLastSelectedIndex(targetIndex);
        return;
      }
      const start = Math.min(lastSelectedIndex, targetIndex);
      const end = Math.max(lastSelectedIndex, targetIndex);
      setSelectedItems(rows.slice(start, end + 1).map(selectionItemFromRow));
    },
    [lastSelectedIndex, rows],
  );

  const toggleSelectAll = useCallback(() => {
    if (rows.length > 0 && selectedItems.length === rows.length) {
      setSelectedItems([]);
      setLastSelectedIndex(null);
    } else {
      setSelectedItems(rows.map(selectionItemFromRow));
    }
  }, [rows, selectedItems.length]);

  const clearSelection = useCallback(() => {
    setSelectedItems([]);
    setLastSelectedIndex(null);
  }, []);

  const selectedFolderIds = useMemo(
    () => selectedItems.filter((x) => x.kind === "folder").map((x) => x.id),
    [selectedItems],
  );
  const selectedDocIds = useMemo(
    () => selectedItems.filter((x) => x.kind === "doc").map((x) => x.id),
    [selectedItems],
  );
  const selectedWebClipIds = useMemo(
    () => selectedItems.filter((x) => x.kind === "webclip").map((x) => x.id),
    [selectedItems],
  );

  // Navigation
  const switchView = useCallback(
    (mode: ViewMode) => {
      setSelectedDoc(null);
      setSelectedWebClip(null);
      setFocusedRow(null);
      setCrumbs([]);
      setSelectedItems([]);
      setLastSelectedIndex(null);
      setFilterType("all");
      setShowingSemantic(false);
      setViewMode(mode);
      if (currentFolderId !== null || location.pathname !== "/library") {
        navigate("/library", { state: { viewMode: mode } });
      }
    },
    [currentFolderId, location.pathname, navigate],
  );

  const openFolder = useCallback(
    (targetFolderId: number, modeOverride?: ViewMode) => {
      const nextMode = modeOverride ?? (viewMode === "all" ? "home" : viewMode);
      setSelectedDoc(null);
      setSelectedWebClip(null);
      setFocusedRow(null);
      setSelectedItems([]);
      setShowingSemantic(false);
      setViewMode(nextMode);
      navigate(`/library/f/${targetFolderId}`, { state: { viewMode: nextMode } });
    },
    [navigate, viewMode],
  );

  const openDocument = useCallback(
    (docId: number) => {
      navigate(`/doc/${docId}`, {
        state: { folderId: currentFolderId ?? null, viewMode },
      });
    },
    [currentFolderId, navigate, viewMode],
  );

  const openRow = useCallback(
    (row: Row) => {
      if (row.kind === "folder") {
        openFolder(row.folder.id);
      } else if (row.kind === "doc") {
        openDocument(row.doc.id);
      } else {
        window.open(row.clip.url, "_blank", "noopener,noreferrer");
      }
    },
    [openDocument, openFolder],
  );

  const focusRow = useCallback((row: Row | null) => {
    setFocusedRow(row);
    if (!row) {
      setSelectedDoc(null);
      setSelectedWebClip(null);
    } else if (row.kind === "doc") {
      setSelectedDoc(row.doc);
      setSelectedWebClip(null);
    } else if (row.kind === "webclip") {
      setSelectedDoc(null);
      setSelectedWebClip(row.clip);
    } else {
      setSelectedDoc(null);
      setSelectedWebClip(null);
    }
  }, []);

  const toggleSort = useCallback((field: SortField) => {
    setSortField((prev) => {
      if (prev === field) {
        setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
        return prev;
      }
      setSortDirection(field === "date_added" || field === "year" ? "desc" : "asc");
      return field;
    });
  }, []);

  // Uploads
  const trackCreatedUploads = useCallback(
    (
      created: Array<{ id: number; title: string; folder: number | null; index: number }>,
      files: File[],
    ) => {
      for (const doc of created) {
        const file = files[doc.index];
        addUpload({
          id: doc.id,
          filename: file?.name ?? doc.title,
          status: "pending",
          progress: 0,
          startedAt: new Date(),
          fileSize: file?.size ?? 0,
          folderId: doc.folder,
        });
      }
    },
    [addUpload],
  );

  const uploadFiles = useCallback(
    async (rawFiles: File[]) => {
      const pdfs = rawFiles.filter(isPdfFile);
      if (!pdfs.length) {
        if (rawFiles.length > 0) {
          toast.error("Only PDF files can be uploaded.");
        }
        return false;
      }

      const targetFolderId = viewMode === "shared-with-me" ? null : currentFolderId;
      if (viewMode === "shared-with-me" || viewMode === "webclips") {
        setViewMode("home");
        navigate("/library", { state: { viewMode: "home" } });
      }

      setUploading(true);
      try {
        if (pdfs.length === 1) {
          const [file] = pdfs;
          const uploadedDoc = await uploadDocumentToFolder(
            file.name.replace(/\.[^.]+$/, ""),
            file,
            targetFolderId,
          );
          addUpload({
            id: uploadedDoc.id,
            filename: file.name,
            status: "pending",
            progress: 0,
            startedAt: new Date(),
            fileSize: file.size,
            folderId: targetFolderId,
          });
          toast.success(`Uploaded "${file.name}" — processing started`);
        } else {
          const { created, skipped } = await bulkUpload(
            pdfs,
            pdfs.map((f) => f.name),
            targetFolderId,
          );
          trackCreatedUploads(created, pdfs);
          if (skipped.length) {
            toast.warning(describeSkippedUploads(skipped), { duration: 7000 });
          }
          if (created.length) {
            toast.success(
              `Uploaded ${created.length} ${created.length === 1 ? "paper" : "papers"} — processing started`,
            );
          }
        }
        void refreshUsage();
        return true;
      } catch (err) {
        toast.error(uploadErrorMessage(err), { duration: 6000 });
        return false;
      } finally {
        setUploading(false);
      }
    },
    [addUpload, currentFolderId, navigate, refreshUsage, trackCreatedUploads, viewMode],
  );

  const uploadFolderFiles = useCallback(
    async (rawFiles: File[]) => {
      const pdfs = rawFiles.filter(isPdfFile);
      if (!pdfs.length) {
        if (rawFiles.length > 0) toast.error("No PDF files found in that folder.");
        return false;
      }

      const targetFolderId = viewMode === "shared-with-me" ? null : currentFolderId;
      if (viewMode === "shared-with-me" || viewMode === "webclips") {
        setViewMode("home");
        navigate("/library", { state: { viewMode: "home" } });
      }

      const paths = pdfs.map(
        (f: File & { webkitRelativePath?: string }) => f.webkitRelativePath || f.name,
      );
      setUploading(true);
      try {
        const { created, skipped } = await bulkUpload(pdfs, paths, targetFolderId);
        trackCreatedUploads(created, pdfs);
        await Promise.all([load(), refreshFolderTree()]);
        if (skipped.length) {
          toast.warning(describeSkippedUploads(skipped), { duration: 7000 });
        }
        if (created.length) {
          toast.success(
            `Uploaded ${created.length} ${created.length === 1 ? "paper" : "papers"} from folder`,
          );
        }
        void refreshUsage();
        return true;
      } catch (err) {
        toast.error(uploadErrorMessage(err), { duration: 6000 });
        return false;
      } finally {
        setUploading(false);
      }
    },
    [currentFolderId, load, navigate, refreshFolderTree, refreshUsage, trackCreatedUploads, viewMode],
  );

  // Folder & document CRUD
  const createNewFolder = useCallback(
    async (name: string) => {
      const parentId = viewMode === "shared-with-me" || viewMode === "webclips" ? null : currentFolderId;
      const created = await createFolder(name, parentId);
      await Promise.all([load(), refreshFolderTree()]);
      if (parentId !== null) {
        void loadFolderTreeChildren(parentId);
      }
      toast.success(`Created folder "${created.name}"`);
    },
    [currentFolderId, load, loadFolderTreeChildren, refreshFolderTree, viewMode],
  );

  const renameFolderItem = useCallback(
    async (folder: Folder, nextName: string) => {
      await renameFolder(folder.id, nextName);
      await Promise.all([load(), loadBreadcrumb(), refreshFolderTree()]);
      toast.success("Folder renamed");
    },
    [load, loadBreadcrumb, refreshFolderTree],
  );

  const renameDocumentItem = useCallback(
    async (doc: Document, nextTitle: string) => {
      const updated = await renameDocument(doc.id, nextTitle);
      setDocs((prev) => prev.map((d) => (d.id === doc.id ? { ...d, title: updated.title } : d)));
      setSelectedDoc((prev) => (prev?.id === doc.id ? { ...prev, title: updated.title } : prev));
      toast.success("Document renamed");
    },
    [],
  );

  const updateDocumentInState = useCallback((updated: Document) => {
    setDocs((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    setSelectedDoc((prev) => (prev?.id === updated.id ? updated : prev));
  }, []);

  // Delete / remove confirmations (zero native window.confirm)
  const requestDeleteDocument = useCallback(
    (doc: Document) => {
      const label = doc.extracted_title || doc.title;
      setConfirmPrompt({
        title: "Delete document",
        description: `Permanently delete "${label}"? Its annotations and AI history will also be removed.`,
        confirmLabel: "Delete",
        variant: "destructive",
        onConfirm: async () => {
          try {
            await deleteDocument(doc.id);
            setSelectedDoc((s) => (s?.id === doc.id ? null : s));
            setFocusedRow((r) => (r?.kind === "doc" && r.doc.id === doc.id ? null : r));
            setSelectedItems((prev) => prev.filter((x) => !(x.kind === "doc" && x.id === doc.id)));
            await load();
            void refreshUsage();
            toast.success("Document deleted");
          } catch (err) {
            toast.error(apiErrorMessage(err, "Couldn't delete document."));
          }
        },
      });
    },
    [load, refreshUsage],
  );

  const requestDeleteFolder = useCallback(
    (folder: Folder) => {
      setConfirmPrompt({
        title: "Delete folder",
        description: `Delete "${folder.name}" and all folders and papers inside it? This cannot be undone.`,
        confirmLabel: "Delete folder",
        variant: "destructive",
        onConfirm: async () => {
          try {
            await deleteFolder(folder.id);
            setFocusedRow((r) => (r?.kind === "folder" && r.folder.id === folder.id ? null : r));
            setSelectedItems((prev) =>
              prev.filter((x) => !(x.kind === "folder" && x.id === folder.id)),
            );
            if (currentFolderId === folder.id) {
              navigate("/library", { state: { viewMode: "home" } });
            } else {
              await load();
            }
            await refreshFolderTree();
            void refreshUsage();
            toast.success(`Deleted folder "${folder.name}"`);
          } catch (err) {
            toast.error(apiErrorMessage(err, "Couldn't delete folder."));
          }
        },
      });
    },
    [currentFolderId, load, navigate, refreshFolderTree, refreshUsage],
  );

  const requestDeleteWebClip = useCallback(
    (clip: WebClip) => {
      setConfirmPrompt({
        title: "Delete web clip",
        description: `Remove "${clip.title || clip.domain}" from your web clips?`,
        confirmLabel: "Delete",
        variant: "destructive",
        onConfirm: async () => {
          try {
            await deleteWebClip(clip.id);
            setSelectedWebClip((c) => (c?.id === clip.id ? null : c));
            setFocusedRow((r) => (r?.kind === "webclip" && r.clip.id === clip.id ? null : r));
            setSelectedItems((prev) =>
              prev.filter((x) => !(x.kind === "webclip" && x.id === clip.id)),
            );
            await load();
            toast.success("Web clip deleted");
          } catch (err) {
            toast.error(apiErrorMessage(err, "Couldn't delete web clip."));
          }
        },
      });
    },
    [load],
  );

  const requestRemoveFromShared = useCallback(
    (kind: "folder" | "document", id: number, label: string) => {
      setConfirmPrompt({
        title: "Remove from shared",
        description: `Remove "${label}" from your Shared with me list? You can be re-invited by the owner later.`,
        confirmLabel: "Remove",
        variant: "destructive",
        onConfirm: async () => {
          try {
            await removeMyShareAccess(kind, id);
            setFocusedRow((r) => {
              if (kind === "folder" && r?.kind === "folder" && r.folder.id === id) return null;
              if (kind === "document" && r?.kind === "doc" && r.doc.id === id) return null;
              return r;
            });
            if (kind === "document") setSelectedDoc((s) => (s?.id === id ? null : s));
            await load();
            toast.success("Removed from shared items");
          } catch (err) {
            toast.error(apiErrorMessage(err, "Couldn't remove item from shared."));
          }
        },
      });
    },
    [load],
  );

  const requestBulkDelete = useCallback(() => {
    if (!selectedItems.length) return;
    const isSharedView = viewMode === "shared-with-me";
    const count = selectedItems.length;
    const hasFolders = selectedFolderIds.length > 0;
    setConfirmPrompt({
      title: isSharedView ? `Remove ${count} shared item${count === 1 ? "" : "s"}` : `Delete ${count} item${count === 1 ? "" : "s"}`,
      description: isSharedView
        ? `Remove ${count} selected item${count === 1 ? "" : "s"} from your Shared with me list?`
        : `Permanently delete ${count} selected item${count === 1 ? "" : "s"}?${
            hasFolders ? " Deleting folders also deletes all contents inside them." : ""
          }`,
      confirmLabel: isSharedView ? "Remove" : "Delete",
      variant: "destructive",
      onConfirm: async () => {
        try {
          if (isSharedView) {
            await Promise.all([
              ...selectedDocIds.map((id) => removeMyShareAccess("document", id)),
              ...selectedFolderIds.map((id) => removeMyShareAccess("folder", id)),
            ]);
          } else {
            // Respect ownership in "All Papers" where shared docs may also appear
            const ownedDocIds = selectedDocIds.filter((id) => {
              const d = docs.find((x) => x.id === id);
              return !d || isItemOwner(d);
            });
            const sharedDocIds = selectedDocIds.filter((id) => {
              const d = docs.find((x) => x.id === id);
              return Boolean(d && !isItemOwner(d));
            });
            await Promise.all([
              ...ownedDocIds.map((id) => deleteDocument(id)),
              ...sharedDocIds.map((id) => removeMyShareAccess("document", id)),
              ...selectedFolderIds.map((id) => deleteFolder(id)),
              ...selectedWebClipIds.map((id) => deleteWebClip(id)),
            ]);
          }
          clearSelection();
          setSelectedDoc(null);
          setSelectedWebClip(null);
          await Promise.all([load(), refreshFolderTree()]);
          void refreshUsage();
          toast.success(
            isSharedView
              ? `Removed ${count} item${count === 1 ? "" : "s"}`
              : `Deleted ${count} item${count === 1 ? "" : "s"}`,
          );
        } catch (err) {
          toast.error(apiErrorMessage(err, "Some items couldn't be deleted."));
          await load();
        }
      },
    });
  }, [
    clearSelection,
    docs,
    load,
    refreshFolderTree,
    refreshUsage,
    selectedDocIds,
    selectedFolderIds,
    selectedItems.length,
    selectedWebClipIds,
    viewMode,
  ]);

  // Move helpers (handles HTTP 403 requires_confirmation with ConfirmDialog)
  const moveDocumentItem = useCallback(
    async (doc: Document, destId: number | null) => {
      if ((doc.folder ?? null) === (destId ?? null)) return;
      try {
        await moveDocument(doc.id, destId ?? null);
        await load();
        toast.success("Document moved");
      } catch (err) {
        const error = err as MoveUnshareError;
        if (error.response?.status === 403 && error.response?.data?.requires_confirmation) {
          const data = error.response.data;
          const users = data.shared_users?.map((u) => u.username).join(", ") || "";
          const n = data.share_count ?? 1;
          setConfirmPrompt({
            title: "Move and unshare document?",
            description: `This document is shared with ${n} ${n === 1 ? "person" : "people"}${
              users ? ` (${users})` : ""
            }.\n\nMoving it here will remove those shares.`,
            confirmLabel: "Move and unshare",
            variant: "destructive",
            onConfirm: async () => {
              await moveDocument(doc.id, destId ?? null, { confirm_unshare: true });
              await load();
              toast.success("Document moved");
            },
          });
        } else {
          toast.error(apiErrorMessage(err, "Couldn't move document."));
        }
      }
    },
    [load],
  );

  const moveFolderItem = useCallback(
    async (folder: Folder, destId: number | null) => {
      if (((folder.parent as number | null) ?? null) === (destId ?? null)) return;
      if (destId === folder.id) {
        toast.error("You can't move a folder into itself.");
        return;
      }
      try {
        await moveFolder(folder.id, destId ?? null);
        await Promise.all([load(), refreshFolderTree()]);
        toast.success("Folder moved");
      } catch (err) {
        const error = err as MoveUnshareError;
        if (error.response?.status === 403 && error.response?.data?.requires_confirmation) {
          const data = error.response.data;
          const users = data.shared_users?.map((u) => u.username).join(", ") || "";
          const n = data.share_count ?? 1;
          setConfirmPrompt({
            title: "Move and unshare folder?",
            description: `This folder or an item inside it is shared with ${n} ${
              n === 1 ? "person" : "people"
            }${users ? ` (${users})` : ""}.\n\nMoving it here will unshare the folder and its contents.`,
            confirmLabel: "Move and unshare",
            variant: "destructive",
            onConfirm: async () => {
              await moveFolder(folder.id, destId ?? null, { confirm_unshare: true });
              await Promise.all([load(), refreshFolderTree()]);
              toast.success("Folder moved");
            },
          });
        } else {
          toast.error(apiErrorMessage(err, "Couldn't move folder."));
        }
      }
    },
    [load, refreshFolderTree],
  );

  const bulkMoveSelected = useCallback(
    async (destId: number | null) => {
      if (destId !== null && selectedFolderIds.includes(destId)) {
        toast.error("You can't move items into one of the selected folders.");
        return;
      }
      const pendingUnshareDocs: number[] = [];
      const pendingUnshareFolders: number[] = [];
      let movedCount = 0;

      for (const id of selectedDocIds) {
        try {
          await moveDocument(id, destId ?? null);
          movedCount += 1;
        } catch (err) {
          const error = err as MoveUnshareError;
          if (error.response?.status === 403 && error.response?.data?.requires_confirmation) {
            pendingUnshareDocs.push(id);
          } else {
            toast.error(apiErrorMessage(err, "Couldn't move some documents."));
          }
        }
      }

      for (const id of selectedFolderIds) {
        try {
          await moveFolder(id, destId ?? null);
          movedCount += 1;
        } catch (err) {
          const error = err as MoveUnshareError;
          if (error.response?.status === 403 && error.response?.data?.requires_confirmation) {
            pendingUnshareFolders.push(id);
          } else {
            toast.error(apiErrorMessage(err, "Couldn't move some folders."));
          }
        }
      }

      if (pendingUnshareDocs.length || pendingUnshareFolders.length) {
        const totalPending = pendingUnshareDocs.length + pendingUnshareFolders.length;
        setConfirmPrompt({
          title: "Move and unshare items?",
          description: `${totalPending} selected ${
            totalPending === 1 ? "item is" : "items are"
          } shared or contain shared items. Moving them here will remove their shares.`,
          confirmLabel: "Move and unshare",
          variant: "destructive",
          onConfirm: async () => {
            await Promise.all([
              ...pendingUnshareDocs.map((id) =>
                moveDocument(id, destId ?? null, { confirm_unshare: true }),
              ),
              ...pendingUnshareFolders.map((id) =>
                moveFolder(id, destId ?? null, { confirm_unshare: true }),
              ),
            ]);
            clearSelection();
            await Promise.all([load(), refreshFolderTree()]);
            toast.success("Items moved");
          },
        });
        if (movedCount > 0) {
          await Promise.all([load(), refreshFolderTree()]);
        }
        return;
      }

      clearSelection();
      await Promise.all([load(), refreshFolderTree()]);
      if (movedCount > 0) {
        toast.success(`Moved ${movedCount} ${movedCount === 1 ? "item" : "items"}`);
      }
    },
    [clearSelection, load, refreshFolderTree, selectedDocIds, selectedFolderIds],
  );

  // Processing retry / cancel
  const trackRetriedDocument = useCallback(
    (doc: Document) => {
      seenCompletedUploadsRef.current.delete(doc.id);
      addUpload({
        id: doc.id,
        filename: doc.title,
        status: "pending",
        progress: 0,
        startedAt: new Date(),
        fileSize: doc.size_bytes ?? 0,
        folderId: doc.folder ?? null,
      });
      void load();
    },
    [addUpload, load],
  );

  const retryUploadById = useCallback(
    async (docId: number) => {
      try {
        await retryDocumentProcessing(docId);
        seenCompletedUploadsRef.current.delete(docId);
        toast.success("Retrying document processing");
        void load();
      } catch (err) {
        toast.error(apiErrorMessage(err, "Couldn't retry processing."));
      }
    },
    [load],
  );

  const cancelUploadById = useCallback(
    async (docId: number) => {
      try {
        await cancelDocumentProcessing(docId);
        removeUpload(docId);
        toast.success("Processing cancelled");
        void load();
      } catch (err) {
        toast.error(apiErrorMessage(err, "Couldn't cancel processing."));
      }
    },
    [load, removeUpload],
  );

  // Semantic search (inline)
  const runSemanticSearch = useCallback(
    async (queryOverride?: string) => {
      const q = (queryOverride ?? semanticQuery).trim();
      if (!q) return;
      setSearchMode("semantic");
      if (queryOverride !== undefined) setSemanticQuery(queryOverride);
      setSubmittedSemanticQuery(q);
      setShowingSemantic(true);
      setSemanticLoading(true);
      setSemanticError(null);
      try {
        const res = await semanticSearch(q, currentFolderId, 20);
        setSemanticResults(res.results);
      } catch (err) {
        const msg = apiErrorMessage(err, "Semantic search failed. Please try again.");
        setSemanticError(msg);
        toast.error(msg);
      } finally {
        setSemanticLoading(false);
      }
    },
    [currentFolderId, semanticQuery],
  );

  const clearSemanticSearch = useCallback(() => {
    setShowingSemantic(false);
    setSemanticResults([]);
    setSemanticError(null);
    setSubmittedSemanticQuery("");
  }, []);

  // Keyboard navigation helper: move focus up/down in rows
  const moveFocus = useCallback(
    (delta: 1 | -1) => {
      if (!rows.length) return;
      const curIdx = focusedRow ? rows.findIndex((r) => rowKey(r) === rowKey(focusedRow)) : -1;
      const nextIdx =
        curIdx === -1
          ? delta === 1
            ? 0
            : rows.length - 1
          : Math.max(0, Math.min(rows.length - 1, curIdx + delta));
      const next = rows[nextIdx];
      if (next) focusRow(next);
    },
    [focusRow, focusedRow, rows],
  );

  return {
    // Route & view state
    currentFolderId,
    viewMode,
    switchView,
    openFolder,
    openDocument,
    openRow,
    crumbs,

    // Data
    loading,
    loadError,
    load,
    docs,
    folders,
    webclips,
    rows,

    // Sidebar folder tree
    folderTree,
    allTreeFolders,
    expandedFolders,
    loadingTreeIds,
    toggleFolderExpanded,
    refreshFolderTree,

    // Focus & inspector selection
    focusedRow,
    focusRow,
    moveFocus,
    selectedDoc,
    selectedWebClip,
    updateDocumentInState,

    // Search, filter, sort
    searchMode,
    setSearchMode,
    filterQuery,
    setFilterQuery,
    filterType,
    setFilterType,
    sortField,
    sortDirection,
    toggleSort,

    // Semantic search
    semanticQuery,
    setSemanticQuery,
    submittedSemanticQuery,
    semanticResults,
    semanticLoading,
    semanticError,
    showingSemantic,
    runSemanticSearch,
    clearSemanticSearch,

    // Multi-select
    selectedItems,
    selectedFolderIds,
    selectedDocIds,
    selectedWebClipIds,
    isSelected,
    toggleSelect,
    selectRange,
    toggleSelectAll,
    clearSelection,

    // Uploads & processing
    uploads,
    uploading,
    removeUpload,
    uploadFiles,
    uploadFolderFiles,
    trackRetriedDocument,
    retryUploadById,
    cancelUploadById,

    // CRUD & confirm dialog
    createNewFolder,
    renameFolderItem,
    renameDocumentItem,
    requestDeleteDocument,
    requestDeleteFolder,
    requestDeleteWebClip,
    requestRemoveFromShared,
    requestBulkDelete,
    moveDocumentItem,
    moveFolderItem,
    bulkMoveSelected,
    confirmPrompt,
    setConfirmPrompt,
  };
}

export type LibraryData = ReturnType<typeof useLibraryData>;
