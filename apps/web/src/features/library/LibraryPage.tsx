import { useEffect, useMemo, useRef, useState } from "react";
import type { Document, Folder, CombinedSearchResult, WebClip } from "../../lib/api";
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
  deleteExport,
  cancelExport,
  listWebClips,
  deleteWebClip,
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
import { ExportOptionsModal } from "./components/ExportOptionsModal";
import { ExportProgressPanel } from "./components/ExportProgressPanel";
import { useExportDocument } from "./hooks/useExportDocument";
import type { ExportItem } from "./types/export";
import type { ExportOptions } from "../viewer/hooks/useExportDocument";
import { MobileDetailSheet } from "./components/MobileDetailSheet";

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
  Filter,
  ArrowUpDown,
  Loader2,
  FileDown,
  Menu,
  Globe,
  Library,
} from "lucide-react";
import { useMobile } from "../../hooks/useMobile";

type Row = 
  | { kind: "folder"; folder: Folder } 
  | { kind: "doc"; doc: Document }
  | { kind: "webclip"; clip: WebClip };
type ViewMode = "all" | "home" | "shared-with-me" | "webclips";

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
  const [webclips, setWebclips] = useState<WebClip[]>([]);
  const [sel, setSel] = useState<Document | null>(null);
  const [selWebclip, setSelWebclip] = useState<WebClip | null>(null);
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

  // Export state
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportingDocument, setExportingDocument] = useState<Document | null>(null);
  const [showExportPanel, setShowExportPanel] = useState(false);
  const exportButtonRef = useRef<HTMLButtonElement>(null);
  const [exports, setExports] = useState<ExportItem[]>(() => {
    // Load from localStorage on mount
    try {
      const stored = localStorage.getItem('library-exports');
      if (stored) {
        const parsed = JSON.parse(stored);
        return parsed.map((e: { startedAt: string | number | Date }) => ({
          ...e,
          startedAt: new Date(e.startedAt),
        }));
      }
    } catch (error) {
      console.error('Failed to load exports from localStorage:', error);
    }
    return [];
  });
  const { exportDocument, checkExportStatus, downloadExport } = useExportDocument();

  // Mobile detection
  const { isMobile } = useMobile();

  // Responsive sidebar width based on screen size
  const getSidebarWidth = () => {
    if (typeof window === 'undefined') return 320;
    const width = window.innerWidth;
    // Smaller laptops (768px - 1366px): use narrower sidebar
    if (width >= 768 && width <= 1366) return 240;
    // Larger screens: use full width
    return 320;
  };

  // Sidebar state
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(getSidebarWidth());

  // Update sidebar width on window resize
  useEffect(() => {
    const handleResize = () => {
      setSidebarWidth(getSidebarWidth());
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(
    () => (location.state as { viewMode?: ViewMode })?.viewMode || "all"
  );
  const [detailsPanelOpen, setDetailsPanelOpen] = useState(false);
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [showDetailModal, setShowDetailModal] = useState(false);

  // Semantic search
  const [searchMode, setSearchMode] = useState<"quick" | "semantic">("quick");
  const [semanticResults, setSemanticResults] = useState<CombinedSearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [showSearchResults, setShowSearchResults] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // Search field type
  type SearchFieldType = "title" | "filename" | "author" | "year";
  const [searchFieldType, setSearchFieldType] = useState<SearchFieldType>("title");
  const [showSearchFieldMenu, setShowSearchFieldMenu] = useState(false);
  const searchFieldMenuRef = useRef<HTMLDivElement>(null);

  // Filter and Sort dropdowns
  const [showFilterMenu, setShowFilterMenu] = useState(false);
  const [showSortMenu, setShowSortMenu] = useState(false);
  const [filterType, setFilterType] = useState<"all" | "shared" | "documents" | "recent" | "webclips">("all");
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const sortMenuRef = useRef<HTMLDivElement>(null);

  // Multi-select
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedItems, setSelectedItems] = useState<
    Array<{ kind: "doc" | "folder" | "webclip"; id: number }>
  >([]);
  const [lastSelectedIndex, setLastSelectedIndex] = useState<number | null>(
    null
  );
  const [moveBulk, setMoveBulk] = useState(false);
  // const [_shareBulk, _setShareBulk] = useState(false); // TODO - bulk sharing in development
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

  // Column sorting state
  type SortField = "title" | "author" | "year" | "date_added" | "domain";
  type SortDirection = "asc" | "desc";
  const [sortField, setSortField] = useState<SortField>("title");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");

  // Restore viewMode from location state
  useEffect(() => {
    const state = location.state as { viewMode?: ViewMode } | null;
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

  // Save exports to localStorage whenever they change
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem('library-exports', JSON.stringify(exports));
      } catch (error) {
        console.error('Failed to save exports to localStorage:', error);
      }
    }, 500); // Debounce by 500ms
    return () => clearTimeout(timer);
  }, [exports]);

  // Poll export statuses
  useEffect(() => {
    const activeExports = exports.filter(e =>
      e.status !== 'completed' && e.status !== 'failed'
    );
    if (activeExports.length === 0) return;

    const pollInterval = setInterval(async () => {
      const statusPromises = activeExports.map(exportItem =>
        checkExportStatus(exportItem.id)
          .then(status => ({ exportId: exportItem.id, status }))
          .catch(error => {
            console.error(`Failed to check export status for ${exportItem.id}:`, error);
            return null;
          })
      );

      const results = await Promise.all(statusPromises);
      // Single state update for all exports
      setExports(prev => {
        let updated = prev;
        results.forEach(result => {
          if (result) {
            updated = updated.map(e =>
              e.id === result.exportId
                ? {
                    ...e,
                    status: result.status.status,
                    progress: result.status.progress,
                    current_step: result.status.current_step,
                    download_url: result.status.download_url,
                    file_path: result.status.file_path,
                    file_size: result.status.file_size,
                    filename: result.status.filename,
                    expires_at: result.status.expires_at,
                    annotation_count: result.status.annotation_count,
                    error: result.status.error,
                  }
                : e
            );
          }
        });
        return updated;
      });
    }, 3000); // Poll every 3 seconds

    return () => clearInterval(pollInterval);
  }, [exports, checkExportStatus]);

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

  // Close filter menu when clicking outside
  useEffect(() => {
    if (!showFilterMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        filterMenuRef.current &&
        !filterMenuRef.current.contains(e.target as Node)
      ) {
        setShowFilterMenu(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showFilterMenu]);

  // Close sort menu when clicking outside
  useEffect(() => {
    if (!showSortMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        sortMenuRef.current &&
        !sortMenuRef.current.contains(e.target as Node)
      ) {
        setShowSortMenu(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showSortMenu]);

  // Close search field menu when clicking outside
  useEffect(() => {
    if (!showSearchFieldMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        searchFieldMenuRef.current &&
        !searchFieldMenuRef.current.contains(e.target as Node)
      ) {
        setShowSearchFieldMenu(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showSearchFieldMenu]);

  useEffect(() => {
    if (!selectionMode) return;
    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const isInsideTable =
        target.closest("tbody") || target.closest(".table-responsive");
      const isInsideLibraryRow = target.closest(".library-row");
      const isInsideToolbar = target.closest(".position-fixed");
      const isInsideContextMenu = target.closest(".dropdown-menu");
      const isInsideModal = target.closest(".modal, .bg-white.shadow-lg");
      if (
        !isInsideTable &&
        !isInsideLibraryRow &&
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

  // Auto-close details panel when switching views or focusing on a folder
  useEffect(() => {
    // Close details panel when view mode changes
    setDetailsPanelOpen(false);
  }, [viewMode]);

  useEffect(() => {
    // Keep details panel closed in webclips view (it's only for docs, not webclips)
    if (viewMode === "webclips" && detailsPanelOpen) {
      setDetailsPanelOpen(false);
    }
  }, [viewMode, detailsPanelOpen]);

  useEffect(() => {
    // Close details panel when focused row is a folder or webclip (not a doc)
    if (focusedRow && (focusedRow.kind === "folder" || focusedRow.kind === "webclip")) {
      setDetailsPanelOpen(false);
    }
  }, [focusedRow]);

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

    // Filter folders based on search field type
    let filteredFolders = folders.filter((f) => {
      if (!qx) return true;
      // For folders, only search by name regardless of field type
      return f.name.toLowerCase().includes(qx);
    });

    // Apply filter type to folders
    // Hide folders completely in All Content and Web Clips views (flat list)
    if (viewMode === "all" || viewMode === "webclips") {
      filteredFolders = [];
    } else if (filterType === "shared") {
      // Show folders that are shared by me OR shared with me
      filteredFolders = filteredFolders.filter((f) =>
        f.is_shared || (f.my_role && f.my_role !== 'owner')
      );
    } else if (filterType === "documents" || filterType === "webclips") {
      // Exclude folders when showing documents only or webclips only
      filteredFolders = [];
    }

    const folderRows: Row[] = filteredFolders.map((folder) => ({ kind: "folder", folder }));

    // Filter documents based on search field type
    let filteredDocs = docs.filter((d) => {
      if (!qx) return true;

      switch (searchFieldType) {
        case "title":
          return (d.extracted_title || d.title || "").toLowerCase().includes(qx);
        case "filename":
          return (d.title || "").toLowerCase().includes(qx);
        case "author":
          return (d.author || "").toLowerCase().includes(qx);
        case "year":
          return (d.publication_year?.toString() || "").includes(qx);
        default:
          return (d.extracted_title || d.title || "").toLowerCase().includes(qx);
      }
    });

    // Apply filter type to documents
    if (filterType === "shared") {
      // Show documents that are shared by me OR shared with me
      filteredDocs = filteredDocs.filter((d) =>
        d.is_shared || (d.my_role && d.my_role !== 'owner')
      );
    } else if (filterType === "recent") {
      // Filter documents from last 7 days
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
      filteredDocs = filteredDocs.filter((d) => {
        if (!d.created_at) return false;
        const createdDate = new Date(d.created_at);
        return createdDate >= sevenDaysAgo;
      });
    } else if (filterType === "webclips") {
      // Exclude documents when showing webclips only
      filteredDocs = [];
    }

    const docRows: Row[] = filteredDocs.map((doc) => ({ kind: "doc", doc }));

    // Filter webclips based on search query
    let filteredWebclips = webclips.filter((clip) => {
      if (!qx) return true;
      // Search by title and domain
      return (
        (clip.title || "").toLowerCase().includes(qx) ||
        (clip.domain || "").toLowerCase().includes(qx) ||
        (clip.author || "").toLowerCase().includes(qx)
      );
    });

    // Apply filter type to webclips
    if (filterType === "recent") {
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
      filteredWebclips = filteredWebclips.filter((clip) => {
        if (!clip.created_at) return false;
        const createdDate = new Date(clip.created_at);
        return createdDate >= sevenDaysAgo;
      });
    } else if (filterType === "documents" || filterType === "shared") {
      // For "documents" or "shared" filter, exclude webclips
      filteredWebclips = [];
    }
    // For "webclips" filter: handled below in docRows (exclude docs)

    const webclipRows: Row[] = filteredWebclips.map((clip) => ({ kind: "webclip", clip }));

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
      } else if (sortField === "date_added") {
        const dateA = a.doc.created_at ? new Date(a.doc.created_at).getTime() : 0;
        const dateB = b.doc.created_at ? new Date(b.doc.created_at).getTime() : 0;
        comparison = dateA - dateB;
      }

      return sortDirection === "asc" ? comparison : -comparison;
    });

    // Sort webclips by date added (most recent first by default)
    const sortedWebclipRows = [...webclipRows].sort((a, b) => {
      if (a.kind !== "webclip" || b.kind !== "webclip") return 0;
      
      let comparison = 0;
      if (sortField === "title") {
        const titleA = a.clip.title || "";
        const titleB = b.clip.title || "";
        comparison = titleA.localeCompare(titleB);
      } else if (sortField === "domain") {
        const domainA = a.clip.domain || "";
        const domainB = b.clip.domain || "";
        comparison = domainA.localeCompare(domainB);
      } else if (sortField === "author") {
        const authorA = a.clip.author || "";
        const authorB = b.clip.author || "";
        comparison = authorA.localeCompare(authorB);
      } else if (sortField === "date_added") {
        const dateA = a.clip.created_at ? new Date(a.clip.created_at).getTime() : 0;
        const dateB = b.clip.created_at ? new Date(b.clip.created_at).getTime() : 0;
        comparison = dateA - dateB;
      } else {
        // Default sort by date for webclips
        const dateA = a.clip.created_at ? new Date(a.clip.created_at).getTime() : 0;
        const dateB = b.clip.created_at ? new Date(b.clip.created_at).getTime() : 0;
        comparison = dateB - dateA; // Most recent first
      }

      return sortDirection === "asc" ? comparison : -comparison;
    });

    // For "all" viewMode, mix docs and webclips together sorted by the selected field
    // For other viewModes, keep them separate
    if (viewMode === "all" || viewMode === "webclips") {
      // Combine docs and webclips, then sort together by the current sortField
      const mixedContentRows: Row[] = [...sortedDocRows, ...sortedWebclipRows].sort((a, b) => {
        // Helper to get title
        const getTitle = (row: Row): string => {
          if (row.kind === "doc") {
            return row.doc.extracted_title || row.doc.title || "";
          } else if (row.kind === "webclip") {
            return row.clip.title || "";
          }
          return "";
        };
        
        // Helper to get author
        const getAuthor = (row: Row): string => {
          if (row.kind === "doc") {
            return row.doc.author || "";
          } else if (row.kind === "webclip") {
            return row.clip.author || "";
          }
          return "";
        };
        
        // Helper to get date
        const getDate = (row: Row): number => {
          if (row.kind === "doc") {
            return row.doc.created_at ? new Date(row.doc.created_at).getTime() : 0;
          } else if (row.kind === "webclip") {
            return row.clip.created_at ? new Date(row.clip.created_at).getTime() : 0;
          }
          return 0;
        };
        
        let comparison = 0;
        
        if (sortField === "title") {
          comparison = getTitle(a).localeCompare(getTitle(b));
        } else if (sortField === "author") {
          comparison = getAuthor(a).localeCompare(getAuthor(b));
        } else if (sortField === "date_added") {
          comparison = getDate(a) - getDate(b);
        } else {
          // Default: sort by title
          comparison = getTitle(a).localeCompare(getTitle(b));
        }
        
        return sortDirection === "asc" ? comparison : -comparison;
      });
      
      return [...folderRows, ...mixedContentRows];
    }

    return [...folderRows, ...sortedDocRows, ...sortedWebclipRows];
  }, [folders, docs, webclips, q, sortField, sortDirection, filterType, searchFieldType, viewMode]);

  const isSelected = (kind: "doc" | "folder" | "webclip", id: number) =>
    selectedItems.some((x) => x.kind === kind && x.id === id);

  // Format file size
  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round(bytes / Math.pow(k, i) * 10) / 10 + " " + sizes[i];
  };

  // Format date
  const formatDate = (dateString: string): string => {
    const date = new Date(dateString);
    const now = new Date();
    const diffTime = Math.abs(now.getTime() - date.getTime());
    const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays === 0) return "Today";
    if (diffDays === 1) return "Yesterday";
    if (diffDays < 7) return `${diffDays} days ago`;

    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };

  const toggleSelect = (kind: "doc" | "folder" | "webclip", id: number) => {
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
      (f: File & { webkitRelativePath?: string }) =>
        f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")
    );
    const paths = pdfs.map((f: File & { webkitRelativePath?: string }) => f.webkitRelativePath || f.name);
    setUploading(true);
    setUploadComplete(false);
    try {
      const { created } = await bulkUpload(
        pdfs as File[],
        paths,
        viewMode === "shared-with-me" ? null : currentFolderId
      );
      // Track each new document in the upload progress panel, like single-file uploads.
      // The library only lists completed documents, so without this the folder looks empty.
      for (const doc of created) {
        const file = pdfs[doc.index];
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

  const handleExportClick = (doc: Document) => {
    setExportingDocument(doc);
    setShowExportModal(true);
  };

  const handleExport = async (options: ExportOptions) => {
    if (!exportingDocument) return;

    try {
      const taskId = await exportDocument(exportingDocument.id, options);

      const newExport: ExportItem = {
        id: taskId,
        documentTitle: exportingDocument.extracted_title || exportingDocument.title,
        status: 'pending',
        progress: 0,
        startedAt: new Date(),
      };

      setExports(prev => [newExport, ...prev]);
      setShowExportModal(false);
      setExportingDocument(null);
    } catch (error) {
      console.error('Failed to start export:', error);
      alert('Failed to start export. Please try again.');
    }
  };

  const handleRemoveExport = async (id: string) => {
    // Remove from UI
    setExports(prev => prev.filter(e => e.id !== id));

    // Delete file from storage
    try {
      await deleteExport(id);
    } catch (error) {
      console.error('Failed to delete export:', error);
    }
  };

  const handleCancelExport = async (id: string) => {
    try {
      await cancelExport(id);

      // Update status to cancelled/failed
      setExports(prev => prev.map(e =>
        e.id === id
          ? { ...e, status: 'failed' as const, error: 'Cancelled by user' }
          : e
      ));
    } catch (error) {
      console.error('Failed to cancel export:', error);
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
    const tasks: Promise<unknown>[] = [];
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
    } catch (error: unknown) {
      console.error("Semantic search failed:", error);
      const err = error as { response?: { data?: { detail?: string } } };
      alert(err.response?.data?.detail || "Search failed. Please try again.");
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

    // Helper to find row index
    const findRowIndex = (targetRow: Row) => {
      return rows.findIndex((r) => {
        if (r.kind === "folder" && targetRow.kind === "folder") {
          return r.folder.id === targetRow.folder.id;
        }
        if (r.kind === "doc" && targetRow.kind === "doc") {
          return r.doc.id === targetRow.doc.id;
        }
        if (r.kind === "webclip" && targetRow.kind === "webclip") {
          return r.clip.id === targetRow.clip.id;
        }
        return false;
      });
    };

    // Helper to get selection item from row
    const getSelectionItem = (r: Row): { kind: "doc" | "folder" | "webclip"; id: number } | null => {
      if (r.kind === "folder") return { kind: "folder", id: r.folder.id };
      if (r.kind === "doc") return { kind: "doc", id: r.doc.id };
      if (r.kind === "webclip") return { kind: "webclip", id: r.clip.id };
      return null;
    };

    // shift+click range
    if (e.shiftKey && lastSelectedIndex !== null) {
      const currentIndex = findRowIndex(row);
      const start = Math.min(lastSelectedIndex, currentIndex);
      const end = Math.max(lastSelectedIndex, currentIndex);
      const rangeItems = rows
        .slice(start, end + 1)
        .map(getSelectionItem)
        .filter((item): item is { kind: "doc" | "folder" | "webclip"; id: number } => item !== null);
      setSelectedItems(rangeItems);
      setSelectionMode(true);
      return;
    }

    // ctrl/cmd multi
    if (e.ctrlKey || e.metaKey) {
      const currentIndex = findRowIndex(row);
      setLastSelectedIndex(currentIndex);
      if (row.kind === "folder") toggleSelect("folder", row.folder.id);
      else if (row.kind === "doc") toggleSelect("doc", row.doc.id);
      else if (row.kind === "webclip") toggleSelect("webclip", row.clip.id);
      setSelectionMode(true);
      return;
    }

    // regular selection mode click
    if (selectionMode) {
      const currentIndex = findRowIndex(row);
      setLastSelectedIndex(currentIndex);
      if (row.kind === "folder") toggleSelect("folder", row.folder.id);
      else if (row.kind === "doc") toggleSelect("doc", row.doc.id);
      else if (row.kind === "webclip") toggleSelect("webclip", row.clip.id);
      return;
    }

    // Check if already focused
    const isAlreadyFocused =
      (row.kind === "folder" &&
        focusedRow?.kind === "folder" &&
        row.folder.id === focusedRow.folder.id) ||
      (row.kind === "doc" &&
        focusedRow?.kind === "doc" &&
        row.doc.id === focusedRow.doc.id) ||
      (row.kind === "webclip" &&
        focusedRow?.kind === "webclip" &&
        row.clip.id === focusedRow.clip.id);

    if (isAlreadyFocused) {
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      if (row.kind === "folder") {
        setSel(null);
        setSelWebclip(null);
        setFocusedRow(null);
        navigate(`/library/f/${row.folder.id}`, { state: { viewMode } });
      } else if (row.kind === "doc") {
        navigate(`/doc/${row.doc.id}`, {
          state: { folderId: currentFolderId ?? null, viewMode },
        });
      } else if (row.kind === "webclip") {
        // Open webclip URL in new tab
        window.open(row.clip.url, "_blank", "noopener,noreferrer");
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
            row.doc.id === lastClick.row.doc.id) ||
          (row.kind === "webclip" &&
            lastClick.row.kind === "webclip" &&
            row.clip.id === lastClick.row.clip.id));

      if (isDoubleClick) {
        if (clickTimerRef.current) {
          clearTimeout(clickTimerRef.current);
          clickTimerRef.current = null;
        }
        if (row.kind === "folder") {
          setSel(null);
          setSelWebclip(null);
          setFocusedRow(null);
          navigate(`/library/f/${row.folder.id}`, { state: { viewMode } });
        } else if (row.kind === "doc") {
          navigate(`/doc/${row.doc.id}`, {
            state: { folderId: currentFolderId ?? null, viewMode },
          });
        } else if (row.kind === "webclip") {
          // Open webclip URL in new tab
          window.open(row.clip.url, "_blank", "noopener,noreferrer");
        }
        lastClickRef.current = null;
      } else {
        lastClickRef.current = { row, time: now };
        if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
        clickTimerRef.current = window.setTimeout(() => {
          setFocusedRow(row);
          if (row.kind === "doc") {
            setSel(row.doc);
            setSelWebclip(null);
          } else if (row.kind === "webclip") {
            setSel(null);
            setSelWebclip(row.clip);
          } else {
            setSel(null);
            setSelWebclip(null);
          }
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

  // Handler for sidebar and header clicks to unfocus when clicking empty space
  const handleUnfocusClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    // Only unfocus if clicking on empty space (not on buttons, links, etc.)
    if (
      t.closest(
        "button, a, input, label, textarea, select, .btn, .form-control"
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

  // Bulk share functionality - currently in development
  // const handleBulkShare = () => {
  //   if (selectedItems.length === 0) return;
  //   alert(
  //     `Bulk sharing is currently in development. Please select items one at a time to share them.`
  //   );
  //   setShareBulk(false);
  // };

  // Three-path handler for Home/Shared nav (fixes "clicking Home in Home" empties list)
  const handleViewModeChange = (mode: ViewMode) => {
    if (mode !== viewMode) {
      isNavigatingRef.current = true;
      setSel(null);
      setFocusedRow(null);
      setCrumbs([]);
      setSelectedItems([]);
      setSelectionMode(false);
      setFilterType("all"); // Reset filter when switching view modes
      // Reset navigation history on viewmode change
      setNavigationHistory([{ folderId: null, viewMode: mode }]);
      setHistoryIndex(0);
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
      // For webclips view, only fetch webclips (no folders/docs)
      if (viewMode === "webclips") {
        const clips = await listWebClips();
        setWebclips(clips);
        setDocs([]);
        setFolders([]);
        setSel(null);
        setSelWebclip(null);
      } else if (viewMode === "all") {
        // Fetch everything - docs, folders, and webclips
        const [d, f, clips] = await Promise.all([
          listDocumentsByFolder(currentFolderId ?? null, viewMode),
          listFolders(currentFolderId ?? null, viewMode),
          listWebClips(),
        ]);
        setDocs(d);
        setFolders(f);
        setWebclips(clips);
        if (!d.length) setSel(null);
      } else {
        // home or shared-with-me: just docs and folders
        const [d, f] = await Promise.all([
          listDocumentsByFolder(currentFolderId ?? null, viewMode),
          listFolders(currentFolderId ?? null, viewMode),
        ]);
        setDocs(d);
        setFolders(f);
        setWebclips([]);
        if (!d.length) setSel(null);
      }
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

  return (
    <div className="h-100 d-flex">

      {/* Mobile Backdrop */}
      {isMobile && mobileSidebarOpen && (
        <div
          className="position-fixed d-md-none"
          style={{
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.5)',
            zIndex: 1039,
          }}
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}

      {/* SIDEBAR */}
      <div
        className={`border-end bg-light d-flex flex-column ${isMobile ? (mobileSidebarOpen ? 'mobile-sidebar-open' : '') : ''}`}
        style={{
          // Desktop: normal sidebar
          ...(!isMobile ? {
            width: sidebarCollapsed ? 60 : sidebarWidth,
            transition: "width 0.3s ease",
            position: "relative",
            flexShrink: 0,
            overflow: "hidden",
          } : {
            // Mobile: overlay sidebar
            position: 'fixed',
            top: 0,
            left: 0,
            bottom: 0,
            width: '85%',
            maxWidth: 320,
            zIndex: 1040,
            transform: mobileSidebarOpen ? 'translateX(0)' : 'translateX(-100%)',
            transition: 'transform 0.3s ease-in-out',
            boxShadow: mobileSidebarOpen ? '4px 0 16px rgba(0,0,0,0.2)' : 'none',
            overflow: "hidden",
          }),
        }}
        onClick={handleUnfocusClick}
      >
        <div className="p-3 border-bottom bg-white d-flex align-items-center justify-content-between">
          {/* Mobile close button */}
          {isMobile && (
            <button
              className="btn btn-sm btn-link text-secondary p-0 d-md-none"
              onClick={() => setMobileSidebarOpen(false)}
              title="Close sidebar"
              style={{ width: 44, height: 44 }}
              aria-label="Close navigation"
            >
              <X size={20} />
            </button>
          )}

          {/* Desktop: Library label */}
          {!isMobile && !sidebarCollapsed && (
            <span className="fw-semibold text-secondary" style={{ fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "0.5px" }}>Library</span>
          )}

          {/* Mobile: Library label */}
          {isMobile && (
            <span className="fw-semibold text-secondary" style={{ fontSize: "0.75rem", textTransform: "uppercase", letterSpacing: "0.5px" }}>Library</span>
          )}

          {/* Desktop collapse button */}
          {!isMobile && (
            <button
              className="btn btn-sm btn-link text-secondary p-0 d-none d-md-block"
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              style={{ marginLeft: sidebarCollapsed ? 0 : "auto" }}
            >
              {sidebarCollapsed ? (
                <ChevronRight size={20} />
              ) : (
                <ChevronLeft size={20} />
              )}
            </button>
          )}
        </div>

        <nav className="p-3">
          {/* All Content - Default landing page */}
          <button
            className={`sidebar-nav-item ${
              viewMode === "all" ? "active" : ""
            }`}
            onClick={() => {
              handleViewModeChange("all");
              if (isMobile) setMobileSidebarOpen(false);
            }}
            disabled={loading}
            style={{
              opacity: loading ? 0.6 : 1,
              justifyContent: (isMobile || !sidebarCollapsed) ? "flex-start" : "center",
            }}
            title="All Content"
          >
            <Library size={20} />
            {(isMobile || !sidebarCollapsed) && <span>All Content</span>}
          </button>

          {/* My Library (was Home) */}
          <button
            className={`sidebar-nav-item ${
              viewMode === "home" ? "active" : ""
            }`}
            onClick={() => {
              handleViewModeChange("home");
              if (isMobile) setMobileSidebarOpen(false);
            }}
            disabled={loading}
            style={{
              opacity: loading ? 0.6 : 1,
              justifyContent: (isMobile || !sidebarCollapsed) ? "flex-start" : "center",
            }}
            title="My Library"
          >
            <Home size={20} />
            {(isMobile || !sidebarCollapsed) && <span>My Library</span>}
          </button>

          {/* Shared with me */}
          <button
            className={`sidebar-nav-item ${
              viewMode === "shared-with-me" ? "active" : ""
            }`}
            onClick={() => {
              handleViewModeChange("shared-with-me");
              if (isMobile) setMobileSidebarOpen(false);
            }}
            disabled={loading}
            style={{
              opacity: loading ? 0.6 : 1,
              justifyContent: (isMobile || !sidebarCollapsed) ? "flex-start" : "center",
            }}
            title="Shared with me"
          >
            <Users size={20} />
            {(isMobile || !sidebarCollapsed) && <span>Shared with me</span>}
          </button>

          {/* Web Clips */}
          <button
            className={`sidebar-nav-item ${
              viewMode === "webclips" ? "active" : ""
            }`}
            onClick={() => {
              handleViewModeChange("webclips");
              if (isMobile) setMobileSidebarOpen(false);
            }}
            disabled={loading}
            style={{
              opacity: loading ? 0.6 : 1,
              justifyContent: (isMobile || !sidebarCollapsed) ? "flex-start" : "center",
            }}
            title="Web Clips"
          >
            <Globe size={20} />
            {(isMobile || !sidebarCollapsed) && <span>Web Clips</span>}
          </button>

          {/* Add New Button */}
          <div className="position-relative" ref={newMenuRef}>
          <button
            className="sidebar-nav-item"
            onClick={() => {
              // Redirect to My Library if in any other viewmode
              if (viewMode !== "home") {
                setViewMode("home");
                navigate("/library");
              }
              setShowNewMenu(!showNewMenu);
            }}
            title={
              uploading ? "Uploading" : uploadComplete ? "Uploaded" : "Add New"
            }
            disabled={uploading}
            style={{
              justifyContent: (isMobile || !sidebarCollapsed) ? "flex-start" : "center",
            }}
          >
            {uploading ? (
              <div
                className="spinner-border spinner-border-sm"
                role="status"
                style={{ width: 20, height: 20 }}
              >
                <span className="visually-hidden">Loading...</span>
              </div>
            ) : uploadComplete ? (
              <Check size={20} className="text-success" />
            ) : (
              <Plus size={20} />
            )}
            {(isMobile || !sidebarCollapsed) && (
              <span>
                {uploading ? "Uploading..." : uploadComplete ? "Uploaded" : "Add New"}
              </span>
            )}
          </button>

          {(isMobile || !sidebarCollapsed) && showNewMenu && (
            <div
              className="position-absolute bg-white border rounded shadow-lg"
              style={{
                top: 48,
                left: 0,
                right: 0,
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
                  // @ts-expect-error - webkitdirectory is non-standard but widely supported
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

          {sidebarCollapsed && showNewMenu && (
            <div
              className="position-absolute bg-white border rounded shadow-lg"
              style={{
                top: 0,
                left: 60,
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
                  // @ts-expect-error - webkitdirectory is non-standard but widely supported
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
        </nav>

        <div className="flex-grow-1"></div>

        {(isMobile || !sidebarCollapsed) && (
          <div className="px-3 py-2 border-top" style={{ backgroundColor: "#f9fafb" }}>
            <div className="text-secondary" style={{ fontSize: "0.8125rem", lineHeight: "1.5" }}>
              <div>{docs.length} document{docs.length !== 1 ? "s" : ""}</div>
              <div>{folders.length} folder{folders.length !== 1 ? "s" : ""}</div>
            </div>
          </div>
        )}
      </div>

      {/* MAIN */}
      <div
        className="flex-grow-1 d-flex flex-column"
        style={{ minWidth: isMobile ? 0 : 600, overflow: "hidden" }}
        onClick={handleMainClick}
      >
        <div className="px-3 pt-3 flex-shrink-0" onClick={handleUnfocusClick}>
        {/* Top bar */}
        <div className="d-flex align-items-center justify-content-between mb-3">
          <div className="d-flex align-items-center gap-2">
            {/* Hamburger menu button (mobile only) */}
            {isMobile && (
              <button
                className="btn btn-light border-0 d-md-none"
                onClick={() => setMobileSidebarOpen(true)}
                title="Open navigation"
                style={{
                  width: 44,
                  height: 44,
                  padding: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
                aria-label="Open navigation menu"
              >
                <Menu size={20} />
              </button>
            )}

            <div className="d-flex align-items-center gap-1">
              <button
                className="btn btn-sm btn-light border-0"
                onClick={goBack}
                disabled={!canGoBack || loading}
                title="Go back"
                style={{
                  width: isMobile ? 44 : 28,
                  height: isMobile ? 44 : 28,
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
                  width: isMobile ? 44 : 28,
                  height: isMobile ? 44 : 28,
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

            <div className="breadcrumb-wrapper position-relative" style={{
              overflowX: isMobile ? 'auto' : 'visible',
              WebkitOverflowScrolling: 'touch',
              scrollbarWidth: 'none',
              msOverflowStyle: 'none',
            }}>
              <nav aria-label="breadcrumb" style={{ whiteSpace: isMobile ? 'nowrap' : 'normal' }}>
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
                        My Library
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
                ) : viewMode === "shared-with-me" ? (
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
                ) : viewMode === "webclips" ? (
                  <li className="breadcrumb-item">
                    <span
                      className="d-flex align-items-center"
                      style={{
                        color: "#212529",
                        fontWeight: 600,
                      }}
                    >
                      <Globe size={16} className="me-1" strokeWidth={2} />
                      Web Clips
                    </span>
                  </li>
                ) : (
                  // viewMode === "all"
                  <li className="breadcrumb-item">
                    <span
                      className="d-flex align-items-center"
                      style={{
                        color: "#212529",
                        fontWeight: 600,
                      }}
                    >
                      <Library size={16} className="me-1" strokeWidth={2} />
                      All Content
                    </span>
                  </li>
                )}
              </ol>
            </nav>

            {/* Fade gradient on right (mobile only) */}
            {isMobile && (
              <div className="d-md-none position-absolute" style={{
                right: 0,
                top: 0,
                bottom: 0,
                width: 50,
                background: 'linear-gradient(to left, #f9fafb 30%, rgba(249,250,251,0) 100%)',
                pointerEvents: 'none',
              }} />
            )}
          </div>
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

            {exports.length > 0 && (
              <button
                ref={exportButtonRef}
                className="btn btn-sm btn-light border-0 position-relative"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowExportPanel(!showExportPanel);
                }}
                title="Show exports"
                style={{
                  width: 32,
                  height: 32,
                  padding: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <FileDown size={16} strokeWidth={2} />
                {exports.filter(
                  (e) => e.status !== "completed" && e.status !== "failed"
                ).length > 0 && (
                  <span
                    className="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-primary"
                    style={{ fontSize: "0.6rem", padding: "2px 5px" }}
                  >
                    {
                      exports.filter(
                        (e) => e.status !== "completed" && e.status !== "failed"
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

        {/* Search and Filter/Sort */}
        <div className="mb-3">
          <div className="d-flex gap-2 align-items-center">
            <div className="position-relative flex-grow-1" ref={searchFieldMenuRef}>
              {searchMode === "quick" && (
                <button
                  className="d-flex align-items-center position-absolute border-0"
                  style={{
                    left: 12,
                    top: "50%",
                    transform: "translateY(-50%)",
                    zIndex: 10,
                    cursor: "pointer",
                    padding: "4px 8px",
                    borderRadius: "4px",
                    fontSize: "0.9375rem",
                    color: "#374151",
                    fontWeight: 600,
                    textTransform: "capitalize",
                    letterSpacing: "0.01em",
                    backgroundColor: showSearchFieldMenu ? "#f3f4f6" : "transparent",
                    transition: "background-color 0.15s ease"
                  }}
                  onClick={() => setShowSearchFieldMenu(!showSearchFieldMenu)}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor = "#f3f4f6";
                  }}
                  onMouseLeave={(e) => {
                    if (!showSearchFieldMenu) {
                      e.currentTarget.style.backgroundColor = "transparent";
                    }
                  }}
                >
                  {searchFieldType === "filename" ? "File Name" : searchFieldType === "year" ? "Year" : searchFieldType}:
                </button>
              )}

              {showSearchFieldMenu && (
                <div
                  className="position-absolute bg-white border rounded shadow-lg"
                  style={{
                    top: 48,
                    left: 0,
                    minWidth: 160,
                    zIndex: 1050,
                  }}
                >
                  {(["title", "filename", "author", "year"] as SearchFieldType[]).map((field) => (
                    <button
                      key={field}
                      className={`btn btn-link text-decoration-none w-100 text-start px-3 py-2 ${
                        searchFieldType === field ? "text-primary fw-semibold" : "text-dark"
                      }`}
                      onClick={() => {
                        setSearchFieldType(field);
                        setShowSearchFieldMenu(false);
                      }}
                      style={{ borderRadius: 0, textTransform: "capitalize" }}
                    >
                      {field === "filename" ? "File Name" : field === "year" ? "Publication Year" : field}
                    </button>
                  ))}
                </div>
              )}

              <input
                className="form-control modern-search-input"
                placeholder={
                  searchMode === "semantic"
                    ? "Ask a question about your documents..."
                    : `Search by ${searchFieldType === "filename" ? "file name" : searchFieldType}...`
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
                style={{
                  paddingLeft: searchMode === "semantic"
                    ? 14
                    : (searchFieldType === "filename" ? 110 : searchFieldType === "year" ? 75 : searchFieldType === "author" ? 85 : 75),
                  paddingRight: searchMode === "semantic" ? 42 : 14,
                  height: 42,
                  borderRadius: 8,
                  border: "1px solid #e5e7eb",
                  fontSize: "0.9375rem"
                }}
              />

              {/* Search icon button (only in semantic mode) */}
              {searchMode === "semantic" && (
                <button
                  onClick={handleSemanticSearch}
                  disabled={searchLoading || !searchQuery.trim()}
                  className="btn p-0 border-0"
                  style={{
                    position: "absolute",
                    right: 8,
                    top: "50%",
                    transform: "translateY(-50%)",
                    width: 32,
                    height: 32,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: "transparent",
                    color: searchLoading || !searchQuery.trim() ? "#9ca3af" : "#3b82f6",
                    cursor: searchLoading || !searchQuery.trim() ? "not-allowed" : "pointer",
                    transition: "color 0.2s ease",
                  }}
                  title="Search"
                >
                  {searchLoading ? (
                    <Loader2 size={18} className="spin" />
                  ) : (
                    <Search size={18} />
                  )}
                </button>
              )}
            </div>

            {/* PaperPal AI Search Button */}
            <button
              className="btn d-flex align-items-center justify-content-center"
              onClick={() => {
                if (searchMode === "quick") {
                  setSearchMode("semantic");
                  setQ("");
                } else if (searchMode === "semantic" && !searchQuery.trim()) {
                  // Toggle off AI mode if no query
                  setSearchMode("quick");
                } else {
                  handleSemanticSearch();
                }
              }}
              disabled={searchLoading}
              title={
                searchMode === "quick"
                  ? "PaperPal AI Search"
                  : "Search with PaperPal AI (click again to exit)"
              }
              style={{
                width: 42,
                height: 42,
                borderRadius: 8,
                padding: 0,
                border: "none",
                background: searchMode === "semantic" ? "#3b82f6" : "#f3f4f6",
                color: searchMode === "semantic" ? "#ffffff" : "#374151",
                transition: "all 0.2s ease",
              }}
              onMouseEnter={(e) => {
                if (searchMode === "semantic") {
                  e.currentTarget.style.background = "#2563eb";
                } else {
                  e.currentTarget.style.background = "#e5e7eb";
                }
              }}
              onMouseLeave={(e) => {
                if (searchMode === "semantic") {
                  e.currentTarget.style.background = "#3b82f6";
                } else {
                  e.currentTarget.style.background = "#f3f4f6";
                }
              }}
            >
              <Sparkles size={18} />
            </button>

            {/* Filter Button */}
            <div className="position-relative" ref={filterMenuRef}>
              <button
                className="btn d-flex align-items-center justify-content-center"
                onClick={() => setShowFilterMenu(!showFilterMenu)}
                title="Filter"
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 8,
                  padding: 0,
                  border: "none",
                  background: showFilterMenu ? "#f3f4f6" : "#f9fafb",
                  color: "#374151",
                  transition: "all 0.2s ease",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "#f3f4f6";
                }}
                onMouseLeave={(e) => {
                  if (!showFilterMenu) {
                    e.currentTarget.style.background = "#f9fafb";
                  }
                }}
              >
                <Filter size={18} />
              </button>

              {showFilterMenu && (
                <div
                  className="position-absolute bg-white border rounded shadow-lg"
                  style={{
                    top: 48,
                    right: 0,
                    minWidth: 180,
                    zIndex: 1050,
                  }}
                >
                  {/* All option - always shown */}
                  <button
                    className={`btn btn-link text-decoration-none w-100 text-start px-3 py-2 ${
                      filterType === "all" ? "text-primary fw-semibold" : "text-dark"
                    }`}
                    onClick={() => {
                      setFilterType("all");
                      setShowFilterMenu(false);
                    }}
                    style={{ borderRadius: 0 }}
                  >
                    All
                  </button>

                  {/* Recent - always shown */}
                  <button
                    className={`btn btn-link text-decoration-none w-100 text-start px-3 py-2 ${
                      filterType === "recent" ? "text-primary fw-semibold" : "text-dark"
                    }`}
                    onClick={() => {
                      setFilterType("recent");
                      setShowFilterMenu(false);
                    }}
                    style={{ borderRadius: 0 }}
                  >
                    Recent
                  </button>

                  {/* Documents Only - shown for home, shared-with-me, all */}
                  {(viewMode === "home" || viewMode === "shared-with-me" || viewMode === "all") && (
                    <button
                      className={`btn btn-link text-decoration-none w-100 text-start px-3 py-2 ${
                        filterType === "documents" ? "text-primary fw-semibold" : "text-dark"
                      }`}
                      onClick={() => {
                        setFilterType("documents");
                        setShowFilterMenu(false);
                      }}
                      style={{ borderRadius: 0 }}
                    >
                      Documents
                    </button>
                  )}

                  {/* Shared by Me - only for home */}
                  {viewMode === "home" && (
                    <button
                      className={`btn btn-link text-decoration-none w-100 text-start px-3 py-2 ${
                        filterType === "shared" ? "text-primary fw-semibold" : "text-dark"
                      }`}
                      onClick={() => {
                        setFilterType("shared");
                        setShowFilterMenu(false);
                      }}
                      style={{ borderRadius: 0 }}
                    >
                      Shared by Me
                    </button>
                  )}

                  {/* Shared - for all content view (shows shared by me + shared with me) */}
                  {viewMode === "all" && (
                    <button
                      className={`btn btn-link text-decoration-none w-100 text-start px-3 py-2 ${
                        filterType === "shared" ? "text-primary fw-semibold" : "text-dark"
                      }`}
                      onClick={() => {
                        setFilterType("shared");
                        setShowFilterMenu(false);
                      }}
                      style={{ borderRadius: 0 }}
                    >
                      Shared
                    </button>
                  )}

                  {/* Web Clips - only for all content */}
                  {viewMode === "all" && (
                    <button
                      className={`btn btn-link text-decoration-none w-100 text-start px-3 py-2 ${
                        filterType === "webclips" ? "text-primary fw-semibold" : "text-dark"
                      }`}
                      onClick={() => {
                        setFilterType("webclips");
                        setShowFilterMenu(false);
                      }}
                      style={{ borderRadius: 0 }}
                    >
                      Web Clips
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Sort Button */}
            <div className="position-relative" ref={sortMenuRef}>
              <button
                className="btn d-flex align-items-center justify-content-center"
                onClick={() => setShowSortMenu(!showSortMenu)}
                title="Sort"
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 8,
                  padding: 0,
                  border: "none",
                  background: showSortMenu ? "#f3f4f6" : "#f9fafb",
                  color: "#374151",
                  transition: "all 0.2s ease",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "#f3f4f6";
                }}
                onMouseLeave={(e) => {
                  if (!showSortMenu) {
                    e.currentTarget.style.background = "#f9fafb";
                  }
                }}
              >
                <ArrowUpDown size={18} />
              </button>

              {showSortMenu && (
                <div
                  className="position-absolute bg-white border rounded shadow-lg"
                  style={{
                    top: 48,
                    right: 0,
                    minWidth: 180,
                    zIndex: 1050,
                  }}
                >
                  {/* Title - always shown */}
                  <button
                    className="btn btn-link text-decoration-none w-100 text-start px-3 py-2 d-flex align-items-center gap-1"
                    onClick={() => {
                      handleSort("title");
                      setShowSortMenu(false);
                    }}
                    style={{
                      borderRadius: 0,
                      background: sortField === "title" ? "rgba(59, 130, 246, 0.08)" : "transparent",
                      color: sortField === "title" ? "#2563eb" : "#374151",
                      fontWeight: sortField === "title" ? 600 : 400,
                    }}
                  >
                    Title
                    {sortField === "title" && (
                      sortDirection === "asc" ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                    )}
                  </button>

                  {/* Domain - only for webclips */}
                  {viewMode === "webclips" && (
                    <button
                      className="btn btn-link text-decoration-none w-100 text-start px-3 py-2 d-flex align-items-center gap-1"
                      onClick={() => {
                        handleSort("domain");
                        setShowSortMenu(false);
                      }}
                      style={{
                        borderRadius: 0,
                        background: sortField === "domain" ? "rgba(59, 130, 246, 0.08)" : "transparent",
                        color: sortField === "domain" ? "#2563eb" : "#374151",
                        fontWeight: sortField === "domain" ? 600 : 400,
                      }}
                    >
                      Domain
                      {sortField === "domain" && (
                        sortDirection === "asc" ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                      )}
                    </button>
                  )}

                  {/* Author - always shown */}
                  <button
                    className="btn btn-link text-decoration-none w-100 text-start px-3 py-2 d-flex align-items-center gap-1"
                    onClick={() => {
                      handleSort("author");
                      setShowSortMenu(false);
                    }}
                    style={{
                      borderRadius: 0,
                      background: sortField === "author" ? "rgba(59, 130, 246, 0.08)" : "transparent",
                      color: sortField === "author" ? "#2563eb" : "#374151",
                      fontWeight: sortField === "author" ? 600 : 400,
                    }}
                  >
                    Author
                    {sortField === "author" && (
                      sortDirection === "asc" ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                    )}
                  </button>

                  {/* Year - only for home, shared-with-me */}
                  {(viewMode === "home" || viewMode === "shared-with-me") && (
                    <button
                      className="btn btn-link text-decoration-none w-100 text-start px-3 py-2 d-flex align-items-center gap-1"
                      onClick={() => {
                        handleSort("year");
                        setShowSortMenu(false);
                      }}
                      style={{
                        borderRadius: 0,
                        background: sortField === "year" ? "rgba(59, 130, 246, 0.08)" : "transparent",
                        color: sortField === "year" ? "#2563eb" : "#374151",
                        fontWeight: sortField === "year" ? 600 : 400,
                      }}
                    >
                      Year
                      {sortField === "year" && (
                        sortDirection === "asc" ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                      )}
                    </button>
                  )}

                  {/* Date Added - always shown */}
                  <button
                    className="btn btn-link text-decoration-none w-100 text-start px-3 py-2 d-flex align-items-center gap-1"
                    onClick={() => {
                      handleSort("date_added");
                      setShowSortMenu(false);
                    }}
                    style={{
                      borderRadius: 0,
                      background: sortField === "date_added" ? "rgba(59, 130, 246, 0.08)" : "transparent",
                      color: sortField === "date_added" ? "#2563eb" : "#374151",
                      fontWeight: sortField === "date_added" ? 600 : 400,
                    }}
                  >
                    Date Added
                    {sortField === "date_added" && (
                      sortDirection === "asc" ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
        </div>

        <div
          style={{
            flex: 1, // Forces flex-basis: 0, preventing overflow
            overflow: "auto",
            position: "relative",
            width: "100%",
            padding: "0 16px 8px 16px", // Added bottom padding to match gap
            minHeight: 0,
          }}
        >
          {loading ? (
            <div className="w-100">
              {[...Array(8)].map((_, i) => (
                <div
                  key={i}
                  className="placeholder-glow mb-2"
                  style={{
                    height: 72,
                    background: "#f8f9fa",
                    borderRadius: 8,
                  }}
                ></div>
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="text-center py-5">
              <FileText size={48} className="text-muted mb-3 opacity-25" />
              <div className="text-muted">No documents found</div>
            </div>
          ) : (
            <div className="d-flex flex-column gap-2">
              {rows.map((r) => {
                // Folder row
                if (r.kind === "folder") {
                  return (
                    <div
                      key={`f-${r.folder.id}`}
                      className={`library-row ${
                        selectionMode
                          ? isSelected("folder", r.folder.id)
                            ? "selected"
                            : ""
                          : isRowFocused(r)
                          ? "focused"
                          : ""
                      }`}
                      onClick={(e) => handleRowClick(r, e)}
                      onContextMenu={(e) => handleContextMenu(r, e)}
                    >
                      <div className="checkbox-cell">
                        {selectionMode || selectedItems.length > 0 ? (
                          <input
                            type="checkbox"
                            checked={isSelected("folder", r.folder.id)}
                            onChange={() => toggleSelect("folder", r.folder.id)}
                            onClick={(e) => e.stopPropagation()}
                          />
                        ) : null}
                      </div>

                      {/* Title */}
                      <div className="title-cell">
                        <div className="doc-title-cell">
                          <div className="doc-icon-wrapper">
                            <FolderIcon
                              className="doc-icon"
                              size={18}
                              fill="currentColor"
                            />
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="doc-title-content">
                              <span className="doc-title-text" title={r.folder.name}>
                                {r.folder.name}
                              </span>
                              {isShared(r.folder) && (
                                <span className="shared-badge">
                                  Shared
                                </span>
                              )}
                            </div>
                            <div className="doc-metadata">
                              <span className="doc-metadata-item">
                                Folder
                              </span>
                              {r.folder.created_at && (
                                <>
                                  <span className="doc-metadata-separator">•</span>
                                  <span className="doc-metadata-item">
                                    Date Added: {formatDate(r.folder.created_at)}
                                  </span>
                                </>
                              )}
                              <span className="doc-metadata-separator">•</span>
                              <span className="doc-metadata-item">
                                {(() => {
                                  const totalItems = r.folder.documents_count + r.folder.children_count;
                                  return `${totalItems} ${totalItems === 1 ? 'item' : 'items'}`;
                                })()}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="actions-cell">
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
                      </div>
                    </div>
                  );
                }

                // Document row
                if (r.kind === "doc") {
                  return (
                    <div
                      key={`d-${r.doc.id}`}
                      className={`library-row ${
                        selectionMode
                          ? isSelected("doc", r.doc.id)
                            ? "selected"
                            : ""
                          : sel?.id === r.doc.id
                          ? "selected"
                          : isRowFocused(r)
                          ? "focused"
                          : ""
                      }`}
                      onClick={(e) => handleRowClick(r, e)}
                      onContextMenu={(e) => handleContextMenu(r, e)}
                    >
                      <div className="checkbox-cell">
                        {selectionMode || selectedItems.length > 0 ? (
                          <input
                            type="checkbox"
                            checked={isSelected("doc", r.doc.id)}
                            onChange={() => toggleSelect("doc", r.doc.id)}
                            onClick={(e) => e.stopPropagation()}
                          />
                        ) : null}
                      </div>

                      {/* Title and Metadata */}
                      <div className="title-cell">
                        <div className="doc-title-cell">
                          <div className="doc-icon-wrapper">
                            <FileText
                              className="doc-icon"
                              size={18}
                            />
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="doc-title-content">
                              <span className="doc-title-text" title={r.doc.extracted_title || r.doc.title}>
                                {r.doc.extracted_title || r.doc.title}
                              </span>
                              {isShared(r.doc) && (
                                <span className="shared-badge">
                                  Shared
                                </span>
                              )}
                            </div>
                            <div className="doc-metadata">
                              <span className="doc-metadata-item">
                                Author: {r.doc.author || "—"}
                              </span>
                              {r.doc.publication_year && (
                                <>
                                  <span className="doc-metadata-separator">•</span>
                                  <span className="doc-metadata-item">
                                    Publication Year: {r.doc.publication_year}
                                  </span>
                                </>
                              )}
                              <span className="doc-metadata-separator">•</span>
                              <span className="doc-metadata-item">
                                Date Added: {r.doc.created_at ? formatDate(r.doc.created_at) : "—"}
                              </span>
                              <span className="doc-metadata-separator">•</span>
                              <span className="doc-metadata-item">
                                Size: {formatFileSize(r.doc.size_bytes)}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="actions-cell">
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
                                      name: r.doc.extracted_title || r.doc.title,
                                    });
                                    setContextMenu(null);
                                  }
                                : undefined
                            }
                            onExport={() => handleExportClick(r.doc)}
                            isOwned={isOwner(r.doc)}
                          />
                        )}
                      </div>
                    </div>
                  );
                }

                // Webclip row
                if (r.kind === "webclip") {
                  return (
                    <div
                      key={`wc-${r.clip.id}`}
                      className={`library-row ${
                        selectionMode
                          ? isSelected("webclip", r.clip.id)
                            ? "selected"
                            : ""
                          : selWebclip?.id === r.clip.id
                          ? "selected"
                          : isRowFocused(r)
                          ? "focused"
                          : ""
                      }`}
                      onClick={(e) => handleRowClick(r, e)}
                      onContextMenu={(e) => handleContextMenu(r, e)}
                    >
                      <div className="checkbox-cell">
                        {selectionMode && (
                          <input
                            type="checkbox"
                            checked={isSelected("webclip", r.clip.id)}
                            onChange={(e) => {
                              e.stopPropagation();
                              toggleSelect("webclip", r.clip.id);
                            }}
                            onClick={(e) => e.stopPropagation()}
                          />
                        )}
                      </div>

                      {/* Title and Metadata */}
                      <div className="title-cell">
                        <div className="doc-title-cell">
                          <div className="doc-icon-wrapper webclip-icon">
                            <Globe
                              className="doc-icon"
                              size={18}
                            />
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="doc-title-content">
                              <span className="doc-title-text" title={r.clip.title || r.clip.url}>
                                {r.clip.title || r.clip.url}
                              </span>
                              {r.clip.domain && (
                                <span className="domain-badge">
                                  {r.clip.domain}
                                </span>
                              )}
                            </div>
                            <div className="doc-metadata">
                              {r.clip.author && (
                                <>
                                  <span className="doc-metadata-item">
                                    {r.clip.author}
                                  </span>
                                  <span className="doc-metadata-separator">•</span>
                                </>
                              )}
                              <span className="doc-metadata-item">
                                {r.clip.created_at ? formatDate(r.clip.created_at) : "—"}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="actions-cell">
                        {!selectionMode && selectedItems.length === 0 && (
                          <RowMenu
                            kind="webclip"
                            onOpenUrl={() => {
                              window.open(r.clip.url, "_blank", "noopener,noreferrer");
                            }}
                            onCopyUrl={() => {
                              navigator.clipboard.writeText(r.clip.url);
                            }}
                            onDelete={async () => {
                              if (confirm("Delete this web clip?")) {
                                await deleteWebClip(r.clip.id);
                                await load();
                              }
                            }}
                          />
                        )}
                      </div>
                    </div>
                  );
                }

                return null;
              })}
            </div>
          )}
        </div>
      </div>

      {/* RIGHT: details panel (desktop only) */}
      {!isMobile && (
        <div
          className="border-start d-none d-md-block"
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
                    size={18}
                    className="text-muted mt-1 flex-shrink-0"
                  />
                  <div className="flex-grow-1" style={{ minWidth: 0 }}>
                    <h6
                      className="mb-0 fw-semibold"
                      style={{
                        lineHeight: 1.4,
                        wordBreak: "break-word",
                        fontSize: "1rem",
                      }}
                    >
                      {sel.extracted_title || sel.title}
                    </h6>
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
                  <div className="text-muted ms-4" style={{ fontSize: "0.8125rem" }}>
                    Filename: {sel.title}
                  </div>
                )}

                {/* Owner Info */}
                <div
                  className="d-flex align-items-center gap-2 text-muted ms-4 mt-2"
                  style={{ fontSize: "0.8125rem" }}
                >
                  <ShareModalAvatar name={getOwnerAvatarName(sel)} size={18} />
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

              {/* Metadata Badges */}
              {(sel.author || sel.publication_year || sel.page_count) && (
                <div className="d-flex flex-wrap gap-2 mb-3" style={{ minWidth: 0 }}>
                  {sel.author && (
                    <span
                      className="badge text-dark"
                      style={{
                        fontSize: "0.8125rem",
                        fontWeight: 500,
                        padding: "0.4rem 0.75rem",
                        backgroundColor: "#f8f9fa",
                        border: "1px solid #e9ecef",
                        borderRadius: "6px",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.35rem",
                        maxWidth: "100%",
                        overflow: "hidden",
                      }}
                    >
                      <User size={13} style={{ flexShrink: 0 }} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {sel.author}
                      </span>
                    </span>
                  )}

                  {sel.publication_year && (
                    <span
                      className="badge text-dark"
                      style={{
                        fontSize: "0.8125rem",
                        fontWeight: 500,
                        padding: "0.4rem 0.75rem",
                        backgroundColor: "#f8f9fa",
                        border: "1px solid #e9ecef",
                        borderRadius: "6px",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.35rem",
                      }}
                    >
                      <Calendar size={13} style={{ flexShrink: 0 }} />
                      {sel.publication_year}
                    </span>
                  )}

                  {sel.page_count !== undefined && (
                    <span
                      className="badge text-dark"
                      style={{
                        fontSize: "0.8125rem",
                        fontWeight: 500,
                        padding: "0.4rem 0.75rem",
                        backgroundColor: "#f8f9fa",
                        border: "1px solid #e9ecef",
                        borderRadius: "6px",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.35rem",
                      }}
                    >
                      <FileText size={13} style={{ flexShrink: 0 }} />
                      {sel.page_count} pages
                    </span>
                  )}
                </div>
              )}

              {/* Summary Card */}
              {sel.summary && (
                <div className="card mb-3 border-0" style={{ backgroundColor: "#f8f9fa" }}>
                  <div className="card-body p-3">
                    <h6
                      className="fw-semibold text-muted mb-2"
                      style={{ fontSize: "0.8125rem", letterSpacing: "0.3px" }}
                    >
                      Summary
                    </h6>
                    <div style={{ position: "relative" }}>
                      <p
                        className="mb-0"
                        style={{
                          fontSize: "0.875rem",
                          lineHeight: 1.6,
                          color: "#495057",
                          whiteSpace: "pre-wrap",
                          maxHeight: summaryExpanded ? "none" : "100px",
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
                              : "linear-gradient(to bottom, transparent, #f8f9fa)",
                            position: summaryExpanded ? "relative" : "absolute",
                            bottom: summaryExpanded ? "auto" : 0,
                            left: 0,
                            right: 0,
                            paddingTop: summaryExpanded ? "8px" : "32px",
                            paddingBottom: "4px",
                          }}
                        >
                          <button
                            className="btn btn-sm btn-link text-decoration-none p-0 d-flex align-items-center gap-1"
                            onClick={() => setSummaryExpanded(!summaryExpanded)}
                            style={{ fontSize: "0.8125rem", fontWeight: 500 }}
                          >
                            {summaryExpanded ? (
                              <>
                                Show less <ChevronUp size={13} />
                              </>
                            ) : (
                              <>
                                Show more <ChevronDown size={13} />
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* File Details - Compact */}
              <div className="mb-3">
                <div
                  className="text-muted d-flex flex-wrap align-items-center gap-2"
                  style={{ fontSize: "0.8125rem", lineHeight: 1.6, fontWeight: 400 }}
                >
                  <span>📦 {humanSize(sel.size_bytes)}</span>
                  <span style={{ opacity: 0.5 }}>•</span>
                  <span>📅 {formatDateTime(sel.created_at)}</span>
                  {sel.processed_at && (
                    <>
                      <span style={{ opacity: 0.5 }}>•</span>
                      <span>✓ Processed</span>
                    </>
                  )}
                  {sel.was_ocr_processed && (
                    <>
                      <span style={{ opacity: 0.5 }}>•</span>
                      <span
                        className="badge bg-info-subtle text-info"
                        style={{
                          fontSize: "0.75rem",
                          fontWeight: 500,
                          padding: "0.25rem 0.5rem",
                          borderRadius: "4px",
                        }}
                      >
                        <FileCheck size={11} className="me-1" />
                        OCR
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Action Buttons - Horizontal Layout */}
              <div className="d-flex gap-2">
                <Link
                  className="btn btn-primary flex-fill d-flex flex-column align-items-center justify-content-center gap-1"
                  to={`/doc/${sel.id}`}
                  state={{ folderId: currentFolderId ?? null, viewMode }}
                  style={{
                    fontSize: "0.8125rem",
                    fontWeight: 500,
                    padding: "0.65rem 0.5rem",
                    borderRadius: "6px",
                  }}
                >
                  <FileText size={20} strokeWidth={2} />
                  <span>Open file</span>
                </Link>

                <button
                  className="btn btn-outline-primary flex-fill d-flex flex-column align-items-center justify-content-center gap-1"
                  onClick={() => handleExportClick(sel)}
                  style={{
                    fontSize: "0.8125rem",
                    fontWeight: 500,
                    padding: "0.65rem 0.5rem",
                    borderRadius: "6px",
                  }}
                >
                  <FileDown size={20} strokeWidth={2} />
                  <span>Download file</span>
                </button>

                <button
                  className="btn btn-outline-danger flex-fill d-flex flex-column align-items-center justify-content-center gap-1"
                  onClick={() => {
                    if (isOwner(sel)) {
                      removeDoc(sel.id);
                    } else {
                      removeFromShared("document", sel.id);
                    }
                  }}
                  style={{
                    fontSize: "0.8125rem",
                    fontWeight: 500,
                    padding: "0.65rem 0.5rem",
                    borderRadius: "6px",
                  }}
                >
                  <Trash2 size={20} strokeWidth={2} />
                  <span>Delete file</span>
                </button>
              </div>
            </>
          ) : (
            <div className="text-body-secondary text-center mt-5">
              <FileText size={48} className="text-muted mb-3 opacity-25" />
              <div>Select a document to see details</div>
            </div>
          )}
        </div>
      </div>
      )}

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
            } else if (contextMenu.row.kind === "doc") {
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
            } else if (row.kind === "doc") {
              return isOwner(row.doc)
                ? () => {
                    onRenameDoc(row.doc);
                    setContextMenu(null);
                  }
                : undefined;
            }
            return undefined;
          })()}
          onDelete={() => {
            if (contextMenu.row.kind === "folder") {
              if (isOwner(contextMenu.row.folder))
                onDeleteFolder(contextMenu.row.folder);
              else removeFromShared("folder", contextMenu.row.folder.id);
            } else if (contextMenu.row.kind === "doc") {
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
            } else if (row.kind === "doc") {
              return isOwner(row.doc)
                ? () => {
                    setMoveDoc(row.doc);
                    setContextMenu(null);
                  }
                : undefined;
            }
            return undefined;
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
            } else if (row.kind === "doc") {
              return isOwner(row.doc)
                ? () => {
                    setShareTarget({
                      kind: "document",
                      id: row.doc.id,
                      name: row.doc.extracted_title || row.doc.title,
                    });
                    setContextMenu(null);
                  }
                : undefined;
            }
            return undefined;
          })()}
          isOwned={(() => {
            const row = contextMenu.row;
            if (row.kind === "folder") return isOwner(row.folder);
            if (row.kind === "doc") return isOwner(row.doc);
            return false;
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
          onExport={(() => {
            const row = contextMenu.row;
            if (row.kind === "doc") {
              return () => {
                handleExportClick(row.doc);
                setContextMenu(null);
              };
            }
            return undefined;
          })()}
          onOpenUrl={(() => {
            const row = contextMenu.row;
            if (row.kind === "webclip") {
              return () => {
                window.open(row.clip.url, "_blank", "noopener,noreferrer");
                setContextMenu(null);
              };
            }
            return undefined;
          })()}
          onCopyUrl={(() => {
            const row = contextMenu.row;
            if (row.kind === "webclip") {
              return () => {
                navigator.clipboard.writeText(row.clip.url);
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
          } catch (err: unknown) {
            // Check if this requires unshare confirmation
            const error = err as {
              response?: {
                status?: number;
                data?: {
                  requires_confirmation?: boolean;
                  share_count?: number;
                  shared_users?: Array<{ username: string }>;
                }
              }
            };
            if (
              error.response?.status === 403 &&
              error.response?.data?.requires_confirmation
            ) {
              const data = error.response.data;
              const userList = data.shared_users
                ?.map((u) => u.username)
                .join(", ") || "";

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
              console.error("Failed to move document:", error);
              const message = (error as { response?: { data?: { message?: string } }; message?: string }).response?.data?.message
                || (error as { message?: string }).message
                || "Unknown error";
              alert("Failed to move document: " + message);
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
          try {
            await moveFolder(moveFolderTarget.id, destId ?? null);
          } catch (err: unknown) {
            const error = err as {
              response?: {
                status?: number;
                data?: { requires_confirmation?: boolean; share_count?: number; shared_users?: Array<{ username: string }> };
              };
            };
            const data = error.response?.data;
            if (error.response?.status !== 403 || !data?.requires_confirmation) {
              alert("Failed to move folder.");
              return;
            }
            const userList = data.shared_users?.map((u) => u.username).join(", ") || "";
            const confirmed = confirm(
              `⚠️ This folder or something in it is shared with ${data.share_count} ${
                data.share_count === 1 ? "person" : "people"
              }:\n\n${userList}\n\n` +
                `Moving it here will unshare the folder and everything in it. Do you want to continue?`
            );
            if (!confirmed) return;
            await moveFolder(moveFolderTarget.id, destId ?? null, { confirm_unshare: true });
          }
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

          // Items that would lose their shares need confirmation: ask once for the whole selection
          let confirmed = true;
          let askedUnshare = false;
          const approveUnshare = () => {
            if (!askedUnshare) {
              askedUnshare = true;
              confirmed = confirm(
                `⚠️ Some items in your selection are shared, or contain shared items.\n\n` +
                  `Moving them will unshare them. Do you want to continue?`
              );
            }
            return confirmed;
          };

          for (const id of selectedDocIds) {
            try {
              await moveDocument(id, destId ?? null);
            } catch (err: unknown) {
              const error = err as { response?: { status?: number; data?: { requires_confirmation?: boolean } } };
              if (
                error.response?.status === 403 &&
                error.response?.data?.requires_confirmation
              ) {
                if (approveUnshare()) {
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
            // Move folders, with the same one-time unshare confirmation as documents
            for (const id of selectedFolderIds) {
              try {
                await moveFolder(id, destId ?? null);
              } catch (err: unknown) {
                const error = err as { response?: { status?: number; data?: { requires_confirmation?: boolean } } };
                if (error.response?.status !== 403 || !error.response?.data?.requires_confirmation) {
                  throw err;
                }
                if (!approveUnshare()) break;
                await moveFolder(id, destId ?? null, { confirm_unshare: true });
              }
            }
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

      {showExportModal && exportingDocument && (
        <ExportOptionsModal
          documentTitle={exportingDocument.extracted_title || exportingDocument.title}
          annotationCount={0}
          onClose={() => {
            setShowExportModal(false);
            setExportingDocument(null);
          }}
          onExport={handleExport}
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
          className="position-fixed bg-white border shadow-lg d-flex align-items-center gap-3"
          style={{
            // Desktop: centered bottom floating bar
            ...(!isMobile ? {
              bottom: 24,
              left: "50%",
              transform: "translateX(-50%)",
              borderRadius: 16,
              padding: "12px 16px",
              minWidth: selectionMode
                ? canBulkMoveOrShare
                  ? 400
                  : 260
                : undefined,
            } : {
              // Mobile: fixed bottom bar with safe area
              bottom: 0,
              left: 0,
              right: 0,
              borderRadius: 0,
              borderTop: "1px solid #dee2e6",
              borderLeft: "none",
              borderRight: "none",
              borderBottom: "none",
              padding: "12px 16px",
              paddingBottom: "calc(12px + env(safe-area-inset-bottom))",
              boxShadow: "0 -4px 12px rgba(0,0,0,0.1)",
            }),
            zIndex: 1040,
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
                    className="btn btn-sm btn-primary d-flex align-items-center gap-2"
                    onClick={() => setMoveBulk(true)}
                    title="Move selected items"
                    disabled={deleting || deleteComplete}
                    style={{ minHeight: isMobile ? 44 : 'auto' }}
                  >
                    <FolderInput size={18} />
                    <span>Move</span>
                  </button>

                  <button
                    className="btn btn-sm btn-outline-danger d-flex align-items-center gap-2"
                    onClick={bulkDelete}
                    title="Delete selected items"
                    disabled={deleting || deleteComplete}
                    style={{ minHeight: isMobile ? 44 : 'auto' }}
                  >
                    <Trash2 size={18} />
                    <span>Delete</span>
                  </button>
                </div>
              ) : (
                <div className="d-flex align-items-center gap-2">
                  <button
                    className="btn btn-sm btn-outline-danger d-flex align-items-center gap-2"
                    onClick={bulkDelete}
                    title="Remove selected items"
                    disabled={deleting || deleteComplete}
                    style={{ minHeight: isMobile ? 44 : 'auto' }}
                  >
                    <Trash2 size={18} />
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
                style={{
                  minWidth: isMobile ? 44 : 'auto',
                  minHeight: isMobile ? 44 : 'auto',
                }}
              >
                <X size={20} />
              </button>
            </>
          )}
        </div>
      )}

      {/* Mobile Detail Sheet */}
      {isMobile && sel && 'extracted_title' in sel && (
        <MobileDetailSheet
          isOpen={detailsPanelOpen}
          onClose={() => setDetailsPanelOpen(false)}
          document={sel}
        />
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

      {/* Export Progress Panel */}
      {showExportPanel && exports.length > 0 && (
        <ExportProgressPanel
          exports={exports}
          onRemove={handleRemoveExport}
          onCancel={handleCancelExport}
          onDownload={downloadExport}
          onClose={() => setShowExportPanel(false)}
          anchorRef={exportButtonRef}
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
