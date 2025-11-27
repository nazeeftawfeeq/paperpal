import { useEffect, useMemo, useRef, useState } from "react";
import type { Document, Folder, SearchResult } from "../../lib/api";
import {
  listDocumentsByFolder,
  uploadDocumentToFolder,
  moveDocument,
  renameDocument,
  deleteDocument,
  listFolders,
  createFolder,
  renameFolder,
  deleteFolder,
  bulkUpload,
  getFolder,
  moveFolder,
  removeMyShareAccess,
  retryDocumentProcessing,
  cancelDocumentProcessing,
  semanticSearch,
} from "../../lib/api";
import { Link, useNavigate, useParams, useLocation } from "react-router-dom";
import { RowMenu } from "./components/RowMenu";
import RenameModal from "./components/RenameModal";
import ContextMenu from "./components/ContextMenu";
import MoveModal from "./components/MoveModal";
import ShareModal from "./components/ShareModal";
import { UploadProgressModal } from "./components/UploadProgressModal";
import SearchResultsModal from "./components/SearchResultsModal";
import { useUploadProgressContext } from "../../contexts/UploadProgressContext";
import { CitationsModal } from "../viewer/components/CitationsModal";

import {
  FolderPlus,
  Upload,
  FolderUp,
  Home,
  Folder as FolderIcon,
  FileText,
  ChevronLeft,
  ChevronRight,
  Users,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Check,
  X,
  Trash2,
  FolderInput,
  Share2,
  CheckSquare,
  User,
  Calendar,
  FileCheck,
  Loader,
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Sparkles,
  Search,
  Quote,
} from "lucide-react";

type Row = { kind: "folder"; folder: Folder } | { kind: "doc"; doc: Document };
type ViewMode = "home" | "shared-with-me";

/* -------------------------------------------
   Avatar + helpers (ShareModal style, smaller)
-------------------------------------------- */
const getInitials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((n) => n[0]?.toUpperCase() || "")
    .join("")
    .slice(0, 2);

const ShareModalAvatar: React.FC<{ name: string; size?: number }> = ({
  name,
  size = 26, // slightly smaller than before (was 32)
}) => (
  <div
    className="rounded-circle bg-primary text-white d-flex align-items-center justify-content-center flex-shrink-0"
    style={{
      width: size,
      height: size,
      fontSize: "0.72rem",
      fontWeight: 600,
      lineHeight: 1,
    }}
    title={name}
  >
    {getInitials(name)}
  </div>
);

// Unused for now, but kept for potential future use
// const prettyDate = (iso: string) =>
//   new Intl.DateTimeFormat(undefined, {
//     year: "numeric",
//     month: "short",
//     day: "2-digit",
//   }).format(new Date(iso));

/* -------------------------------------------
   Helper functions for details panel
-------------------------------------------- */
const formatDateTime = (iso: string) =>
  new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));

const getStatusText = (status: string) => {
  switch (status) {
    case "pending":
      return "Queued for processing";
    case "extracting":
      return "Extracting text from PDF";
    case "ocr":
      return "Running OCR on document";
    case "metadata":
      return "Extracting metadata";
    case "summarizing":
      return "Generating AI summary";
    case "embeddings":
      return "Generating embeddings for search";
    case "completed":
      return "Processing complete";
    case "failed":
      return "Processing failed";
    default:
      return "Processing";
  }
};

export default function LibraryPage() {
  const { folderId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const currentFolderId = folderId ? Number(folderId) : null;

  // Upload progress tracking (global context)
  const { uploads, addUpload, removeUpload } = useUploadProgressContext();
  const [showUploadModal, setShowUploadModal] = useState(false);
  const uploadButtonRef = useRef<HTMLButtonElement>(null);

  const [loading, setLoading] = useState(true);
  const [crumbs, setCrumbs] = useState<Folder[]>([]);
  const [docs, setDocs] = useState<Document[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [sel, setSel] = useState<Document | null>(null);
  const [focusedRow, setFocusedRow] = useState<Row | null>(null);
  const [q, setQ] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadComplete, setUploadComplete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteComplete, setDeleteComplete] = useState(false);
  const [deletedCount, setDeletedCount] = useState(0);
  const [renameTarget, setRenameTarget] = useState<Folder | null>(null);
  const [renameDoc, setRenameDoc] = useState<Document | null>(null);
  const [moveDoc, setMoveDoc] = useState<Document | null>(null);
  const [moveFolderTarget, setMoveFolderTarget] = useState<Folder | null>(null);
  const [shareTarget, setShareTarget] = useState<{
    kind: "folder" | "document";
    id: number;
    name: string;
  } | null>(null);
  const [citationDocument, setCitationDocument] = useState<Document | null>(null);

  // Sidebar state
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(
    () => (location.state as any)?.viewMode || "home"
  );
  const [detailsPanelOpen, setDetailsPanelOpen] = useState(false);
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [showDetailModal, setShowDetailModal] = useState(false);

  // Semantic search
  const [searchMode, setSearchMode] = useState<"quick" | "semantic">("quick");
  const [semanticResults, setSemanticResults] = useState<SearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [showSearchResults, setShowSearchResults] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // Multi-select
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedItems, setSelectedItems] = useState<
    Array<{ kind: "doc" | "folder"; id: number }>
  >([]);
  const [lastSelectedIndex, setLastSelectedIndex] = useState<number | null>(
    null
  );
  const [moveBulk, setMoveBulk] = useState(false);
  const [_shareBulk, setShareBulk] = useState(false); // TODO
  const canBulkMoveOrShare = viewMode === "home";

  const [actionKind, setActionKind] = useState<"delete" | "remove">("delete");

  // Context menu
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    row: Row;
  } | null>(null);

  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const clickTimerRef = useRef<number | null>(null);
  const lastClickRef = useRef<{ row: Row; time: number } | null>(null);
  const newMenuRef = useRef<HTMLDivElement | null>(null);

  // Navigation history state
  const [navigationHistory, setNavigationHistory] = useState<
    Array<{ folderId: number | null; viewMode: ViewMode }>
  >([{ folderId: null, viewMode: "home" }]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const isNavigatingRef = useRef(false);

  // Column sorting and resizing state
  type SortField = "title" | "author" | "year";
  type SortDirection = "asc" | "desc";
  const [sortField, setSortField] = useState<SortField>("title");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");

  // Column widths (resizable)
  const [columnWidths, setColumnWidths] = useState({
    title: 400,
    author: 200,
    year: 120,
  });
  const [resizingColumn, setResizingColumn] = useState<SortField | null>(null);
  const [resizeStartX, setResizeStartX] = useState(0);
  const [resizeStartWidth, setResizeStartWidth] = useState(0);

  // Restore viewMode from location state
  useEffect(() => {
    const state = location.state as any;
    if (state?.viewMode) {
      setViewMode(state.viewMode);
    }
  }, [location.state]);

  // Auto-detect viewMode from breadcrumbs
  useEffect(() => {
    if (crumbs.length > 0 && currentFolderId) {
      const hasSharedFolder = crumbs.some(
        (c) => c.my_role && c.my_role !== "owner"
      );
      if (hasSharedFolder && viewMode !== "shared-with-me") {
        setViewMode("shared-with-me");
      }
    }
  }, [crumbs, currentFolderId, viewMode]);

  useEffect(() => {
    const closeAll = () => setContextMenu(null);
    window.addEventListener("closeContextMenus", closeAll);
    return () => window.removeEventListener("closeContextMenus", closeAll);
  }, []);

  // Close all row menus when requested
  useEffect(() => {
    const closeAllRowMenus = () => {
      const evt = new CustomEvent("closeAllRowMenus");
      window.dispatchEvent(evt);
    };

    if (contextMenu) closeAllRowMenus();
    return () => {};
  }, [contextMenu]);

  // Close new menu when clicking outside
  useEffect(() => {
    if (!showNewMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        newMenuRef.current &&
        !newMenuRef.current.contains(e.target as Node)
      ) {
        setShowNewMenu(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showNewMenu]);

  useEffect(() => {
    if (!selectionMode) return;
    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const isInsideTable =
        target.closest("tbody") || target.closest(".table-responsive");
      const isInsideToolbar = target.closest(".position-fixed");
      const isInsideContextMenu = target.closest(".dropdown-menu");
      const isInsideModal = target.closest(".modal, .bg-white.shadow-lg");
      if (
        !isInsideTable &&
        !isInsideToolbar &&
        !isInsideContextMenu &&
        !isInsideModal
      ) {
        e.stopImmediatePropagation();
        e.preventDefault();
        clearSelection();
      }
    };
    document.addEventListener("click", handleGlobalClick, true);
    return () => document.removeEventListener("click", handleGlobalClick, true);
  }, [selectionMode]);

  // Auto-refresh when uploads complete
  useEffect(() => {
    const completedUploads = uploads.filter((u) => u.status === "completed");
    if (completedUploads.length > 0) {
      // Check if any completed uploads belong to the current folder
      const hasRelevantCompletion = completedUploads.some(
        (u) => u.folderId === currentFolderId
      );
      if (hasRelevantCompletion) {
        load();
      }
    }
  }, [uploads, currentFolderId]);

  // Load on (folderId, viewMode)
  useEffect(() => {
    load();
    loadBreadcrumb();
    setSelectionMode(false);
    setSelectedItems([]);
    setFocusedRow(null);

    if (!isNavigatingRef.current) {
      const newEntry = { folderId: currentFolderId, viewMode };
      const currentEntry = navigationHistory[historyIndex];
      if (
        currentEntry?.folderId !== currentFolderId ||
        currentEntry?.viewMode !== viewMode
      ) {
        const newHistory = navigationHistory.slice(0, historyIndex + 1);
        newHistory.push(newEntry);
        setNavigationHistory(newHistory);
        setHistoryIndex(newHistory.length - 1);
      }
    }
    isNavigatingRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderId, viewMode]);

  useEffect(() => {
    if (sel) setDetailsPanelOpen(true);
  }, [sel]);

  async function loadBreadcrumb() {
    if (currentFolderId === null) {
      setCrumbs([]);
      return;
    }
    const chain: Folder[] = [];
    let cur: number | null = currentFolderId;
    while (cur !== null) {
      const f = await getFolder(cur);
      chain.push(f);
      cur = (f.parent as unknown as number) ?? null;
    }
    chain.reverse();
    setCrumbs(chain);
  }

  const rows: Row[] = useMemo(() => {
    const qx = q.trim().toLowerCase();
    const folderRows: Row[] = folders
      .filter((f) => !qx || f.name.toLowerCase().includes(qx))
      .map((folder) => ({ kind: "folder", folder }));
    const docRows: Row[] = docs
      .filter((d) => !qx || d.title.toLowerCase().includes(qx))
      .map((doc) => ({ kind: "doc", doc }));

    // Sort documents by selected field
    const sortedDocRows = [...docRows].sort((a, b) => {
      if (a.kind !== "doc" || b.kind !== "doc") return 0;

      let comparison = 0;
      if (sortField === "title") {
        const titleA = a.doc.extracted_title || a.doc.title || "";
        const titleB = b.doc.extracted_title || b.doc.title || "";
        comparison = titleA.localeCompare(titleB);
      } else if (sortField === "author") {
        const authorA = a.doc.author || "";
        const authorB = b.doc.author || "";
        comparison = authorA.localeCompare(authorB);
      } else if (sortField === "year") {
        const yearA = a.doc.publication_year || 0;
        const yearB = b.doc.publication_year || 0;
        comparison = yearA - yearB;
      }

      return sortDirection === "asc" ? comparison : -comparison;
    });

    return [...folderRows, ...sortedDocRows];
  }, [folders, docs, q, sortField, sortDirection]);

  const isSelected = (kind: "doc" | "folder", id: number) =>
    selectedItems.some((x) => x.kind === kind && x.id === id);

  const toggleSelect = (kind: "doc" | "folder", id: number) => {
    setSelectedItems((prev) => {
      const exists = prev.some((x) => x.kind === kind && x.id === id);
      if (exists) return prev.filter((x) => !(x.kind === kind && x.id === id));
      return [...prev, { kind, id }];
    });
  };

  const clearSelection = () => {
    setSelectedItems([]);
    setSelectionMode(false);
  };

  const selectedFolderIds = useMemo(
    () => selectedItems.filter((x) => x.kind === "folder").map((x) => x.id),
    [selectedItems]
  );
  const selectedDocIds = useMemo(
    () => selectedItems.filter((x) => x.kind === "doc").map((x) => x.id),
    [selectedItems]
  );

  const onUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    if (!fileList.length) return;
    setShowNewMenu(false);
    if (viewMode === "shared-with-me") {
      setViewMode("home");
      navigate("/library");
    }
    setUploading(true);
    setUploadComplete(false);
    try {
      for (const file of fileList) {
        if (
          file.type !== "application/pdf" &&
          !file.name.toLowerCase().endsWith(".pdf")
        )
          continue;

        // Upload the document
        const uploadedDoc = await uploadDocumentToFolder(
          file.name.replace(/\.[^.]+$/, ""),
          file,
          viewMode === "shared-with-me" ? null : currentFolderId
        );

        // Add to upload progress tracking
        addUpload({
          id: uploadedDoc.id,
          filename: file.name,
          status: "pending",
          progress: 0,
          startedAt: new Date(),
          fileSize: file.size,
          folderId: currentFolderId,
        });
      }
      setUploadComplete(true);
      setTimeout(() => setUploadComplete(false), 1500);
    } finally {
      setUploading(false);
      if (e.target) e.target.value = "";
    }
  };

  const onUploadFolder = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setShowNewMenu(false);
    if (viewMode === "shared-with-me") {
      setViewMode("home");
      navigate("/library");
    }
    const pdfs = files.filter(
      (f: any) =>
        f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")
    );
    const paths = pdfs.map((f: any) => f.webkitRelativePath || f.name);
    setUploading(true);
    setUploadComplete(false);
    try {
      await bulkUpload(
        pdfs as File[],
        paths,
        viewMode === "shared-with-me" ? null : currentFolderId
      );
      await load();
      setUploadComplete(true);
      setTimeout(() => setUploadComplete(false), 1500);
    } finally {
      setUploading(false);
      if (e.target) e.target.value = "";
    }
  };

  const removeDoc = async (id: number) => {
    if (!confirm("Delete this document?")) return;
    setDeleting(true);
    setDeleteComplete(false);
    try {
      await deleteDocument(id);
      setSel((s) => (s?.id === id ? null : s));
      setFocusedRow((r) => (r?.kind === "doc" && r.doc.id === id ? null : r));
      await load();
      setDeleting(false);
      setDeletedCount(1);
      setDeleteComplete(true);
      setTimeout(() => setDeleteComplete(false), 1500);
    } catch (error) {
      setDeleting(false);
      throw error;
    }
  };

  const removeFromShared = async (kind: "folder" | "document", id: number) => {
    if (!confirm(`Remove this ${kind} from your shared items?`)) return;
    setActionKind("remove");
    setDeleting(true);
    setDeleteComplete(false);
    try {
      await removeMyShareAccess(kind, id);
      setFocusedRow((r) => {
        if (kind === "folder" && r?.kind === "folder" && r.folder.id === id)
          return null;
        if (kind === "document" && r?.kind === "doc" && r.doc.id === id)
          return null;
        return r;
      });
      if (kind === "document") setSel((s) => (s?.id === id ? null : s));
      await load();
      setDeletedCount(1);
      setDeleteComplete(true);
      setTimeout(() => setDeleteComplete(false), 1500);
    } catch (error) {
      console.error("Failed to remove from shared:", error);
      alert("Failed to remove item from shared. Please try again.");
    } finally {
      setDeleting(false);
      setActionKind("delete");
    }
  };

  const onCreateFolder = async () => {
    setShowNewMenu(false);
    if (viewMode === "shared-with-me") {
      setViewMode("home");
      navigate("/library");
    }
    const name = prompt("New folder name?");
    if (!name) return;
    await createFolder(
      name,
      viewMode === "shared-with-me" ? null : currentFolderId ?? null
    );
    await load();
  };

  const onRenameFolder = (f: Folder) => setRenameTarget(f);
  const onRenameDoc = (d: Document) => setRenameDoc(d);

  const onDeleteFolder = async (f: Folder) => {
    if (!confirm(`Delete folder "${f.name}" and ALL of its contents?`)) return;
    setDeleting(true);
    setDeleteComplete(false);
    try {
      await deleteFolder(f.id);
      setFocusedRow((r) =>
        r?.kind === "folder" && r.folder.id === f.id ? null : r
      );
      if (currentFolderId === f.id) {
        navigate("/library");
      } else {
        await load();
      }
      setDeleting(false);
      setDeletedCount(1);
      setDeleteComplete(true);
      setTimeout(() => setDeleteComplete(false), 1500);
    } catch (error) {
      setDeleting(false);
      throw error;
    }
  };

  async function refreshAfterFolderRename(renamedFolderId: number) {
    const renamed = await getFolder(renamedFolderId);
    const parentId = (renamed.parent as unknown as number) ?? null;
    const tasks: Promise<any>[] = [];
    if (currentFolderId === parentId) {
      tasks.push(listFolders(currentFolderId, viewMode).then(setFolders));
    }
    if (crumbs.some((c) => c.id === renamedFolderId)) {
      tasks.push(loadBreadcrumb());
    }
    await Promise.all(tasks);
  }

  const handleSemanticSearch = async () => {
    if (!searchQuery.trim()) return;

    setSearchLoading(true);
    try {
      const result = await semanticSearch(searchQuery, currentFolderId, 20);
      setSemanticResults(result.results);
      setShowSearchResults(true);
    } catch (error: any) {
      console.error("Semantic search failed:", error);
      alert(error.response?.data?.detail || "Search failed. Please try again.");
    } finally {
      setSearchLoading(false);
    }
  };

  const handleOpenSearchResult = (docId: number) => {
    setShowSearchResults(false);
    navigate(`/doc/${docId}`);
  };

  const handleRowClick = (row: Row, e: React.MouseEvent) => {
    if (contextMenu) {
      setContextMenu(null);
      e.stopPropagation();
      return;
    }
    e.stopPropagation();

    // shift+click range
    if (e.shiftKey && lastSelectedIndex !== null) {
      const currentIndex = rows.findIndex((r) => {
        if (r.kind === "folder" && row.kind === "folder") {
          return r.folder.id === row.folder.id;
        }
        if (r.kind === "doc" && row.kind === "doc") {
          return r.doc.id === row.doc.id;
        }
        return false;
      });
      const start = Math.min(lastSelectedIndex, currentIndex);
      const end = Math.max(lastSelectedIndex, currentIndex);
      const rangeItems = rows
        .slice(start, end + 1)
        .map((r) =>
          r.kind === "folder"
            ? { kind: "folder" as const, id: r.folder.id }
            : { kind: "doc" as const, id: r.doc.id }
        );
      setSelectedItems(rangeItems);
      setSelectionMode(true);
      return;
    }

    // ctrl/cmd multi
    if (e.ctrlKey || e.metaKey) {
      const currentIndex = rows.findIndex((r) => {
        if (r.kind === "folder" && row.kind === "folder") {
          return r.folder.id === row.folder.id;
        }
        if (r.kind === "doc" && row.kind === "doc") {
          return r.doc.id === row.doc.id;
        }
        return false;
      });
      setLastSelectedIndex(currentIndex);
      if (row.kind === "folder") toggleSelect("folder", row.folder.id);
      else toggleSelect("doc", row.doc.id);
      setSelectionMode(true);
      return;
    }

    // regular selection mode click
    if (selectionMode) {
      const currentIndex = rows.findIndex((r) => {
        if (r.kind === "folder" && row.kind === "folder") {
          return r.folder.id === row.folder.id;
        }
        if (r.kind === "doc" && row.kind === "doc") {
          return r.doc.id === row.doc.id;
        }
        return false;
      });
      setLastSelectedIndex(currentIndex);
      if (row.kind === "folder") toggleSelect("folder", row.folder.id);
      else toggleSelect("doc", row.doc.id);
      return;
    }

    const isAlreadyFocused =
      (row.kind === "folder" &&
        focusedRow?.kind === "folder" &&
        row.folder.id === focusedRow.folder.id) ||
      (row.kind === "doc" &&
        focusedRow?.kind === "doc" &&
        row.doc.id === focusedRow.doc.id);

    if (isAlreadyFocused) {
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      if (row.kind === "folder") {
        setSel(null);
        setFocusedRow(null);
        navigate(`/library/f/${row.folder.id}`, { state: { viewMode } });
      } else {
        navigate(`/doc/${row.doc.id}`, {
          state: { folderId: currentFolderId ?? null, viewMode },
        });
      }
      lastClickRef.current = null;
    } else {
      const now = Date.now();
      const lastClick = lastClickRef.current;
      const isDoubleClick =
        lastClick &&
        now - lastClick.time < 300 &&
        ((row.kind === "folder" &&
          lastClick.row.kind === "folder" &&
          row.folder.id === lastClick.row.folder.id) ||
          (row.kind === "doc" &&
            lastClick.row.kind === "doc" &&
            row.doc.id === lastClick.row.doc.id));

      if (isDoubleClick) {
        if (clickTimerRef.current) {
          clearTimeout(clickTimerRef.current);
          clickTimerRef.current = null;
        }
        if (row.kind === "folder") {
          setSel(null);
          setFocusedRow(null);
          navigate(`/library/f/${row.folder.id}`, { state: { viewMode } });
        } else {
          navigate(`/doc/${row.doc.id}`, {
            state: { folderId: currentFolderId ?? null, viewMode },
          });
        }
        lastClickRef.current = null;
      } else {
        lastClickRef.current = { row, time: now };
        if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
        clickTimerRef.current = window.setTimeout(() => {
          setFocusedRow(row);
          if (row.kind === "doc") setSel(row.doc);
          else setSel(null);
          clickTimerRef.current = null;
        }, 300);
      }
    }
  };

  const handleContextMenu = (row: Row, e: React.MouseEvent) => {
    if (selectionMode) return;
    e.preventDefault();
    e.stopPropagation();

    if (contextMenu) {
      setContextMenu(null);
      return;
    }

    setContextMenu({ x: e.clientX, y: e.clientY, row });
    setFocusedRow(row);
    if (row.kind === "doc") setSel(row.doc);
  };

  const handleMainClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest("tr")) return;
    if (
      t.closest(
        "button, a, input, label, textarea, select, .btn, .form-control, nav"
      )
    )
      return;

    setSel(null);
    setFocusedRow(null);
    setSelectionMode(false);
    setSelectedItems([]);
    setContextMenu(null);
    setDetailsPanelOpen(false);
  };

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const timer = setTimeout(() => {
      document.addEventListener("click", close);
      document.addEventListener("contextmenu", close);
    }, 0);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("click", close);
      document.removeEventListener("contextmenu", close);
    };
  }, [contextMenu]);

  // Close upload modal when clicking outside
  useEffect(() => {
    if (!showUploadModal) return;
    const close = () => setShowUploadModal(false);
    const timer = setTimeout(() => {
      document.addEventListener("click", close);
    }, 0);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("click", close);
    };
  }, [showUploadModal]);

  // Reset summary expansion and detail modal when selection changes
  useEffect(() => {
    setSummaryExpanded(false);
    setShowDetailModal(false);
  }, [sel]);

  const isRowFocused = (row: Row) => {
    if (!focusedRow) return false;
    if (row.kind === "folder" && focusedRow.kind === "folder") {
      return row.folder.id === focusedRow.folder.id;
    }
    if (row.kind === "doc" && focusedRow.kind === "doc") {
      return row.doc.id === focusedRow.doc.id;
    }
    return false;
  };

  const bulkDelete = async () => {
    if (!selectedItems.length) return;

    const verb = viewMode === "shared-with-me" ? "remove" : "delete";
    if (
      !confirm(
        `${verb === "remove" ? "Remove" : "Delete"} ${
          selectedItems.length
        } item(s)?${
          verb === "delete" ? " Folders will delete all contents." : ""
        }`
      )
    )
      return;

    const count = selectedItems.length;
    const docIds = selectedItems
      .filter((i) => i.kind === "doc")
      .map((i) => i.id);
    const folderIds = selectedItems
      .filter((i) => i.kind === "folder")
      .map((i) => i.id);

    setActionKind(verb === "remove" ? "remove" : "delete");
    setDeleting(true);
    setDeleteComplete(false);

    try {
      if (viewMode === "shared-with-me") {
        await Promise.all([
          ...docIds.map((id) => removeMyShareAccess("document", id)),
          ...folderIds.map((id) => removeMyShareAccess("folder", id)),
        ]);
      } else {
        await Promise.all(docIds.map((id) => deleteDocument(id)));
        await Promise.all(folderIds.map((id) => deleteFolder(id)));
      }

      await load();

      setDeletedCount(count);
      setDeleteComplete(true);
      setTimeout(() => {
        setDeleteComplete(false);
        clearSelection();
      }, 1500);
    } catch (error) {
      clearSelection();
      throw error;
    } finally {
      setDeleting(false);
      setActionKind("delete");
    }
  };

  const handleBulkShare = () => {
    if (selectedItems.length === 0) return;
    alert(
      `Bulk sharing is currently in development. Please select items one at a time to share them.`
    );
    setShareBulk(false);
  };

  // Three-path handler for Home/Shared nav (fixes "clicking Home in Home" empties list)
  const handleViewModeChange = (mode: ViewMode) => {
    if (mode !== viewMode) {
      isNavigatingRef.current = true;
      setSel(null);
      setFocusedRow(null);
      setCrumbs([]);
      setSelectedItems([]);
      setSelectionMode(false);
      navigate("/library", { state: { viewMode: mode }, replace: true });
      setViewMode(mode);
      return;
    }
    if (currentFolderId !== null) {
      isNavigatingRef.current = true;
      setSel(null);
      setFocusedRow(null);
      setCrumbs([]);
      setSelectedItems([]);
      setSelectionMode(false);
      navigate("/library", { state: { viewMode }, replace: true });
      return;
    }
    load();
  };

  const goBack = () => {
    if (historyIndex > 0) {
      const newIndex = historyIndex - 1;
      const entry = navigationHistory[newIndex];
      isNavigatingRef.current = true;
      setHistoryIndex(newIndex);

      setSel(null);
      setFocusedRow(null);
      setSelectedItems([]);
      setSelectionMode(false);

      if (entry.folderId === null) {
        navigate("/library", {
          state: { viewMode: entry.viewMode },
          replace: true,
        });
      } else {
        navigate(`/library/f/${entry.folderId}`, {
          state: { viewMode: entry.viewMode },
          replace: true,
        });
      }
      setViewMode(entry.viewMode);
    }
  };

  const goForward = () => {
    if (historyIndex < navigationHistory.length - 1) {
      const newIndex = historyIndex + 1;
      const entry = navigationHistory[newIndex];
      isNavigatingRef.current = true;
      setHistoryIndex(newIndex);

      setSel(null);
      setFocusedRow(null);
      setSelectedItems([]);
      setSelectionMode(false);

      if (entry.folderId === null) {
        navigate("/library", {
          state: { viewMode: entry.viewMode },
          replace: true,
        });
      } else {
        navigate(`/library/f/${entry.folderId}`, {
          state: { viewMode: entry.viewMode },
          replace: true,
        });
      }
      setViewMode(entry.viewMode);
    }
  };

  const canGoBack = historyIndex > 0;
  const canGoForward = historyIndex < navigationHistory.length - 1;

  const toggleDetailsPanel = () => setDetailsPanelOpen(!detailsPanelOpen);

  // Shared/Owner helpers
  const isShared = (item: Folder | Document) =>
    item.is_shared || (item.my_role && item.my_role !== "owner");

  const isOwner = (item: Folder | Document) =>
    !item.my_role || item.my_role === "owner";

  const getOwnerDisplay = (item: Folder | Document) => {
    if (!item.my_role || item.my_role === "owner") return "me";
    return item.owner || item.share_info?.shared_by || "Shared";
  };

  const getOwnerAvatarName = (item: Folder | Document) =>
    item.owner || item.share_info?.shared_by || "User";

  async function load() {
    setLoading(true);
    try {
      const [d, f] = await Promise.all([
        listDocumentsByFolder(currentFolderId ?? null, viewMode),
        listFolders(currentFolderId ?? null, viewMode),
      ]);
      setDocs(d);
      setFolders(f);
      if (!d.length) setSel(null);
    } finally {
      setLoading(false);
    }
  }

  // Column sorting handlers
  const handleSort = (field: SortField) => {
    if (sortField === field) {
      // Toggle direction if same field
      setSortDirection(sortDirection === "asc" ? "desc" : "asc");
    } else {
      // New field, default to ascending
      setSortField(field);
      setSortDirection("asc");
    }
  };

  // Column resize handlers
  const handleResizeStart = (
    e: React.MouseEvent,
    column: SortField
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setResizingColumn(column);
    setResizeStartX(e.clientX);
    setResizeStartWidth(columnWidths[column]);
  };

  useEffect(() => {
    if (!resizingColumn) return;

    const handleMouseMove = (e: MouseEvent) => {
      const delta = e.clientX - resizeStartX;
      const newWidth = Math.max(80, resizeStartWidth + delta); // Min width 80px
      setColumnWidths((prev) => ({
        ...prev,
        [resizingColumn]: newWidth,
      }));
    };

    const handleMouseUp = () => {
      setResizingColumn(null);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [resizingColumn, resizeStartX, resizeStartWidth]);

  return (
    <div className="h-100 d-flex">
      <style>
        {`
          .row-elevate:hover td { background: #f8f9fa !important; }
          .table tbody tr.row-elevate:hover { box-shadow: 0 1px 0 rgba(0,0,0,0.02) inset; }

          /* Resizable column styles */
          .resizable-th {
            position: relative;
            user-select: none;
          }

          .resize-handle {
            position: absolute;
            right: 0;
            top: 0;
            bottom: 0;
            width: 8px;
            cursor: col-resize;
            z-index: 1;
            border-right: 1px solid transparent;
            transition: border-color 0.2s;
          }

          .resize-handle:hover,
          .resize-handle.resizing {
            border-right-color: #0d6efd;
          }

          .sortable-header {
            cursor: pointer;
            user-select: none;
            transition: background-color 0.15s;
          }

          .sortable-header:hover {
            background-color: #f8f9fa;
          }
        `}
      </style>

      {/* SIDEBAR */}
      <div
        className="border-end bg-light d-flex flex-column"
        style={{
          width: sidebarCollapsed ? 60 : 240,
          transition: "width 0.3s ease",
          position: "relative",
        }}
      >
        <div
          className="p-3 border-bottom bg-white d-flex align-items-center justify-content-between"
          style={{ height: 60 }}
        >
          {!sidebarCollapsed && <h6 className="mb-0 fw-semibold">Library</h6>}
          <button
            className="btn btn-sm btn-link text-secondary p-0"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {sidebarCollapsed ? (
              <ChevronRight size={20} />
            ) : (
              <ChevronLeft size={20} />
            )}
          </button>
        </div>

        {/* New */}
        <div className="p-2 position-relative" ref={newMenuRef}>
          <button
            className="btn btn-white border w-100 d-flex align-items-center gap-2 shadow-sm"
            onClick={() => {
              if (viewMode === "shared-with-me") {
                setViewMode("home");
                navigate("/library");
              }
              setShowNewMenu(!showNewMenu);
            }}
            style={{
              padding: sidebarCollapsed ? "12px" : "12px 20px",
              justifyContent: sidebarCollapsed ? "center" : "flex-start",
              borderRadius: 24,
            }}
            title={
              uploading ? "Uploading" : uploadComplete ? "Uploaded" : "New"
            }
            disabled={uploading}
          >
            {uploading ? (
              <div
                className="spinner-border spinner-border-sm"
                role="status"
                style={{ width: 20, height: 20, animationDuration: "1.5s" }}
              >
                <span className="visually-hidden">Loading...</span>
              </div>
            ) : uploadComplete ? (
              <Check size={20} strokeWidth={2} className="text-success" />
            ) : (
              <Plus size={20} strokeWidth={2} />
            )}
            {!sidebarCollapsed && (
              <span className="fw-medium">
                {uploading ? "Uploading" : uploadComplete ? "Uploaded" : "New"}
              </span>
            )}
          </button>

          {showNewMenu && (
            <div
              className="position-absolute bg-white border rounded shadow-lg"
              style={{
                top: sidebarCollapsed ? 60 : 68,
                left: sidebarCollapsed ? 60 : 12,
                minWidth: 200,
                zIndex: 1050,
              }}
            >
              <button
                className="btn btn-link text-decoration-none text-dark w-100 text-start d-flex align-items-center gap-2 px-3 py-2"
                onClick={onCreateFolder}
                style={{ borderRadius: 0 }}
              >
                <FolderPlus size={18} />
                <span>New Folder</span>
              </button>

              <hr className="my-0" />

              <label
                className="btn btn-link text-decoration-none text-dark w-100 text-start d-flex align-items-center gap-2 px-3 py-2 mb-0"
                style={{
                  borderRadius: 0,
                  cursor: uploading ? "not-allowed" : "pointer",
                }}
              >
                <FolderUp size={18} />
                <span>{uploading ? "Uploading..." : "Upload Folder"}</span>
                <input
                  ref={folderInputRef}
                  type="file"
                  className="d-none"
                  multiple
                  accept="application/pdf,.pdf"
                  // @ts-ignore
                  webkitdirectory=""
                  onChange={onUploadFolder}
                  disabled={uploading}
                />
              </label>

              <label
                className="btn btn-link text-decoration-none text-dark w-100 text-start d-flex align-items-center gap-2 px-3 py-2 mb-0"
                style={{
                  borderRadius: 0,
                  cursor: uploading ? "not-allowed" : "pointer",
                }}
              >
                <Upload size={18} />
                <span>{uploading ? "Uploading..." : "Upload Files"}</span>
                <input
                  ref={filesInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="d-none"
                  multiple
                  onChange={onUploadFiles}
                  disabled={uploading}
                />
              </label>
            </div>
          )}
        </div>

        <nav className="flex-grow-1 p-2">
          <button
            className={`btn w-100 text-start d-flex align-items-center gap-2 mb-1 ${
              viewMode === "home"
                ? "btn-primary"
                : "btn-link text-secondary text-decoration-none"
            }`}
            onClick={() => handleViewModeChange("home")}
            disabled={loading}
            style={{
              padding: sidebarCollapsed ? "10px" : "10px 12px",
              justifyContent: sidebarCollapsed ? "center" : "flex-start",
              opacity: loading ? 0.6 : 1,
            }}
            title="Home"
          >
            <Home size={20} strokeWidth={2} />
            {!sidebarCollapsed && <span>Home</span>}
          </button>

          <button
            className={`btn w-100 text-start d-flex align-items-center gap-2 mb-1 ${
              viewMode === "shared-with-me"
                ? "btn-primary"
                : "btn-link text-secondary text-decoration-none"
            }`}
            onClick={() => handleViewModeChange("shared-with-me")}
            disabled={loading}
            style={{
              padding: sidebarCollapsed ? "10px" : "10px 12px",
              justifyContent: sidebarCollapsed ? "center" : "flex-start",
              opacity: loading ? 0.6 : 1,
            }}
            title="Shared with me"
          >
            <Users size={20} strokeWidth={2} />
            {!sidebarCollapsed && <span>Shared with me</span>}
          </button>
        </nav>

        {!sidebarCollapsed && (
          <div className="p-3 border-top bg-white">
            <small className="text-body-secondary">
              {docs.length} document{docs.length !== 1 ? "s" : ""}
              <br />
              {folders.length} folder{folders.length !== 1 ? "s" : ""}
            </small>
          </div>
        )}
      </div>

      {/* MAIN */}
      <div
        className="flex-grow-1 p-3"
        style={{ minWidth: 600 }}
        onClick={handleMainClick}
      >
        {/* Top bar */}
        <div className="d-flex align-items-center justify-content-between mb-3">
          <div className="d-flex align-items-center gap-2">
            <div className="d-flex align-items-center gap-1">
              <button
                className="btn btn-sm btn-light border-0"
                onClick={goBack}
                disabled={!canGoBack || loading}
                title="Go back"
                style={{
                  width: 28,
                  height: 28,
                  padding: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: !canGoBack || loading ? 0.4 : 1,
                }}
              >
                <ChevronLeft size={16} strokeWidth={2} />
              </button>
              <button
                className="btn btn-sm btn-light border-0"
                onClick={goForward}
                disabled={!canGoForward || loading}
                title="Go forward"
                style={{
                  width: 28,
                  height: 28,
                  padding: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: !canGoForward || loading ? 0.4 : 1,
                }}
              >
                <ChevronRight size={16} strokeWidth={2} />
              </button>
            </div>

            <nav aria-label="breadcrumb">
              <ol
                className="breadcrumb mb-0 d-flex align-items-center"
                style={{ fontSize: "0.9375rem" }}
              >
                {viewMode === "home" ? (
                  <>
                    <li className="breadcrumb-item">
                      <button
                        className="btn btn-link text-decoration-none p-0 d-flex align-items-center"
                        onClick={() => handleViewModeChange("home")}
                        disabled={loading}
                        style={{
                          color:
                            currentFolderId === null ? "#212529" : "#0d6efd",
                          fontWeight: currentFolderId === null ? 600 : 400,
                          opacity: loading ? 0.6 : 1,
                        }}
                      >
                        <Home size={16} className="me-1" strokeWidth={2} />
                        Home
                      </button>
                    </li>

                    {crumbs.map((f, idx) => {
                      const isLast = idx === crumbs.length - 1;
                      return (
                        <li
                          key={f.id}
                          className={`breadcrumb-item ${
                            isLast ? "active" : ""
                          }`}
                        >
                          {isLast ? (
                            <span style={{ fontWeight: 600 }}>{f.name}</span>
                          ) : (
                            <button
                              className="btn btn-link text-decoration-none p-0"
                              onClick={() => {
                                setSel(null);
                                setFocusedRow(null);
                                navigate(`/library/f/${f.id}`, {
                                  state: { viewMode },
                                });
                              }}
                              disabled={loading}
                              style={{
                                color: "#0d6efd",
                                opacity: loading ? 0.6 : 1,
                              }}
                            >
                              {f.name}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </>
                ) : (
                  <>
                    <li className="breadcrumb-item">
                      <button
                        className="btn btn-link text-decoration-none p-0 d-flex align-items-center"
                        onClick={() => handleViewModeChange("shared-with-me")}
                        disabled={loading}
                        style={{
                          color:
                            currentFolderId === null ? "#212529" : "#0d6efd",
                          fontWeight: currentFolderId === null ? 600 : 400,
                          opacity: loading ? 0.6 : 1,
                        }}
                      >
                        <Users size={16} className="me-1" strokeWidth={2} />
                        Shared with me
                      </button>
                    </li>

                    {crumbs.map((f, idx) => {
                      const isLast = idx === crumbs.length - 1;
                      return (
                        <li
                          key={f.id}
                          className={`breadcrumb-item ${
                            isLast ? "active" : ""
                          }`}
                        >
                          {isLast ? (
                            <span style={{ fontWeight: 600 }}>{f.name}</span>
                          ) : (
                            <button
                              className="btn btn-link text-decoration-none p-0"
                              onClick={() => {
                                setSel(null);
                                setFocusedRow(null);
                                navigate(`/library/f/${f.id}`, {
                                  state: { viewMode },
                                });
                              }}
                              disabled={loading}
                              style={{
                                color: "#0d6efd",
                                opacity: loading ? 0.6 : 1,
                              }}
                            >
                              {f.name}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </>
                )}
              </ol>
            </nav>
          </div>

          <div className="d-flex align-items-center gap-2">
            {uploads.length > 0 && (
              <button
                ref={uploadButtonRef}
                className="btn btn-sm btn-light border-0 position-relative"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowUploadModal(!showUploadModal);
                }}
                title="Show uploads"
                style={{
                  width: 32,
                  height: 32,
                  padding: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Upload size={16} strokeWidth={2} />
                {uploads.filter(
                  (u) => u.status !== "completed" && u.status !== "failed"
                ).length > 0 && (
                  <span
                    className="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-primary"
                    style={{ fontSize: "0.6rem", padding: "2px 5px" }}
                  >
                    {
                      uploads.filter(
                        (u) => u.status !== "completed" && u.status !== "failed"
                      ).length
                    }
                  </span>
                )}
              </button>
            )}

            {!selectionMode && (
              <button
                className="btn btn-sm btn-light border-0"
                onClick={() => {
                  setSelectionMode(true);
                }}
                title="Select items"
                style={{
                  width: 32,
                  height: 32,
                  padding: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <CheckSquare size={16} strokeWidth={2} />
              </button>
            )}

            {sel && (
              <button
                className="btn btn-sm btn-light border-0"
                onClick={toggleDetailsPanel}
                title={detailsPanelOpen ? "Hide details" : "Show details"}
                style={{
                  width: 32,
                  height: 32,
                  padding: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {detailsPanelOpen ? (
                  <PanelRightClose size={16} strokeWidth={2} />
                ) : (
                  <PanelRightOpen size={16} strokeWidth={2} />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Search */}
        <div className="mb-3">
          <div className="d-flex gap-2">
            <div className="position-relative flex-grow-1">
              <Search
                size={16}
                className="position-absolute"
                style={{
                  left: 12,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "#6c757d",
                }}
              />
              <input
                className="form-control"
                placeholder={
                  searchMode === "quick"
                    ? "Search within this folder..."
                    : "Search document content with AI..."
                }
                value={searchMode === "quick" ? q : searchQuery}
                onChange={(e) => {
                  if (searchMode === "quick") {
                    setQ(e.target.value);
                  } else {
                    setSearchQuery(e.target.value);
                  }
                }}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    searchMode === "semantic" &&
                    searchQuery.trim()
                  ) {
                    handleSemanticSearch();
                  }
                }}
                style={{ fontSize: "0.9375rem", paddingLeft: 36 }}
              />
            </div>
            <button
              className={`btn ${
                searchMode === "semantic"
                  ? "btn-primary"
                  : "btn-outline-primary"
              } d-flex align-items-center gap-2`}
              onClick={() => {
                if (searchMode === "quick") {
                  setSearchMode("semantic");
                  setQ("");
                } else {
                  handleSemanticSearch();
                }
              }}
              disabled={
                searchLoading ||
                (searchMode === "semantic" && !searchQuery.trim())
              }
              title={
                searchMode === "quick"
                  ? "Switch to AI search"
                  : "Search with AI"
              }
              style={{ minWidth: 110 }}
            >
              {searchLoading ? (
                <>
                  <Loader size={16} className="spin" />
                  <span>Searching...</span>
                </>
              ) : (
                <>
                  <Sparkles size={16} />
                  <span>{searchMode === "quick" ? "AI Search" : "Search"}</span>
                </>
              )}
            </button>
            {searchMode === "semantic" && (
              <button
                className="btn btn-outline-secondary"
                onClick={() => {
                  setSearchMode("quick");
                  setSearchQuery("");
                  setShowSearchResults(false);
                }}
                title="Back to quick search"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        {/* Table */}
        <div
          className="table-responsive d-flex align-items-center justify-content-center"
          style={{
            maxHeight: "calc(100vh - 260px)",
            overflow: "auto",
            position: "relative",
            width: "100%",
          }}
        >
          {loading ? (
            <div className="w-100 px-2">
              {[...Array(8)].map((_, i) => (
                <div
                  key={i}
                  className="d-flex align-items-center gap-3 px-3 py-2 placeholder-glow"
                >
                  <span
                    className="placeholder col-1 rounded-pill"
                    style={{ height: 28 }}
                  ></span>
                  <span className="placeholder col-6"></span>
                  <span className="placeholder col-2"></span>
                  <span className="placeholder col-1"></span>
                  <span className="placeholder col-2"></span>
                </div>
              ))}
            </div>
          ) : (
            <table className="table table-hover align-middle">
              <thead className="table-light position-sticky top-0">
                <tr>
                  <th style={{ width: 36 }}>
                    {selectionMode || selectedItems.length > 0 ? (
                      <input
                        type="checkbox"
                        aria-label="Select all visible"
                        checked={
                          rows.length > 0 &&
                          rows.every((r) =>
                            r.kind === "folder"
                              ? isSelected("folder", r.folder.id)
                              : isSelected("doc", r.doc.id)
                          )
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            const all = rows.map((r) =>
                              r.kind === "folder"
                                ? { kind: "folder" as const, id: r.folder.id }
                                : { kind: "doc" as const, id: r.doc.id }
                            );
                            setSelectedItems(all);
                          } else {
                            setSelectedItems([]);
                          }
                        }}
                      />
                    ) : null}
                  </th>

                  {/* Title Column */}
                  <th
                    className="resizable-th sortable-header"
                    style={{ width: columnWidths.title }}
                    onClick={() => handleSort("title")}
                  >
                    <div className="d-flex align-items-center justify-content-between">
                      <span>Title</span>
                      <span style={{ marginLeft: 8, minWidth: 14 }}>
                        {sortField === "title" && (
                          sortDirection === "asc" ? "↑" : "↓"
                        )}
                      </span>
                    </div>
                    <div
                      className={`resize-handle ${resizingColumn === "title" ? "resizing" : ""}`}
                      onMouseDown={(e) => handleResizeStart(e, "title")}
                    />
                  </th>

                  {/* Author Column */}
                  <th
                    className="resizable-th sortable-header"
                    style={{ width: columnWidths.author }}
                    onClick={() => handleSort("author")}
                  >
                    <div className="d-flex align-items-center justify-content-between">
                      <span>Author</span>
                      <span style={{ marginLeft: 8, minWidth: 14 }}>
                        {sortField === "author" && (
                          sortDirection === "asc" ? "↑" : "↓"
                        )}
                      </span>
                    </div>
                    <div
                      className={`resize-handle ${resizingColumn === "author" ? "resizing" : ""}`}
                      onMouseDown={(e) => handleResizeStart(e, "author")}
                    />
                  </th>

                  {/* Year Column */}
                  <th
                    className="resizable-th sortable-header"
                    style={{ width: columnWidths.year }}
                    onClick={() => handleSort("year")}
                  >
                    <div className="d-flex align-items-center justify-content-between">
                      <span>Year</span>
                      <span style={{ marginLeft: 8, minWidth: 14 }}>
                        {sortField === "year" && (
                          sortDirection === "asc" ? "↑" : "↓"
                        )}
                      </span>
                    </div>
                    <div
                      className={`resize-handle ${resizingColumn === "year" ? "resizing" : ""}`}
                      onMouseDown={(e) => handleResizeStart(e, "year")}
                    />
                  </th>

                  <th style={{ width: 56 }}></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) =>
                  r.kind === "folder" ? (
                    <tr
                      key={`f-${r.folder.id}`}
                      className={`row-elevate ${
                        selectionMode
                          ? isSelected("folder", r.folder.id)
                            ? "table-primary"
                            : ""
                          : isRowFocused(r)
                          ? "table-active"
                          : ""
                      }`}
                      style={{ cursor: "pointer" }}
                      onClick={(e) => handleRowClick(r, e)}
                      onContextMenu={(e) => handleContextMenu(r, e)}
                    >
                      <td>
                        {selectionMode || selectedItems.length > 0 ? (
                          <input
                            type="checkbox"
                            checked={isSelected("folder", r.folder.id)}
                            onChange={() => toggleSelect("folder", r.folder.id)}
                            onClick={(e) => e.stopPropagation()}
                          />
                        ) : (
                          // RESTORED: original folder icon
                          <FolderIcon
                            size={20}
                            className="text-warning"
                            fill="currentColor"
                            style={{ opacity: 0.8 }}
                          />
                        )}
                      </td>

                      {/* Title */}
                      <td
                        className="text-truncate"
                        style={{ maxWidth: columnWidths.title }}
                        title={r.folder.name}
                      >
                        <div className="d-flex align-items-center gap-2">
                          <span className="fw-medium text-truncate">
                            {r.folder.name}
                          </span>
                          {isShared(r.folder) && (
                            <span
                              className="badge rounded-pill bg-secondary-subtle text-secondary flex-shrink-0"
                              title="Shared"
                              style={{ fontSize: "0.72rem" }}
                            >
                              Shared
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Author - empty for folders */}
                      <td className="text-body-secondary small text-truncate">
                        —
                      </td>

                      {/* Year - empty for folders */}
                      <td className="text-body-secondary small text-truncate">
                        —
                      </td>

                      <td className="text-end">
                        {!selectionMode && selectedItems.length === 0 && (
                          <RowMenu
                            kind="folder"
                            onOpen={() => {
                              setSel(null);
                              setFocusedRow(null);
                              navigate(`/library/f/${r.folder.id}`, {
                                state: { viewMode },
                              });
                            }}
                            onRename={
                              isOwner(r.folder)
                                ? () => onRenameFolder(r.folder)
                                : undefined
                            }
                            onDelete={() =>
                              isOwner(r.folder)
                                ? onDeleteFolder(r.folder)
                                : removeFromShared("folder", r.folder.id)
                            }
                            onMove={
                              isOwner(r.folder)
                                ? () => setMoveFolderTarget(r.folder)
                                : undefined
                            }
                            onShare={
                              isOwner(r.folder)
                                ? () => {
                                    setShareTarget({
                                      kind: "folder",
                                      id: r.folder.id,
                                      name: r.folder.name,
                                    });
                                    setContextMenu(null);
                                  }
                                : undefined
                            }
                            isOwned={isOwner(r.folder)}
                          />
                        )}
                      </td>
                    </tr>
                  ) : (
                    <tr
                      key={`d-${r.doc.id}`}
                      className={`row-elevate ${
                        selectionMode
                          ? isSelected("doc", r.doc.id)
                            ? "table-primary"
                            : ""
                          : sel?.id === r.doc.id
                          ? "table-primary"
                          : isRowFocused(r)
                          ? "table-active"
                          : ""
                      }`}
                      style={{ cursor: "pointer" }}
                      onClick={(e) => handleRowClick(r, e)}
                      onContextMenu={(e) => handleContextMenu(r, e)}
                    >
                      <td>
                        {selectionMode || selectedItems.length > 0 ? (
                          <input
                            type="checkbox"
                            checked={isSelected("doc", r.doc.id)}
                            onChange={() => toggleSelect("doc", r.doc.id)}
                            onClick={(e) => e.stopPropagation()}
                          />
                        ) : (
                          // RESTORED: original file icon
                          <FileText
                            size={20}
                            className="text-danger"
                            style={{ opacity: 0.8 }}
                          />
                        )}
                      </td>

                      {/* Title */}
                      <td
                        className="text-truncate"
                        style={{ maxWidth: columnWidths.title }}
                        title={r.doc.extracted_title || r.doc.title}
                      >
                        <div className="d-flex align-items-center gap-2">
                          <span className="fw-medium text-truncate">
                            {r.doc.extracted_title || r.doc.title}
                          </span>
                          {isShared(r.doc) && (
                            <span
                              className="badge rounded-pill bg-secondary-subtle text-secondary flex-shrink-0"
                              title="Shared"
                              style={{ fontSize: "0.72rem" }}
                            >
                              Shared
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Author */}
                      <td
                        className="text-body-secondary small text-truncate"
                        style={{ maxWidth: columnWidths.author }}
                        title={r.doc.author || ""}
                      >
                        {r.doc.author || "—"}
                      </td>

                      {/* Year */}
                      <td
                        className="text-body-secondary small text-truncate"
                        style={{ maxWidth: columnWidths.year }}
                      >
                        {r.doc.publication_year || "—"}
                      </td>

                      <td className="text-end">
                        {!selectionMode && selectedItems.length === 0 && (
                          <RowMenu
                            kind="doc"
                            docTo={`/doc/${r.doc.id}`}
                            docState={{
                              folderId: currentFolderId ?? null,
                              viewMode,
                            }}
                            onRename={
                              isOwner(r.doc)
                                ? () => onRenameDoc(r.doc)
                                : undefined
                            }
                            onDelete={() =>
                              isOwner(r.doc)
                                ? removeDoc(r.doc.id)
                                : removeFromShared("document", r.doc.id)
                            }
                            onMove={
                              isOwner(r.doc)
                                ? () => setMoveDoc(r.doc)
                                : undefined
                            }
                            onShare={
                              isOwner(r.doc)
                                ? () => {
                                    setShareTarget({
                                      kind: "document",
                                      id: r.doc.id,
                                      name: r.doc.title,
                                    });
                                    setContextMenu(null);
                                  }
                                : undefined
                            }
                            isOwned={isOwner(r.doc)}
                          />
                        )}
                      </td>
                    </tr>
                  )
                )}

                {!rows.length && !loading && (
                  <tr>
                    <td colSpan={6} className="py-5">
                      <div className="text-center">
                        <div
                          style={{
                            fontSize: 32,
                            opacity: 0.7,
                            marginBottom: 8,
                          }}
                        >
                          📄
                        </div>
                        <div
                          className="fw-semibold"
                          style={{ fontSize: "0.98rem" }}
                        >
                          {viewMode === "home"
                            ? "Your library is empty"
                            : "No items shared with you yet"}
                        </div>
                        <div
                          className="text-body-secondary"
                          style={{ fontSize: "0.9rem" }}
                        >
                          {viewMode === "home"
                            ? "Create a folder or upload PDFs to get started."
                            : "Ask someone to share a folder or document with you."}
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* RIGHT: details panel */}
      <div
        className="border-start"
        style={{
          width: detailsPanelOpen ? 360 : 0,
          minWidth: detailsPanelOpen ? 360 : 0,
          transition: "width 0.3s ease, min-width 0.3s ease",
          overflow: "hidden",
        }}
      >
        <div
          className="p-3"
          style={{ width: 360, height: "100%", overflowY: "auto" }}
        >
          {sel ? (
            <>
              {/* Title Section */}
              <div className="mb-3">
                <div className="d-flex align-items-start gap-2 mb-2">
                  <FileText
                    size={20}
                    className="text-muted mt-1 flex-shrink-0"
                  />
                  <div className="flex-grow-1" style={{ minWidth: 0 }}>
                    <h5
                      className="mb-0"
                      style={{ lineHeight: 1.4, wordBreak: "break-word" }}
                    >
                      {sel.extracted_title || sel.title}
                    </h5>
                  </div>
                  <button
                    className="btn btn-sm btn-light border-0 p-1 flex-shrink-0"
                    onClick={() => setCitationDocument(sel)}
                    title="Cite document"
                    style={{ width: 28, height: 28 }}
                  >
                    <Quote size={14} />
                  </button>
                  <button
                    className="btn btn-sm btn-light border-0 p-1 flex-shrink-0"
                    onClick={() => setShowDetailModal(true)}
                    title="Expand details"
                    style={{ width: 28, height: 28 }}
                  >
                    <Maximize2 size={14} />
                  </button>
                </div>
                {sel.extracted_title && sel.extracted_title !== sel.title && (
                  <div className="text-muted small ms-4">
                    Filename: {sel.title}
                  </div>
                )}

                {/* Owner Info */}
                <div className="d-flex align-items-center gap-2 text-muted small ms-4 mt-1">
                  <ShareModalAvatar name={getOwnerAvatarName(sel)} size={20} />
                  <span>
                    {viewMode === "home" ? "Owner:" : "Shared by:"} {getOwnerDisplay(sel)}
                  </span>
                </div>
              </div>

              {/* Processing Status */}
              {sel.processing_status &&
                sel.processing_status !== "completed" && (
                  <div
                    className={`alert mb-3 ${
                      sel.processing_status === "failed"
                        ? "alert-danger"
                        : "alert-info"
                    }`}
                    style={{ fontSize: "0.875rem", padding: "0.75rem" }}
                  >
                    <div className="d-flex align-items-center gap-2 mb-2">
                      {sel.processing_status === "failed" ? (
                        <AlertCircle size={16} />
                      ) : (
                        <Loader size={16} className="spin" />
                      )}
                      <span className="fw-semibold">
                        {getStatusText(sel.processing_status)}
                      </span>
                    </div>
                    {sel.processing_progress !== undefined &&
                      sel.processing_status !== "failed" && (
                        <div className="progress" style={{ height: 6 }}>
                          <div
                            className="progress-bar"
                            role="progressbar"
                            style={{ width: `${sel.processing_progress}%` }}
                            aria-valuenow={sel.processing_progress}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          />
                        </div>
                      )}
                    {sel.processing_error && (
                      <div className="small mt-2 text-danger-emphasis">
                        {sel.processing_error}
                      </div>
                    )}
                  </div>
                )}

              {/* Metadata Card */}
              {(sel.author || sel.publication_year || sel.page_count) && (
                <div className="card mb-3 bg-light border-0">
                  <div className="card-body p-3">
                    <h6
                      className="text-uppercase fw-semibold text-muted mb-3"
                      style={{ fontSize: "0.75rem", letterSpacing: "0.5px" }}
                    >
                      Document Info
                    </h6>

                    {sel.author && (
                      <div className="d-flex align-items-start mb-3">
                        <User
                          size={16}
                          className="text-muted me-2 mt-1 flex-shrink-0"
                        />
                        <div style={{ minWidth: 0 }}>
                          <div className="text-muted small mb-1">Author</div>
                          <div
                            style={{
                              fontSize: "0.9375rem",
                              wordBreak: "break-word",
                            }}
                          >
                            {sel.author}
                          </div>
                        </div>
                      </div>
                    )}

                    {sel.publication_year && (
                      <div className="d-flex align-items-start mb-3">
                        <Calendar
                          size={16}
                          className="text-muted me-2 mt-1 flex-shrink-0"
                        />
                        <div>
                          <div className="text-muted small mb-1">
                            Publication Year
                          </div>
                          <div style={{ fontSize: "0.9375rem" }}>
                            {sel.publication_year}
                          </div>
                        </div>
                      </div>
                    )}

                    {sel.page_count !== undefined && (
                      <div className="d-flex align-items-start">
                        <FileText
                          size={16}
                          className="text-muted me-2 mt-1 flex-shrink-0"
                        />
                        <div>
                          <div className="text-muted small mb-1">Pages</div>
                          <div style={{ fontSize: "0.9375rem" }}>
                            {sel.page_count}{" "}
                            {sel.page_count === 1 ? "page" : "pages"}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Summary Card */}
              {sel.summary && (
                <div className="card mb-3 border shadow-sm">
                  <div className="card-body p-3">
                    <h6
                      className="text-uppercase fw-semibold text-muted mb-3"
                      style={{ fontSize: "0.75rem", letterSpacing: "0.5px" }}
                    >
                      Summary
                    </h6>
                    <div style={{ position: "relative" }}>
                      <p
                        className="mb-0"
                        style={{
                          fontSize: "0.9375rem",
                          lineHeight: 1.7,
                          color: "#212529",
                          whiteSpace: "pre-wrap",
                          maxHeight: summaryExpanded ? "none" : "120px",
                          overflow: "hidden",
                          transition: "max-height 0.3s ease",
                        }}
                      >
                        {sel.summary}
                      </p>
                      {sel.summary.length > 200 && (
                        <div
                          style={{
                            background: summaryExpanded
                              ? "none"
                              : "linear-gradient(to bottom, transparent, white)",
                            position: summaryExpanded ? "relative" : "absolute",
                            bottom: summaryExpanded ? "auto" : 0,
                            left: 0,
                            right: 0,
                            paddingTop: summaryExpanded ? "8px" : "40px",
                            paddingBottom: "4px",
                          }}
                        >
                          <button
                            className="btn btn-sm btn-link text-decoration-none p-0 d-flex align-items-center gap-1"
                            onClick={() => setSummaryExpanded(!summaryExpanded)}
                            style={{ fontSize: "0.875rem" }}
                          >
                            {summaryExpanded ? (
                              <>
                                Show less <ChevronUp size={14} />
                              </>
                            ) : (
                              <>
                                Show more <ChevronDown size={14} />
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* File Details */}
              <div className="mb-3">
                <div className="text-muted small mb-2">
                  <div className="d-flex align-items-center gap-1 mb-1">
                    <FileText size={14} className="flex-shrink-0" />
                    <span>{sel.mime}</span>
                  </div>
                  <div className="mb-1">
                    📦 {humanSize(sel.size_bytes)}
                    {sel.page_count !== undefined &&
                      ` • ${sel.page_count} pages`}
                  </div>
                  <div className="mb-1">
                    📅 Added {formatDateTime(sel.created_at)}
                  </div>
                  {sel.processed_at && (
                    <div className="mb-1">
                      ✓ Processed {formatDateTime(sel.processed_at)}
                    </div>
                  )}
                </div>
                {sel.was_ocr_processed && (
                  <span className="badge bg-info-subtle text-info">
                    <FileCheck size={12} className="me-1" />
                    OCR Processed
                  </span>
                )}
              </div>

              {/* Action Button */}
              <Link
                className="btn btn-primary w-100 d-flex align-items-center justify-content-center gap-2"
                to={`/doc/${sel.id}`}
                state={{ folderId: currentFolderId ?? null, viewMode }}
              >
                Open
                <ArrowRight size={16} />
              </Link>
            </>
          ) : (
            <div className="text-body-secondary text-center mt-5">
              <FileText size={48} className="text-muted mb-3 opacity-25" />
              <div>Select a document to see details</div>
            </div>
          )}
        </div>
      </div>

      {/* Context Menu */}
      {contextMenu && !selectionMode && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          row={contextMenu.row}
          onOpen={() => {
            if (contextMenu.row.kind === "folder") {
              setSel(null);
              setFocusedRow(null);
              navigate(`/library/f/${contextMenu.row.folder.id}`, {
                state: { viewMode },
              });
            } else {
              navigate(`/doc/${contextMenu.row.doc.id}`, {
                state: { folderId: currentFolderId ?? null, viewMode },
              });
            }
            setContextMenu(null);
          }}
          onRename={(() => {
            const row = contextMenu.row;
            if (row.kind === "folder") {
              return isOwner(row.folder)
                ? () => {
                    onRenameFolder(row.folder);
                    setContextMenu(null);
                  }
                : undefined;
            } else {
              return isOwner(row.doc)
                ? () => {
                    onRenameDoc(row.doc);
                    setContextMenu(null);
                  }
                : undefined;
            }
          })()}
          onDelete={() => {
            if (contextMenu.row.kind === "folder") {
              if (isOwner(contextMenu.row.folder))
                onDeleteFolder(contextMenu.row.folder);
              else removeFromShared("folder", contextMenu.row.folder.id);
            } else {
              if (isOwner(contextMenu.row.doc))
                removeDoc(contextMenu.row.doc.id);
              else removeFromShared("document", contextMenu.row.doc.id);
            }
            setContextMenu(null);
          }}
          onMove={(() => {
            const row = contextMenu.row;
            if (row.kind === "folder") {
              return isOwner(row.folder)
                ? () => {
                    setMoveFolderTarget(row.folder);
                    setContextMenu(null);
                  }
                : undefined;
            } else {
              return isOwner(row.doc)
                ? () => {
                    setMoveDoc(row.doc);
                    setContextMenu(null);
                  }
                : undefined;
            }
          })()}
          onShare={(() => {
            const row = contextMenu.row;
            if (row.kind === "folder") {
              return isOwner(row.folder)
                ? () => {
                    setShareTarget({
                      kind: "folder",
                      id: row.folder.id,
                      name: row.folder.name,
                    });
                    setContextMenu(null);
                  }
                : undefined;
            } else {
              return isOwner(row.doc)
                ? () => {
                    setShareTarget({
                      kind: "document",
                      id: row.doc.id,
                      name: row.doc.title,
                    });
                    setContextMenu(null);
                  }
                : undefined;
            }
          })()}
          isOwned={(() => {
            const row = contextMenu.row;
            return row.kind === "folder"
              ? isOwner(row.folder)
              : isOwner(row.doc);
          })()}
          onCite={(() => {
            const row = contextMenu.row;
            if (row.kind === "doc") {
              return () => {
                setCitationDocument(row.doc);
                setContextMenu(null);
              };
            }
            return undefined;
          })()}
          currentFolderId={currentFolderId}
        />
      )}

      {/* Modals */}
      <RenameModal
        open={!!renameTarget}
        title="Rename folder"
        initialValue={renameTarget?.name ?? ""}
        confirmLabel="Save"
        onClose={() => setRenameTarget(null)}
        onConfirm={async (next) => {
          if (!renameTarget) return;
          setFolders((prev) =>
            prev.map((f) =>
              f.id === renameTarget.id ? { ...f, name: next } : f
            )
          );
          setCrumbs((prev) =>
            prev.map((c) =>
              c.id === renameTarget.id ? { ...c, name: next } : c
            )
          );
          await renameFolder(renameTarget.id, next);
          setRenameTarget(null);
          await refreshAfterFolderRename(renameTarget.id);
        }}
      />

      <RenameModal
        open={!!renameDoc}
        title="Rename PDF"
        initialValue={renameDoc?.title ?? ""}
        confirmLabel="Save"
        onClose={() => setRenameDoc(null)}
        onConfirm={async (next) => {
          if (!renameDoc) return;
          await renameDocument(renameDoc.id, next);
          setRenameDoc(null);
          setSel((s) => (s?.id === renameDoc.id ? { ...s, title: next } : s));
          await load();
        }}
      />

      <MoveModal
        open={!!moveDoc}
        currentFolderId={currentFolderId ?? null}
        disabledFolderIds={[]}
        onClose={() => setMoveDoc(null)}
        onConfirm={async (destId) => {
          if (!moveDoc) return;
          const same = (moveDoc.folder ?? null) === (destId ?? null);
          if (same) {
            setMoveDoc(null);
            return;
          }

          try {
            await moveDocument(moveDoc.id, destId ?? null);
            setMoveDoc(null);
            await load();
          } catch (err: any) {
            // Check if this requires unshare confirmation
            if (
              err.response?.status === 403 &&
              err.response?.data?.requires_confirmation
            ) {
              const data = err.response.data;
              const userList = data.shared_users
                .map((u: any) => u.username)
                .join(", ");

              const confirmed = confirm(
                `⚠️ This document is shared with ${data.share_count} ${
                  data.share_count === 1 ? "person" : "people"
                }:\n\n` +
                  `${userList}\n\n` +
                  `Moving it here will unshare the document. Do you want to continue?`
              );

              if (confirmed) {
                await moveDocument(moveDoc.id, destId ?? null, {
                  confirm_unshare: true,
                });
                setMoveDoc(null);
                await load();
              }
            } else {
              console.error("Failed to move document:", err);
              alert(
                "Failed to move document: " +
                  (err.response?.data?.message || err.message)
              );
            }
          }
        }}
      />

      <MoveModal
        open={!!moveFolderTarget}
        currentFolderId={currentFolderId ?? null}
        disabledFolderIds={moveFolderTarget ? [moveFolderTarget.id] : []}
        onClose={() => setMoveFolderTarget(null)}
        onConfirm={async (destId) => {
          if (!moveFolderTarget) return;
          const parentId =
            (moveFolderTarget.parent as unknown as number) ?? null;
          const same = parentId === (destId ?? null);
          if (same) {
            setMoveFolderTarget(null);
            return;
          }
          if (destId === moveFolderTarget.id) {
            alert("You can't move a folder into itself.");
            setMoveFolderTarget(null);
            return;
          }
          await moveFolder(moveFolderTarget.id, destId ?? null);
          setMoveFolderTarget(null);
          await load();
        }}
      />

      <MoveModal
        open={moveBulk}
        currentFolderId={currentFolderId ?? null}
        disabledFolderIds={selectedFolderIds}
        onClose={() => setMoveBulk(false)}
        onConfirm={async (destId) => {
          if (destId !== null && selectedFolderIds.includes(destId)) {
            alert("You can't move items into one of the selected folders.");
            return;
          }

          // Handle documents that might need unshare confirmation
          let unshareCount = 0;
          let confirmed = true;

          for (const id of selectedDocIds) {
            try {
              await moveDocument(id, destId ?? null);
            } catch (err: any) {
              if (
                err.response?.status === 403 &&
                err.response?.data?.requires_confirmation
              ) {
                unshareCount++;
                if (confirmed) {
                  // Ask once for all shared documents
                  confirmed = confirm(
                    `⚠️ Some documents in your selection are shared.\n\n` +
                      `Moving them will unshare them. Do you want to continue?`
                  );
                }
                if (confirmed) {
                  await moveDocument(id, destId ?? null, {
                    confirm_unshare: true,
                  });
                } else {
                  break; // Stop moving if user cancelled
                }
              } else {
                throw err;
              }
            }
          }

          if (confirmed) {
            // Move folders
            const folderMoves = selectedFolderIds.map((id) =>
              moveFolder(id, destId ?? null)
            );
            await Promise.all(folderMoves);
          }

          setMoveBulk(false);
          clearSelection();
          await load();
        }}
      />

      <ShareModal
        isOpen={!!shareTarget}
        kind={shareTarget?.kind === "folder" ? "folder" : "document"}
        targetId={shareTarget?.id ?? 0}
        targetName={shareTarget?.name ?? ""}
        onClose={() => setShareTarget(null)}
        onSharesChange={load}
      />

      {citationDocument && (
        <CitationsModal
          isOpen={!!citationDocument}
          onClose={() => setCitationDocument(null)}
          document={citationDocument}
        />
      )}

      <SearchResultsModal
        open={showSearchResults}
        query={searchQuery}
        results={semanticResults}
        onClose={() => setShowSearchResults(false)}
        onOpenDocument={handleOpenSearchResult}
      />

      {/* Document Detail Modal */}
      {showDetailModal && sel && (
        <>
          {/* Backdrop */}
          <div
            className="position-fixed top-0 start-0 w-100 h-100 bg-dark"
            style={{ opacity: 0.5, zIndex: 1055 }}
            onClick={() => setShowDetailModal(false)}
          />
          {/* Modal */}
          <div
            className="position-fixed top-50 start-50 translate-middle bg-white rounded shadow-lg"
            style={{
              width: "90%",
              maxWidth: "800px",
              maxHeight: "90vh",
              zIndex: 1056,
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="d-flex align-items-start justify-content-between p-4 border-bottom">
              <div className="flex-grow-1 me-3" style={{ minWidth: 0 }}>
                <div className="d-flex align-items-start gap-2 mb-2">
                  <FileText
                    size={24}
                    className="text-muted mt-1 flex-shrink-0"
                  />
                  <h4
                    className="mb-0"
                    style={{ lineHeight: 1.4, wordBreak: "break-word" }}
                  >
                    {sel.extracted_title || sel.title}
                  </h4>
                </div>
                {sel.extracted_title && sel.extracted_title !== sel.title && (
                  <div className="text-muted small ms-5">
                    Filename: {sel.title}
                  </div>
                )}

                {/* Owner Info */}
                <div className="d-flex align-items-center gap-2 text-muted small ms-5 mt-2">
                  <ShareModalAvatar name={getOwnerAvatarName(sel)} size={20} />
                  <span>
                    {viewMode === "home" ? "Owner:" : "Shared by:"} {getOwnerDisplay(sel)}
                  </span>
                </div>
              </div>
              <button
                className="btn btn-sm btn-light border-0 p-1 flex-shrink-0"
                onClick={() => setShowDetailModal(false)}
                title="Close"
                style={{ width: 32, height: 32 }}
              >
                <X size={16} />
              </button>
            </div>

            {/* Content - Scrollable */}
            <div className="p-4" style={{ overflowY: "auto", flex: 1 }}>
              {/* Processing Status */}
              {sel.processing_status &&
                sel.processing_status !== "completed" && (
                  <div
                    className={`alert mb-4 ${
                      sel.processing_status === "failed"
                        ? "alert-danger"
                        : "alert-info"
                    }`}
                    style={{ fontSize: "0.875rem", padding: "0.75rem" }}
                  >
                    <div className="d-flex align-items-center gap-2 mb-2">
                      {sel.processing_status === "failed" ? (
                        <AlertCircle size={16} />
                      ) : (
                        <Loader size={16} className="spin" />
                      )}
                      <span className="fw-semibold">
                        {getStatusText(sel.processing_status)}
                      </span>
                    </div>
                    {sel.processing_progress !== undefined &&
                      sel.processing_status !== "failed" && (
                        <div className="progress" style={{ height: 6 }}>
                          <div
                            className="progress-bar"
                            role="progressbar"
                            style={{ width: `${sel.processing_progress}%` }}
                            aria-valuenow={sel.processing_progress}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          />
                        </div>
                      )}
                    {sel.processing_error && (
                      <div className="small mt-2 text-danger-emphasis">
                        {sel.processing_error}
                      </div>
                    )}
                  </div>
                )}

              {/* Metadata */}
              {(sel.author || sel.publication_year || sel.page_count) && (
                <div className="card mb-4 bg-light border-0">
                  <div className="card-body p-4">
                    <h6
                      className="text-uppercase fw-semibold text-muted mb-3"
                      style={{ fontSize: "0.75rem", letterSpacing: "0.5px" }}
                    >
                      Document Info
                    </h6>
                    <div className="row g-4">
                      {sel.author && (
                        <div className="col-md-6">
                          <div className="d-flex align-items-start gap-2">
                            <User
                              size={18}
                              className="text-muted mt-1 flex-shrink-0"
                            />
                            <div style={{ minWidth: 0 }}>
                              <div className="text-muted small mb-1">
                                Author
                              </div>
                              <div
                                style={{
                                  fontSize: "1rem",
                                  wordBreak: "break-word",
                                }}
                              >
                                {sel.author}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                      {sel.publication_year && (
                        <div className="col-md-6">
                          <div className="d-flex align-items-start gap-2">
                            <Calendar
                              size={18}
                              className="text-muted mt-1 flex-shrink-0"
                            />
                            <div>
                              <div className="text-muted small mb-1">
                                Publication Year
                              </div>
                              <div style={{ fontSize: "1rem" }}>
                                {sel.publication_year}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                      {sel.page_count !== undefined && (
                        <div className="col-md-6">
                          <div className="d-flex align-items-start gap-2">
                            <FileText
                              size={18}
                              className="text-muted mt-1 flex-shrink-0"
                            />
                            <div>
                              <div className="text-muted small mb-1">Pages</div>
                              <div style={{ fontSize: "1rem" }}>
                                {sel.page_count}{" "}
                                {sel.page_count === 1 ? "page" : "pages"}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Summary */}
              {sel.summary && (
                <div className="card mb-4 border shadow-sm">
                  <div className="card-body p-4">
                    <h6
                      className="text-uppercase fw-semibold text-muted mb-3"
                      style={{ fontSize: "0.75rem", letterSpacing: "0.5px" }}
                    >
                      Summary
                    </h6>
                    <p
                      className="mb-0"
                      style={{
                        fontSize: "1rem",
                        lineHeight: 1.7,
                        color: "#212529",
                        whiteSpace: "pre-wrap",
                      }}
                    >
                      {sel.summary}
                    </p>
                  </div>
                </div>
              )}

              {/* File Details */}
              <div className="mb-3">
                <div className="text-muted small mb-2">
                  <div className="d-flex align-items-center gap-1 mb-1">
                    <FileText size={14} className="flex-shrink-0" />
                    <span>{sel.mime}</span>
                  </div>
                  <div className="mb-1">
                    📦 {humanSize(sel.size_bytes)}
                    {sel.page_count !== undefined &&
                      ` • ${sel.page_count} pages`}
                  </div>
                  <div className="mb-1">
                    📅 Added {formatDateTime(sel.created_at)}
                  </div>
                  {sel.processed_at && (
                    <div className="mb-1">
                      ✓ Processed {formatDateTime(sel.processed_at)}
                    </div>
                  )}
                </div>
                {sel.was_ocr_processed && (
                  <span className="badge bg-info-subtle text-info">
                    <FileCheck size={12} className="me-1" />
                    OCR Processed
                  </span>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 border-top bg-light">
              <Link
                className="btn btn-primary w-100 d-flex align-items-center justify-content-center gap-2"
                to={`/doc/${sel.id}`}
                state={{ folderId: currentFolderId ?? null, viewMode }}
                onClick={() => setShowDetailModal(false)}
              >
                Open
                <ArrowRight size={16} />
              </Link>
            </div>
          </div>
        </>
      )}

      {(selectionMode || deleting || deleteComplete) && (
        <div
          className="position-fixed bg-white border rounded-4 shadow-lg d-flex align-items-center gap-3 px-4 py-3"
          style={{
            bottom: 24,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 1040,
            minWidth: selectionMode
              ? canBulkMoveOrShare
                ? 400
                : 260
              : undefined,
            animation: "fadeIn 0.2s ease-out",
          }}
        >
          <div className="d-flex align-items-center gap-2">
            {deleting ? (
              <div
                className="spinner-border spinner-border-sm text-danger"
                role="status"
                style={{ width: 18, height: 18, animationDuration: "1.5s" }}
              >
                <span className="visually-hidden">
                  {actionKind === "remove" ? "Removing..." : "Deleting..."}
                </span>
              </div>
            ) : deleteComplete ? (
              <Check size={18} className="text-success" />
            ) : (
              <CheckSquare size={18} className="text-primary" />
            )}
            <span className="fw-semibold">
              {deleting
                ? actionKind === "remove"
                  ? "Removing..."
                  : "Deleting..."
                : deleteComplete
                ? `${deletedCount} item${deletedCount !== 1 ? "s" : ""} ${
                    actionKind === "remove" ? "removed" : "deleted"
                  }`
                : `${selectedItems.length} item${
                    selectedItems.length !== 1 ? "s" : ""
                  }`}
            </span>
          </div>

          {selectionMode && (
            <>
              <div
                style={{ width: 1, height: 24, backgroundColor: "#dee2e6" }}
              />

              {canBulkMoveOrShare ? (
                <div className="d-flex align-items-center gap-2">
                  <button
                    className="btn btn-sm btn-light d-flex align-items-center gap-2"
                    onClick={() => setMoveBulk(true)}
                    title="Move selected items"
                    disabled={deleting || deleteComplete}
                  >
                    <FolderInput size={16} />
                    <span>Move</span>
                  </button>

                  <button
                    className="btn btn-sm btn-light d-flex align-items-center gap-2"
                    onClick={handleBulkShare}
                    title="Share selected items"
                    disabled={deleting || deleteComplete}
                  >
                    <Share2 size={16} />
                    <span>Share</span>
                  </button>

                  <button
                    className="btn btn-sm btn-light d-flex align-items-center gap-2 text-danger"
                    onClick={bulkDelete}
                    title="Delete selected items"
                    disabled={deleting || deleteComplete}
                  >
                    <Trash2 size={16} />
                    <span>Delete</span>
                  </button>
                </div>
              ) : (
                <div className="d-flex align-items-center gap-2">
                  <button
                    className="btn btn-sm btn-light d-flex align-items-center gap-2 text-danger"
                    onClick={bulkDelete}
                    title="Remove selected items"
                    disabled={deleting || deleteComplete}
                  >
                    <Trash2 size={16} />
                    <span>Remove</span>
                  </button>
                </div>
              )}

              <div
                style={{ width: 1, height: 24, backgroundColor: "#dee2e6" }}
              />

              <button
                className="btn btn-sm btn-light d-flex align-items-center"
                onClick={clearSelection}
                title="Clear selection"
                disabled={deleting}
              >
                <X size={16} />
              </button>
            </>
          )}
        </div>
      )}

      {/* Upload Progress Modal */}
      {showUploadModal && uploads.length > 0 && (
        <UploadProgressModal
          uploads={uploads}
          onRemove={removeUpload}
          onClose={() => setShowUploadModal(false)}
          anchorRef={uploadButtonRef}
          onRetry={async (id) => {
            try {
              await retryDocumentProcessing(id);
              // The polling hook will pick up the status change automatically
              console.log("Retry initiated for document:", id);
            } catch (error) {
              console.error("Failed to retry document processing:", error);
              alert("Failed to retry processing. Please try again.");
            }
          }}
          onCancel={async (id) => {
            try {
              const upload = uploads.find((u) => u.id === id);

              // For active uploads, use cancel endpoint (revokes Celery task)
              if (
                upload &&
                upload.status !== "completed" &&
                upload.status !== "failed"
              ) {
                await cancelDocumentProcessing(id);
              } else {
                // For failed/completed, just delete normally
                await deleteDocument(id);
              }

              // Remove from upload tracking
              removeUpload(id);
              // Refresh the document list
              await load();
            } catch (error) {
              console.error("Failed to cancel/delete document:", error);
              alert("Failed to cancel upload. Please try again.");
            }
          }}
        />
      )}
    </div>
  );

  function humanSize(n: number) {
    const u = ["B", "KB", "MB", "GB"];
    let i = 0,
      x = n;
    while (x >= 1024 && i < u.length - 1) {
      x /= 1024;
      i++;
    }
    return `${x.toFixed(1)} ${u[i]}`;
  }
}
