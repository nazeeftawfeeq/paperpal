import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { useUploadQueue } from "../../contexts/useUploadQueue";
import { useUsage } from "../../contexts/UsageContext";
import { useUser } from "../../contexts/useUser";
import { usePageTitle } from "../../hooks/usePageTitle";
import { useMediaQuery, useViewport, type ViewportTier } from "../../hooks/useViewport";
import {
  getDocument,
  type Document,
  type DocumentMetadataPatch,
  type IndexDocument,
  type IndexFolder,
  type IndexWebClip,
} from "../../lib/api";
import { formatAllArticleCitations } from "../article/articleCitations";
import { useExports, type ExportOptions } from "../export/useExports";
import { emitGuideEvent, registerGuideActions, useOptionalGuide } from "../guide/GuideContext";
import { SettingsModal, type SettingsTab } from "../settings/SettingsModal";
import { DocumentList } from "./DocumentList";
import {
  DocumentInspector,
  EmptyInspector,
  FolderInspector,
  InspectorPanel,
  MultiSelectInspector,
  WebClipInspector,
  type SelectionBreakdown,
} from "./InspectorPanel";
import { readLibraryScroll, saveLibraryScroll } from "./libraryCache";
import { dragPayloadForRow, type DragPayload } from "./libraryDnd";
import { LibraryCommandPalette } from "./LibraryCommandPalette";
import { LibraryDialogs, useLibraryDialogState } from "./LibraryDialogs";
import {
  buildFolderTrees,
  clipDisplayTitle,
  displayTitle,
  folderAncestors,
  folderPathLabel,
  isClipNeedsAttention,
  isNeedsAttention,
  libraryRouteLabel,
  parseLibraryRoute,
  parseLibrarySort,
  searchIndex,
  selectContinueReading,
  selectViewItems,
  sortContentRows,
  sortRows,
  type HighlightRange,
  type LibrarySort,
  type LibraryTypeFilter,
} from "./libraryIndex";
import {
  readLibraryDensity,
  readLibrarySort,
  writeLibraryDensity,
  writeLibrarySort,
} from "./libraryPrefs";
import { LibrarySidebar } from "./LibrarySidebar";
import { LibraryTopBar } from "./LibraryTopBar";
import { indexDocToDocumentStub, rowKey } from "./libraryUtils";
import { SearchBar, SemanticSearchResults } from "./SearchBar";
import type { LibraryDensity, LibraryRow } from "./types";
import { placeholderItemsForView } from "./uploads/queue";
import { UploadTray } from "./uploads/UploadTray";
import { useDocumentDetail, useFolderShares, useWebClipDetail } from "./useDocumentDetail";
import { useLibraryActions } from "./useLibraryActions";
import { useLibraryIndex } from "./useLibraryIndex";
import { LibraryDndContext, useLibraryDndController } from "./useLibraryDnd";
import { useLibrarySelection } from "./useLibrarySelection";
import { useLibraryShortcuts } from "./useLibraryShortcuts";
import { useSemanticSearch } from "./useSemanticSearch";

let viewerChunkPrefetched = false;

export default function LibraryPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { folderId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();

  const viewport = useViewport();
  const { currentUser, isDemo } = useUser();
  const finePointer = useMediaQuery("(pointer: fine)");
  const { usage } = useUsage();
  const uploadQueue = useUploadQueue();

  const libraryIndex = useLibraryIndex();
  const semantic = useSemanticSearch();
  const dialogs = useLibraryDialogState();
  const exportsState = useExports();
  const guide = useOptionalGuide();

  const route = useMemo(
    () => parseLibraryRoute(location.pathname, folderId),
    [location.pathname, folderId],
  );
  const currentFolderId = route.kind === "folder" ? route.folderId : null;
  const fromPath = `${location.pathname}${location.search}`;

  // Layout chrome state
  const [sidebarOpen, setSidebarOpen] = useState(() => !viewport.isOverlay);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [exportsOpen, setExportsOpen] = useState(false);
  const [paletteOpen, setPaletteOpenState] = useState(false);
  const [settingsOpen, setSettingsOpenState] = useState(false);
  const setPaletteOpen = useCallback((open: boolean) => {
    setPaletteOpenState(open);
    if (open) emitGuideEvent("offscript-action", { source: "palette" });
  }, []);
  const setSettingsOpen = useCallback((open: boolean) => {
    setSettingsOpenState(open);
    if (open) emitGuideEvent("offscript-action", { source: "settings" });
  }, []);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("profile");
  const [density, setDensity] = useState<LibraryDensity>(() => readLibraryDensity());
  const [searchActiveIndex, setSearchActiveIndex] = useState(-1);
  const [typeFilter, setTypeFilter] = useState<LibraryTypeFilter>("all");

  const openSettings = useCallback((tab: SettingsTab = "profile") => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, [setSettingsOpen]);

  // The Chrome extension: its popover hangs off the top bar's puzzle button, which phones don't
  // show, so there it opens Settings → Extension instead.
  const [extensionOpen, setExtensionOpen] = useState(false);
  const isPhoneViewport = viewport.isPhone;
  const openExtension = useCallback(() => {
    if (isPhoneViewport) openSettings("extension");
    else setExtensionOpen(true);
  }, [isPhoneViewport, openSettings]);

  // `/connect-extension` (the extension's own link, and where sign-in returns to) redirects here
  // with `?extension=connect`: open the extension UI once and drop the parameter.
  const extensionRequested = searchParams.get("extension") === "connect";
  useEffect(() => {
    if (!extensionRequested) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("extension");
        return next;
      },
      { replace: true },
    );
    openExtension();
  }, [extensionRequested, openExtension, setSearchParams]);

  const handleDensityChange = useCallback((next: LibraryDensity) => {
    setDensity(next);
    writeLibraryDensity(next);
  }, []);

  const prevTierRef = useRef<ViewportTier>(viewport.tier);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const citeRequestSeqRef = useRef(0);

  // URL-backed query parameters. The search box shows `queryDraft` (what was just typed) until
  // the URL catches up: `?q=` changes through an async navigation, and a controlled input bound
  // straight to it drops keystrokes typed before that navigation lands and moves the caret.
  const urlQuery = searchParams.get("q") ?? "";
  const [queryDraft, setQueryDraft] = useState<string | null>(null);
  if (queryDraft !== null && queryDraft === urlQuery) setQueryDraft(null);
  const rawQuery = queryDraft ?? urlQuery;
  const deferredQuery = useDeferredValue(rawQuery);
  const inFolderScope = route.kind === "folder" && searchParams.get("in") === "folder";
  const includeSubfolders =
    (route.kind === "library" || route.kind === "folder") &&
    searchParams.get("subfolders") === "1";

  const savedSort = useMemo(
    () => readLibrarySort(currentUser?.id),
    [currentUser?.id],
  );
  const defaultSort: LibrarySort =
    route.kind === "reading" ? "-read" : (savedSort ?? "-added");
  const effectiveSort = parseLibrarySort(searchParams.get("sort"), defaultSort);

  const aiPaused = Boolean(usage && !usage.ai.enabled);
  const isTextSearching = deferredQuery.trim().length > 0 && !semantic.showing;
  const isSearching = rawQuery.trim().length > 0 || semantic.showing;

  // Derived folder trees, breadcrumbs & counts from the single library index
  const trees = useMemo(
    () =>
      buildFolderTrees(
        libraryIndex.index?.folders ?? [],
        libraryIndex.index?.documents ?? [],
        libraryIndex.index?.web_clips ?? [],
      ),
    [libraryIndex.index],
  );

  const crumbs = useMemo(
    () =>
      route.kind === "folder" ? folderAncestors(route.folderId, trees.byId) : [],
    [route, trees.byId],
  );

  const currentFolder =
    route.kind === "folder" ? (trees.byId.get(route.folderId) ?? null) : null;

  const attentionCount = useMemo(
    () =>
      (libraryIndex.index?.documents ?? []).filter((d) => isNeedsAttention(d)).length +
      (libraryIndex.index?.web_clips ?? []).filter((c) => isClipNeedsAttention(c)).length,
    [libraryIndex.index],
  );

  const continueReading = useMemo(() => {
    if (route.kind !== "library" || !libraryIndex.index || isSearching) return null;
    const result = selectContinueReading(libraryIndex.index, 3);
    return result.items.length > 0 ? result : null;
  }, [isSearching, libraryIndex.index, route.kind]);

  const hasSubfolders = useMemo(() => {
    if (route.kind === "library") return trees.ownedRoots.length > 0;
    if (route.kind === "folder") {
      return (trees.nodeById.get(route.folderId)?.children.length ?? 0) > 0;
    }
    return false;
  }, [route, trees]);

  // Compute rows (global search vs route view) + type filter + placeholder deduplication
  const {
    visibleRows,
    placeholders,
    hasArticles,
    searchFolderRanges,
    searchDocRanges,
    searchClipRanges,
  } = useMemo(() => {
    const idx = libraryIndex.index;
    const scopeFolderIds =
      inFolderScope && route.kind === "folder"
        ? trees.descendantFolderIds(route.folderId)
        : null;

    let rawRows: LibraryRow[] = [];
    let articlesInView = 0;
    let folderRanges: Map<number, readonly HighlightRange[]> | undefined;
    let docRanges:
      | Map<number, { title: readonly HighlightRange[]; author: readonly HighlightRange[] }>
      | undefined;
    let clipRanges:
      | Map<number, { title: readonly HighlightRange[]; author: readonly HighlightRange[] }>
      | undefined;

    if (isTextSearching && idx) {
      const result = searchIndex(idx, deferredQuery, scopeFolderIds);
      folderRanges = new Map();
      docRanges = new Map();
      clipRanges = new Map();
      articlesInView = result.webClips.length;

      const folderRows = result.folders.map((m): LibraryRow => {
        folderRanges!.set(m.folder.id, m.nameRanges);
        return { kind: "folder", folder: m.folder };
      });
      const contentMatches: Array<{ rank: number; createdAt: number; row: LibraryRow }> = [
        ...result.documents.map((m) => {
          docRanges!.set(m.doc.id, { title: m.titleRanges, author: m.authorRanges });
          return {
            rank: m.rank,
            createdAt: Date.parse(m.doc.created_at) || 0,
            row: { kind: "doc" as const, doc: m.doc },
          };
        }),
        ...result.webClips.map((m) => {
          clipRanges!.set(m.clip.id, { title: m.titleRanges, author: m.authorRanges });
          return {
            rank: m.rank,
            createdAt: Date.parse(m.clip.created_at) || 0,
            row: { kind: "webclip" as const, clip: m.clip },
          };
        }),
      ].sort((a, b) => a.rank - b.rank || b.createdAt - a.createdAt);

      rawRows = [...folderRows, ...contentMatches.map((m) => m.row)];
    } else if (idx) {
      const items = selectViewItems(idx, route, { includeSubfolders, trees });
      articlesInView = items.webClips.length;
      const sortedFolders = sortRows(items.folders, [], effectiveSort).folders;
      const sortedContent = sortContentRows(items.documents, items.webClips, effectiveSort);
      rawRows = [
        ...sortedFolders.map((folder): LibraryRow => ({ kind: "folder", folder })),
        ...sortedContent,
      ];
    }

    const effectiveTypeFilter: LibraryTypeFilter = articlesInView > 0 ? typeFilter : "all";
    const filteredRows =
      effectiveTypeFilter === "all"
        ? rawRows
        : effectiveTypeFilter === "papers"
          ? rawRows.filter((r) => r.kind === "doc")
          : rawRows.filter((r) => r.kind === "webclip");

    // Active upload placeholders disappear once the real document reaches a terminal state
    // (`completed` or `failed`) in the index; while still non-terminal, suppress the duplicate
    // DocumentRow so the live 4-step StepBar renders once.
    const terminalDocIds = new Set<number>();
    if (idx) {
      for (const d of idx.documents) {
        if (d.processing_status === "completed" || d.processing_status === "failed") {
          terminalDocIds.add(d.id);
        }
      }
    }

    const activePlaceholders =
      effectiveTypeFilter === "articles"
        ? []
        : placeholderItemsForView(uploadQueue.items, {
            route,
            existingDocIds: terminalDocIds,
            query: isTextSearching ? deferredQuery : "",
            includeSubfolders,
            descendantFolderIds:
              route.kind === "folder" ? trees.descendantFolderIds(route.folderId) : null,
            inFolderScope,
          });

    const activePlaceholderDocIds = new Set<number>();
    for (const p of activePlaceholders) {
      if (p.docId !== null) activePlaceholderDocIds.add(p.docId);
    }

    const dedupedRows =
      activePlaceholderDocIds.size === 0
        ? filteredRows
        : filteredRows.filter(
            (r) =>
              !(
                r.kind === "doc" &&
                activePlaceholderDocIds.has(r.doc.id) &&
                r.doc.processing_status !== "completed" &&
                r.doc.processing_status !== "failed"
              ),
          );

    return {
      visibleRows: dedupedRows,
      placeholders: activePlaceholders,
      hasArticles: articlesInView > 0,
      searchFolderRanges: folderRanges,
      searchDocRanges: docRanges,
      searchClipRanges: clipRanges,
    };
  }, [
    deferredQuery,
    effectiveSort,
    inFolderScope,
    includeSubfolders,
    isTextSearching,
    libraryIndex.index,
    route,
    trees,
    typeFilter,
    uploadQueue.items,
  ]);

  const orderedKeys = useMemo(() => visibleRows.map(rowKey), [visibleRows]);
  const selection = useLibrarySelection(orderedKeys);

  const rowByKey = useMemo(() => {
    const map = new Map<string, LibraryRow>();
    for (const r of visibleRows) map.set(rowKey(r), r);
    return map;
  }, [visibleRows]);

  const focusedRow = selection.focusedKey ? (rowByKey.get(selection.focusedKey) ?? null) : null;
  const focusedIndexDoc = focusedRow?.kind === "doc" ? focusedRow.doc : null;
  const focusedFolder = focusedRow?.kind === "folder" ? focusedRow.folder : null;
  const focusedWebClip = focusedRow?.kind === "webclip" ? focusedRow.clip : null;
  const showMultiInspector = selection.selectedKeys.size >= 2;

  // Lazy detail cache for InspectorPanel
  const docDetail = useDocumentDetail(focusedIndexDoc, {
    enabled: inspectorOpen && !showMultiInspector && Boolean(focusedIndexDoc),
    generatedAt: libraryIndex.index?.generated_at ?? "",
    sharesVersion: dialogs.sharesVersion,
  });
  const folderShares = useFolderShares(focusedFolder, {
    enabled: inspectorOpen && !showMultiInspector && Boolean(focusedFolder),
    generatedAt: libraryIndex.index?.generated_at ?? "",
    sharesVersion: dialogs.sharesVersion,
  });
  const clipDetail = useWebClipDetail(focusedWebClip, {
    enabled: inspectorOpen && !showMultiInspector && Boolean(focusedWebClip),
    generatedAt: libraryIndex.index?.generated_at ?? "",
  });

  // Actions hook
  const actions = useLibraryActions({
    index: libraryIndex.index,
    refresh: libraryIndex.refresh,
    patchDocument: libraryIndex.patchDocument,
    patchFolder: libraryIndex.patchFolder,
    patchClip: libraryIndex.patchClip,
    removeItemsLocally: libraryIndex.removeItemsLocally,
    onClearSelection: selection.clearSelection,
  });

  // Bulk selection breakdown
  const selectionSummary = useMemo(() => {
    const docIds: number[] = [];
    const folderIds: number[] = [];
    const ownedDocIds: number[] = [];
    const ownedFolderIds: number[] = [];
    const clipIds: number[] = [];
    const ownedClipIds: number[] = [];
    const sampleNames: string[] = [];
    const locations = new Set<number | null>();
    let ownedCount = 0;
    let sharedCount = 0;
    let totalBytes = 0;

    for (const key of selection.selectedKeys) {
      const row = rowByKey.get(key);
      if (!row) continue;
      if (sampleNames.length < 5) {
        sampleNames.push(
          row.kind === "doc"
            ? displayTitle(row.doc)
            : row.kind === "folder"
              ? row.folder.name
              : clipDisplayTitle(row.clip),
        );
      }
      if (row.kind === "doc") {
        docIds.push(row.doc.id);
        totalBytes += row.doc.size_bytes || 0;
        if (row.doc.my_role === "owner") {
          ownedDocIds.push(row.doc.id);
          locations.add(row.doc.folder);
          ownedCount += 1;
        } else {
          sharedCount += 1;
        }
      } else if (row.kind === "folder") {
        folderIds.push(row.folder.id);
        if (row.folder.my_role === "owner") {
          ownedFolderIds.push(row.folder.id);
          locations.add(row.folder.parent);
          ownedCount += 1;
        } else {
          sharedCount += 1;
        }
      } else {
        clipIds.push(row.clip.id);
        if (row.clip.my_role === "owner") {
          ownedClipIds.push(row.clip.id);
          locations.add(row.clip.folder);
          ownedCount += 1;
        } else {
          sharedCount += 1;
        }
      }
    }

    const breakdown: SelectionBreakdown = {
      total: docIds.length + folderIds.length + clipIds.length,
      folders: folderIds.length,
      papers: docIds.length,
      clips: clipIds.length,
      ownedCount,
      sharedCount,
      totalBytes,
      sampleNames,
    };

    return {
      docIds,
      folderIds,
      ownedDocIds,
      ownedFolderIds,
      clipIds,
      ownedClipIds,
      ownedCount,
      sharedCount,
      breakdown,
      /** The one folder every selected owned item is in, or undefined when they differ. */
      sourceFolderId: locations.size === 1 ? [...locations][0] : undefined,
    };
  }, [rowByKey, selection.selectedKeys]);

  // Attention retryable docs
  const retryableAttentionDocIds = useMemo(() => {
    if (route.kind !== "attention") return [];
    const ids: number[] = [];
    for (const row of visibleRows) {
      if (
        row.kind === "doc" &&
        row.doc.my_role === "owner" &&
        (row.doc.processing_status === "failed" ||
          (row.doc.processing_status === "completed" && row.doc.ai_skipped))
      ) {
        ids.push(row.doc.id);
      }
    }
    return ids;
  }, [route.kind, visibleRows]);

  const {
    focusedKey,
    selectedKeys,
    focusKey,
    toggleSelect,
    selectRange,
    selectAll,
    toggleSelectAll,
    clearSelection,
    moveFocus,
  } = selection;
  const { clear: clearSemantic, run: runSemantic } = semantic;
  const {
    setCreateFolderTarget,
    setRenameFolderTarget,
    setRenameDocTarget,
    setRenameClipTarget,
    setMoveFolderTarget,
    setMoveDocTarget,
    setMoveClipTarget,
    setMoveBulkOpen,
    setShareTarget,
    setCiteDoc,
    setExportDoc,
  } = dialogs;
  const { setCachedDoc } = docDetail;
  const { patchDocument, refresh: refreshIndex } = libraryIndex;
  const {
    uploadFiles,
    uploadFolderFiles,
    deleteItems,
    removeShared,
    retryProcessing,
    retryAllAttention,
    cancelProcessing,
    trackRetriedDocument,
    updateMetadata,
    moveItems,
    dismissConfirm: dismissActionConfirm,
  } = actions;

  const docDetailDocRef = useRef<Document | null>(docDetail.doc);
  docDetailDocRef.current = docDetail.doc;

  // Keep scroll-restore metadata in a ref so the layout effects save the latest route's
  // scrollTop right before unmount (leaving in-library folder switches untouched).
  const scrollMetaRef = useRef({
    userId: currentUser?.id ?? null,
    pathKey: fromPath,
    hadWarmCache: !libraryIndex.loading && libraryIndex.index !== null,
    semanticShowing: semantic.showing,
  });
  scrollMetaRef.current = {
    userId: currentUser?.id ?? null,
    pathKey: fromPath,
    hadWarmCache: !libraryIndex.loading && libraryIndex.index !== null,
    semanticShowing: semantic.showing,
  };

  useLayoutEffect(() => {
    const { userId, pathKey, hadWarmCache } = scrollMetaRef.current;
    const el = listContainerRef.current;
    if (hadWarmCache && userId !== null && el) {
      const saved = readLibraryScroll(userId, pathKey);
      if (saved !== null) el.scrollTop = saved;
    }
  }, []);

  useLayoutEffect(() => {
    if (semantic.showing) return;
    const el = listContainerRef.current;
    if (!el) return;
    return () => {
      const latest = scrollMetaRef.current;
      if (latest.userId !== null && !latest.semanticShowing) {
        saveLibraryScroll(latest.userId, latest.pathKey, el.scrollTop);
      }
    };
  }, [semantic.showing]);

  // Warm up the lazy ViewerPage JS chunk once the library has loaded and the browser is idle.
  // Does not start PDFium WASM or allocate engine memory (engine.ts allocates on first open).
  const hasLibraryIndex = libraryIndex.index !== null;
  useEffect(() => {
    if (!hasLibraryIndex || viewerChunkPrefetched) return;
    const prefetch = () => {
      viewerChunkPrefetched = true;
      void import("../viewer/ViewerPage").catch(() => {
        viewerChunkPrefetched = false;
      });
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === "function") {
      const id = w.requestIdleCallback(prefetch, { timeout: 1500 });
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(prefetch, 400);
    return () => window.clearTimeout(timer);
  }, [hasLibraryIndex]);

  // Reset transient view state when navigating between routes
  const prevPathRef = useRef(location.pathname);
  useEffect(() => {
    if (prevPathRef.current === location.pathname) return;
    prevPathRef.current = location.pathname;
    clearSelection();
    focusKey(null);
    clearSemantic();
    setSearchActiveIndex(-1);
    setTypeFilter("all");
  }, [clearSelection, clearSemantic, focusKey, location.pathname]);

  // Reset search active highlight whenever the query text or folder scope changes
  useEffect(() => {
    setSearchActiveIndex(-1);
  }, [inFolderScope, rawQuery]);

  // Responsive tier transitions: on 900–1199px Inspector is a right overlay Sheet so it NEVER slams Sidebar shut
  useEffect(() => {
    const prev = prevTierRef.current;
    if (prev === viewport.tier) return;
    prevTierRef.current = viewport.tier;
    if (viewport.isOverlay) {
      setSidebarOpen(false);
      setInspectorOpen(false);
    } else if (prev === "desktop") {
      // The docked inspector would reappear as a modal sheet on 900–1199 px; close it instead.
      setInspectorOpen(false);
    } else if (prev === "phone" || prev === "tablet-narrow") {
      setSidebarOpen(true);
      setInspectorOpen(false);
    }
  }, [viewport.tier, viewport.isOverlay]);

  const setSidebar = useCallback(
    (next: boolean) => {
      setSidebarOpen(next);
      if (next && viewport.isOverlay) setInspectorOpen(false);
    },
    [viewport.isOverlay],
  );

  const setInspector = useCallback(
    (next: boolean) => {
      setInspectorOpen(next);
      if (next && viewport.isOverlay) setSidebarOpen(false);
    },
    [viewport.isOverlay],
  );

  // URL param mutators (replace history so typing/toggling never pollutes back stack)
  const handleQueryChange = useCallback(
    (next: string) => {
      if (semantic.showing) semantic.clear();
      setQueryDraft(next);
      setSearchParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          if (next.length > 0) {
            p.set("q", next);
          } else {
            p.delete("q");
            p.delete("in");
          }
          return p;
        },
        { replace: true },
      );
    },
    [semantic, setSearchParams],
  );

  const handleClearSearch = useCallback(() => {
    if (semantic.showing) semantic.clear();
    setSearchActiveIndex(-1);
    setQueryDraft(null);
    setSearchParams(
      (prev) => {
        if (!prev.has("q") && !prev.has("in")) return prev;
        const p = new URLSearchParams(prev);
        p.delete("q");
        p.delete("in");
        return p;
      },
      { replace: true },
    );
  }, [semantic, setSearchParams]);

  const handleToggleFolderScope = useCallback(() => {
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (p.get("in") === "folder") p.delete("in");
        else p.set("in", "folder");
        return p;
      },
      { replace: true },
    );
  }, [setSearchParams]);

  const handleToggleSubfolders = useCallback(() => {
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (p.get("subfolders") === "1") p.delete("subfolders");
        else p.set("subfolders", "1");
        return p;
      },
      { replace: true },
    );
  }, [setSearchParams]);

  const handleSortChange = useCallback(
    (next: LibrarySort) => {
      if (next !== "-read") {
        writeLibrarySort(currentUser?.id, next);
      }
      setSearchParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          p.set("sort", next);
          return p;
        },
        { replace: true },
      );
    },
    [currentUser?.id, setSearchParams],
  );

  // Navigation helpers
  const openFolder = useCallback(
    (targetFolderId: number) => {
      navigate(`/library/f/${targetFolderId}`);
    },
    [navigate],
  );

  const openDocument = useCallback(
    (docId: number) => {
      emitGuideEvent("document-opened", { docId });
      navigate(`/doc/${docId}`, { state: { from: fromPath } });
    },
    [fromPath, navigate],
  );

  const openArticle = useCallback(
    (clipId: number) => {
      navigate(`/article/${clipId}`, { state: { from: fromPath } });
    },
    [fromPath, navigate],
  );

  const openRow = useCallback(
    (row: LibraryRow) => {
      if (row.kind === "folder") openFolder(row.folder.id);
      else if (row.kind === "doc") openDocument(row.doc.id);
      else openArticle(row.clip.id);
    },
    [openArticle, openDocument, openFolder],
  );

  // Hybrid click preview: auto-opens docked Inspector on desktop (>= 1200px), updates live if already open
  const handlePreviewRow = useCallback(
    (key: string) => {
      focusKey(key);
      if (viewport.canDockBoth) {
        setInspectorOpen(true);
      }
      emitGuideEvent("inspector-opened");
    },
    [focusKey, viewport.canDockBoth],
  );

  const handleInspectFolder = useCallback(
    (folder: IndexFolder) => {
      focusKey(`folder:${folder.id}`);
      setInspector(true);
      emitGuideEvent("inspector-opened");
    },
    [focusKey, setInspector],
  );

  const handleInspectDoc = useCallback(
    (doc: IndexDocument) => {
      focusKey(`doc:${doc.id}`);
      setInspector(true);
      emitGuideEvent("inspector-opened");
    },
    [focusKey, setInspector],
  );

  const handleInspectWebClip = useCallback(
    (clip: IndexWebClip) => {
      focusKey(`webclip:${clip.id}`);
      setInspector(true);
      emitGuideEvent("inspector-opened");
    },
    [focusKey, setInspector],
  );

  const handleCiteWebClip = useCallback((clip: IndexWebClip) => {
    const apa = formatAllArticleCitations({
      url: clip.url,
      title: clip.title,
      author: clip.author,
      site_name: clip.site_name,
      domain: clip.domain,
      published_date: clip.published_date,
    }).apa;
    void navigator.clipboard
      ?.writeText(apa)
      .then(() => toast.success("APA citation copied"))
      .catch(() => toast.error("Couldn't copy citation to clipboard."));
  }, []);

  // Cite dialog: open immediately with stub/cached doc and hydrate full metadata in background
  const handleOpenCite = useCallback(
    (doc: IndexDocument) => {
      const seq = ++citeRequestSeqRef.current;
      const cached = docDetailDocRef.current;
      const initial =
        cached && cached.id === doc.id
          ? cached
          : indexDocToDocumentStub(doc, folderPathLabel(doc.folder, trees.byId));
      setCiteDoc(initial);

      if (!cached || cached.id !== doc.id) {
        void getDocument(doc.id)
          .then((full) => {
            if (seq !== citeRequestSeqRef.current) return;
            setCachedDoc(full);
            setCiteDoc((cur) => (cur && cur.id === full.id ? full : cur));
          })
          .catch(() => {
            /* CitationsModal still loads citations by doc.id cleanly */
          });
      }
    },
    [setCachedDoc, setCiteDoc, trees.byId],
  );

  const handleDocumentMetadataUpdated = useCallback(
    (updated: Document) => {
      setCachedDoc(updated);
      patchDocument(updated.id, {
        extracted_title: updated.extracted_title ?? "",
        author: updated.author ?? "",
        publication_year: updated.publication_year ?? null,
        journal: updated.journal ?? "",
        doi: updated.doi ?? "",
        updated_at: updated.updated_at,
      });
    },
    [patchDocument, setCachedDoc],
  );

  const handleStartExport = useCallback(
    async (doc: IndexDocument, options: ExportOptions) => {
      await exportsState.start(doc.id, doc.extracted_title || doc.title, options);
      setExportsOpen(true);
      toast.success("Export started");
    },
    [exportsState],
  );

  // Upload target resolution
  const uploadTargetFolderId =
    route.kind === "folder" && currentFolder?.my_role === "owner" ? currentFolder.id : null;
  const redirectOnUploadAccepted = useMemo(
    () =>
      route.kind === "shared" ||
      (route.kind === "folder" && currentFolder?.my_role !== "owner")
        ? () => navigate("/library")
        : undefined,
    [currentFolder?.my_role, navigate, route.kind],
  );

  const handleUploadFiles = useCallback(
    async (files: File[]) => {
      emitGuideEvent("upload-started");
      await uploadFiles(files, uploadTargetFolderId, {
        onAccepted: redirectOnUploadAccepted,
      });
    },
    [redirectOnUploadAccepted, uploadFiles, uploadTargetFolderId],
  );

  const handleUploadFolderFiles = useCallback(
    async (files: File[]) => {
      emitGuideEvent("upload-started");
      await uploadFolderFiles(files, uploadTargetFolderId, {
        onAccepted: redirectOnUploadAccepted,
      });
    },
    [redirectOnUploadAccepted, uploadFolderFiles, uploadTargetFolderId],
  );

  // Folder & item action handlers
  const handleNewFolderAtCurrent = useCallback(() => {
    emitGuideEvent("new-folder-opened");
    const ownedCurrent =
      route.kind === "folder" && currentFolder?.my_role === "owner" ? currentFolder : null;
    setCreateFolderTarget({
      parentId: ownedCurrent?.id ?? null,
      parentName: ownedCurrent?.name,
    });
  }, [currentFolder, route.kind, setCreateFolderTarget]);

  const handleNewSubfolder = useCallback(
    (folder: IndexFolder) => {
      emitGuideEvent("new-folder-opened");
      setCreateFolderTarget({
        parentId: folder.id,
        parentName: folder.name,
      });
    },
    [setCreateFolderTarget],
  );

  const handleShareFolder = useCallback(
    (folder: IndexFolder) => {
      setShareTarget({
        kind: "folder",
        id: folder.id,
        name: folder.name,
        readOnly: folder.my_role !== "owner",
      });
    },
    [setShareTarget],
  );

  const handleDeleteFolder = useCallback(
    (folder: IndexFolder) => {
      deleteItems(
        { folderIds: [folder.id] },
        {
          currentFolderId,
          onCurrentFolderDeleted: () => navigate("/library"),
        },
      );
    },
    [currentFolderId, deleteItems, navigate],
  );

  const handleDeleteDoc = useCallback(
    (doc: Pick<IndexDocument | Document, "id">) => {
      deleteItems({ docIds: [doc.id] });
    },
    [deleteItems],
  );

  const handleRemoveShared = useCallback(
    (kind: "folder" | "document" | "web_clip", id: number, label: string) => {
      removeShared(kind, id, label, () => {
        if (kind === "folder" && currentFolderId === id) {
          navigate("/library/shared");
        }
      });
    },
    [currentFolderId, navigate, removeShared],
  );

  const handleDeleteWebClip = useCallback(
    (clip: IndexWebClip) => {
      deleteItems({ clipIds: [clip.id] });
    },
    [deleteItems],
  );

  const handleRetryProcessing = useCallback(
    (id: number) => {
      void retryProcessing(id);
    },
    [retryProcessing],
  );

  const handleCancelProcessing = useCallback(
    (id: number) => {
      void cancelProcessing(id);
    },
    [cancelProcessing],
  );

  const handleBulkDelete = useCallback(() => {
    deleteItems(
      {
        docIds: selectionSummary.docIds,
        folderIds: selectionSummary.folderIds,
        clipIds: selectionSummary.clipIds,
      },
      {
        currentFolderId,
        onCurrentFolderDeleted: () => navigate("/library"),
      },
    );
  }, [currentFolderId, deleteItems, navigate, selectionSummary]);

  // Semantic search runner
  const runSemanticForCurrentQuery = useCallback(
    (overrideQuery?: string) => {
      const q = (overrideQuery ?? rawQuery).trim();
      if (!q || aiPaused) return;
      if (overrideQuery !== undefined && overrideQuery !== rawQuery) {
        setQueryDraft(null);
        setSearchParams(
          (prev) => {
            const p = new URLSearchParams(prev);
            p.set("q", q);
            return p;
          },
          { replace: true },
        );
      }
      const scopeId = inFolderScope && route.kind === "folder" ? route.folderId : null;
      emitGuideEvent("search-submitted", { query: q, semantic: true });
      void runSemantic(q, scopeId);
    },
    [aiPaused, inFolderScope, rawQuery, route, runSemantic, setSearchParams],
  );

  // Inspector: a key-term chip runs a semantic search for that term (closing overlay sheets).
  const handleSearchTerm = useCallback(
    (term: string) => {
      runSemanticForCurrentQuery(term);
      if (!viewport.canDockBoth) setInspectorOpen(false);
    },
    [runSemanticForCurrentQuery, viewport.canDockBoth],
  );

  // Inspector: inline metadata edit updates the detail cache and the index row at once.
  const handleSaveMetadata = useCallback(
    async (docId: number, patch: DocumentMetadataPatch) => {
      const updated = await updateMetadata(docId, patch);
      setCachedDoc(updated);
      return updated;
    },
    [setCachedDoc, updateMetadata],
  );

  // Native drag-and-drop (desktop, fine pointer): rows onto folders, OS files onto sidebar folders.
  const docFolderById = useMemo(
    () => new Map((libraryIndex.index?.documents ?? []).map((d) => [d.id, d.folder] as const)),
    [libraryIndex.index],
  );
  const clipFolderById = useMemo(
    () => new Map((libraryIndex.index?.web_clips ?? []).map((c) => [c.id, c.folder] as const)),
    [libraryIndex.index],
  );
  const dnd = useLibraryDndController({
    enabled: finePointer && !viewport.isPhone && !isDemo,
    uploadsBlocked: isDemo || Boolean(usage && !usage.uploads.enabled),
    payloadForRow: (key) => dragPayloadForRow(key, selectedKeys, rowByKey),
    dropContext: () => ({
      foldersById: trees.byId,
      docFolderById,
      clipFolderById,
      descendantFolderIds: trees.descendantFolderIds,
    }),
    onMove: (payload: DragPayload, dest) => {
      void moveItems(
        { docIds: payload.docs, folderIds: payload.folders, clipIds: payload.clips },
        dest,
      );
    },
    onUpload: (files, dest) => {
      void uploadFiles(files, dest);
    },
  });

  // Input-attached keyboard navigation inside SearchBar (aria-activedescendant)
  const activeDescendantId = useMemo(() => {
    if (!isTextSearching || searchActiveIndex < 0) return undefined;
    if (searchActiveIndex === 0) return "search-option-semantic";
    return `search-option-${searchActiveIndex}`;
  }, [isTextSearching, searchActiveIndex]);

  const scrollSearchOptionIntoView = useCallback((idx: number) => {
    const id = idx === 0 ? "search-option-semantic" : `search-option-${idx}`;
    const el = listContainerRef.current?.querySelector<HTMLElement>(`#${id}`);
    el?.scrollIntoView({ block: "nearest" });
  }, []);

  const handleSearchKeyDown = useCallback(
    (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (semantic.showing || rawQuery.length > 0) {
          handleClearSearch();
        } else {
          searchInputRef.current?.blur();
        }
        return;
      }

      if (!rawQuery.trim()) return;

      if (e.key === "ArrowDown" && isTextSearching) {
        e.preventDefault();
        const maxIdx = visibleRows.length;
        setSearchActiveIndex((prev) => {
          const minIdx = aiPaused && maxIdx > 0 ? 1 : 0;
          const next = prev < 0 ? minIdx : Math.min(maxIdx, prev + 1);
          window.requestAnimationFrame(() => scrollSearchOptionIntoView(next));
          return next;
        });
        return;
      }

      if (e.key === "ArrowUp" && isTextSearching) {
        e.preventDefault();
        setSearchActiveIndex((prev) => {
          const minIdx = aiPaused ? 1 : 0;
          const next = prev <= minIdx ? -1 : prev - 1;
          if (next >= 0) window.requestAnimationFrame(() => scrollSearchOptionIntoView(next));
          return next;
        });
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();
        if (isTextSearching && searchActiveIndex > 0) {
          const target = visibleRows[searchActiveIndex - 1];
          if (target) openRow(target);
          return;
        }
        if (!aiPaused) {
          runSemanticForCurrentQuery();
        }
      }
    },
    [
      aiPaused,
      handleClearSearch,
      isTextSearching,
      openRow,
      rawQuery,
      runSemanticForCurrentQuery,
      scrollSearchOptionIntoView,
      searchActiveIndex,
      semantic.showing,
      visibleRows,
    ],
  );

  // Global keyboard shortcuts (§5.9)
  const handleEscape = useCallback(() => {
    if (selectedKeys.size > 0) clearSelection();
    else if (semantic.showing) clearSemantic();
    else if (rawQuery.trim().length > 0) handleClearSearch();
    else if (inspectorOpen) setInspectorOpen(false);
  }, [clearSelection, clearSemantic, handleClearSearch, inspectorOpen, rawQuery, selectedKeys.size, semantic.showing]);

  const handleMoveFocus = useCallback(
    (delta: 1 | -1) => {
      moveFocus(delta, listContainerRef.current);
    },
    [moveFocus],
  );

  const handleToggleSelectFocused = useCallback(() => {
    if (!focusedKey) return;
    const idx = orderedKeys.indexOf(focusedKey);
    toggleSelect(focusedKey, idx >= 0 ? idx : undefined);
  }, [focusedKey, orderedKeys, toggleSelect]);

  const handleOpenFocused = useCallback(() => {
    if (focusedRow) openRow(focusedRow);
  }, [focusedRow, openRow]);

  const handleCiteFocused = useCallback(() => {
    if (focusedIndexDoc) handleOpenCite(focusedIndexDoc);
    else if (focusedWebClip) handleCiteWebClip(focusedWebClip);
  }, [focusedIndexDoc, focusedWebClip, handleCiteWebClip, handleOpenCite]);

  useLibraryShortcuts({
    paletteOpen,
    onPaletteOpenChange: setPaletteOpen,
    onFocusSearch: () => searchInputRef.current?.focus(),
    onMoveFocus: handleMoveFocus,
    onOpenFocused: handleOpenFocused,
    onToggleSelectFocused: handleToggleSelectFocused,
    onSelectAll: selectAll,
    onToggleInspector: () => setInspector(!inspectorOpen),
    onCiteFocused: handleCiteFocused,
    onEscape: handleEscape,
    hasFocusedRow: Boolean(focusedRow),
  });

  // Page title & folder label
  const folderLabel =
    crumbs[crumbs.length - 1]?.name || libraryRouteLabel(route);
  usePageTitle(folderLabel);

  // Interactive guide integration (runtime facts, inspector signal, and 1-click helper actions).
  const isLibraryEmpty = Boolean(
    libraryIndex.index &&
      libraryIndex.index.documents.length === 0 &&
      libraryIndex.index.folders.length === 0 &&
      (libraryIndex.index.web_clips?.length ?? 0) === 0,
  );
  const flagshipDoc = useMemo(() => {
    const docs = libraryIndex.index?.documents ?? [];
    if (!docs.length) return null;
    const reissue = docs.find((d) => /reissue market/i.test(displayTitle(d)));
    if (reissue) return reissue;
    return isDemo ? (docs.find((d) => d.processing_status === "completed") ?? docs[0]) : null;
  }, [isDemo, libraryIndex.index]);

  const guideUpdateRuntime = guide?.updateRuntime;
  useEffect(() => {
    if (!guideUpdateRuntime) return;
    guideUpdateRuntime({
      libraryLoaded: !libraryIndex.loading && libraryIndex.index !== null,
      libraryDocCount: libraryIndex.index?.documents.length ?? 0,
      libraryFolderCount: libraryIndex.index?.folders.length ?? 0,
      libraryHasContinueReading: Boolean(continueReading && continueReading.items.length > 0),
      librarySemanticShowing: semantic.showing,
      librarySemanticLoading: semantic.loading,
      librarySemanticError: semantic.error,
      librarySemanticSeq: semantic.completedSeq,
      librarySearchQuery: rawQuery,
      aiPaused,
      flagshipDocId: flagshipDoc?.id ?? null,
      flagshipDocTitle: flagshipDoc ? displayTitle(flagshipDoc) : null,
    });
  }, [
    aiPaused,
    continueReading,
    flagshipDoc,
    guideUpdateRuntime,
    libraryIndex.index,
    libraryIndex.loading,
    rawQuery,
    semantic.completedSeq,
    semantic.error,
    semantic.loading,
    semantic.showing,
  ]);

  useEffect(() => {
    return registerGuideActions("library", {
      runDemoSearch: () => {
        if (!aiPaused) {
          runSemanticForCurrentQuery("neural DOOM");
        } else {
          handleQueryChange("GameNGen");
          emitGuideEvent("search-submitted", { query: "GameNGen", semantic: false });
        }
      },
      clearSearch: handleClearSearch,
      closeInspector: () => setInspectorOpen(false),
      openFlagshipPaper: () => {
        if (!flagshipDoc) return false;
        openDocument(flagshipDoc.id);
        return true;
      },
    });
  }, [aiPaused, flagshipDoc, handleClearSearch, handleQueryChange, openDocument, runSemanticForCurrentQuery]);

  const listLoading = libraryIndex.loading;
  const listError = libraryIndex.error;
  const retryLoad = useCallback(() => {
    void refreshIndex();
  }, [refreshIndex]);

  const semanticScopeLabel =
    semantic.activeFolderId !== null
      ? (trees.byId.get(semantic.activeFolderId)?.name ?? null)
      : null;

  const activeConfirm = actions.confirmPrompt;
  const dismissActiveConfirm = dismissActionConfirm;

  // Inspector contents: multi-select summary, folder, paper, article, or the empty state.
  const aiPausedMessage = usage?.ai.message ?? null;
  let inspectorBody: ReactNode;
  if (showMultiInspector) {
    inspectorBody = (
      <MultiSelectInspector
        selection={selectionSummary.breakdown}
        canMove={selectionSummary.ownedCount > 0 && !isDemo}
        isDemo={isDemo}
        onMove={() => setMoveBulkOpen(true)}
        onDelete={handleBulkDelete}
        onClear={clearSelection}
      />
    );
  } else if (focusedIndexDoc) {
    const detailMatches = docDetail.doc?.id === focusedIndexDoc.id;
    inspectorBody = (
      <DocumentInspector
        key={focusedIndexDoc.id}
        doc={focusedIndexDoc}
        detail={detailMatches ? docDetail.doc : null}
        loading={docDetail.loading}
        error={docDetail.error}
        onRetry={docDetail.refresh}
        shares={detailMatches ? docDetail.shares : []}
        locationLabel={folderPathLabel(
          focusedIndexDoc.folder,
          trees.byId,
          focusedIndexDoc.my_role === "owner" ? "My Library" : "Shared with me",
        )}
        isDemo={isDemo}
        aiPaused={aiPaused}
        aiPausedMessage={aiPausedMessage}
        onOpen={(doc) => openDocument(doc.id)}
        onCite={handleOpenCite}
        onExport={setExportDoc}
        onShare={setShareTarget}
        onDelete={handleDeleteDoc}
        onRemoveShared={(doc) => handleRemoveShared("document", doc.id, displayTitle(doc))}
        onRetryProcessing={handleRetryProcessing}
        onCancelProcessing={handleCancelProcessing}
        onRetried={trackRetriedDocument}
        onSearchTerm={handleSearchTerm}
        onSaveMetadata={handleSaveMetadata}
      />
    );
  } else if (focusedFolder) {
    inspectorBody = (
      <FolderInspector
        key={focusedFolder.id}
        folder={focusedFolder}
        node={trees.nodeById.get(focusedFolder.id) ?? null}
        locationLabel={folderPathLabel(
          focusedFolder.parent,
          trees.byId,
          focusedFolder.my_role === "owner" ? "My Library" : "Shared with me",
        )}
        shares={folderShares.shares}
        sharesLoading={folderShares.loading}
        isDemo={isDemo}
        onOpen={(folder) => openFolder(folder.id)}
        onNewSubfolder={handleNewSubfolder}
        onRename={setRenameFolderTarget}
        onMove={setMoveFolderTarget}
        onShare={setShareTarget}
        onDelete={handleDeleteFolder}
        onRemoveShared={(folder) => handleRemoveShared("folder", folder.id, folder.name)}
      />
    );
  } else if (focusedWebClip) {
    const detailMatches = clipDetail.clip?.id === focusedWebClip.id;
    inspectorBody = (
      <WebClipInspector
        key={focusedWebClip.id}
        clip={focusedWebClip}
        detail={detailMatches ? clipDetail.clip : null}
        loading={clipDetail.loading}
        error={clipDetail.error}
        onRetry={clipDetail.refresh}
        locationLabel={folderPathLabel(
          focusedWebClip.folder,
          trees.byId,
          focusedWebClip.my_role === "owner" ? "My Library" : "Shared with me",
        )}
        isDemo={isDemo}
        onRead={openArticle}
        onMove={setMoveClipTarget}
        onCite={handleCiteWebClip}
        onDelete={handleDeleteWebClip}
        onRemoveShared={(clip) =>
          handleRemoveShared("web_clip", clip.id, clipDisplayTitle(clip))
        }
      />
    );
  } else {
    inspectorBody = <EmptyInspector />;
  }

  const searchSlot = (
    <SearchBar
      compact={viewport.isPhone}
      inputRef={searchInputRef}
      query={rawQuery}
      onQueryChange={handleQueryChange}
      onClear={handleClearSearch}
      semanticLoading={semantic.loading}
      activeDescendantId={activeDescendantId}
      onKeyDown={handleSearchKeyDown}
    />
  );

  return (
    <LibraryDndContext.Provider value={dnd}>
      <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
        <input
          ref={filesInputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          className="hidden"
          onChange={async (e) => {
            const files = Array.from(e.target.files || []);
            e.target.value = "";
            await handleUploadFiles(files);
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          // @ts-expect-error webkitdirectory is a non-standard directory picker attribute
          webkitdirectory=""
          className="hidden"
          onChange={async (e) => {
            const files = Array.from(e.target.files || []);
            e.target.value = "";
            await handleUploadFolderFiles(files);
          }}
        />

        <LibraryTopBar
          route={route}
          crumbs={crumbs}
          isSearching={isSearching}
          onClearSearch={handleClearSearch}
          searchSlot={searchSlot}
          isPhone={viewport.isPhone}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebar(!sidebarOpen)}
          inspectorOpen={inspectorOpen}
          onToggleInspector={() => setInspector(!inspectorOpen)}
          onOpenPalette={() => setPaletteOpen(true)}
          exports={exportsState.exports}
          exportsOpen={exportsOpen}
          onExportsOpenChange={setExportsOpen}
          onDownloadExport={exportsState.download}
          onCancelExport={(id) => void exportsState.cancel(id)}
          onRemoveExport={(id) => void exportsState.remove(id)}
          onOpenSettings={openSettings}
          extensionOpen={extensionOpen}
          onExtensionOpenChange={setExtensionOpen}
        />

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <LibrarySidebar
            open={sidebarOpen}
            isOverlay={viewport.isOverlay}
            isPhone={viewport.isPhone}
            onOpenChange={setSidebar}
            route={route}
            trees={trees}
            attentionCount={attentionCount}
            onSelectFolder={openFolder}
            onUploadFilesClick={() => filesInputRef.current?.click()}
            onUploadFolderClick={() => folderInputRef.current?.click()}
            onNewFolderClick={handleNewFolderAtCurrent}
            onNewSubfolder={handleNewSubfolder}
            onRenameFolder={setRenameFolderTarget}
            onMoveFolder={setMoveFolderTarget}
            onShareFolder={handleShareFolder}
            onDeleteFolder={handleDeleteFolder}
            onRemoveSharedFolder={(folder) =>
              handleRemoveShared("folder", folder.id, folder.name)
            }
          />

          <main className="@container/library relative min-w-0 flex-1 overflow-hidden bg-background">
            {semantic.showing ? (
              <SemanticSearchResults
                query={semantic.activeQuery}
                results={semantic.results}
                loading={semantic.loading}
                error={semantic.error}
                folderScopeLabel={semanticScopeLabel}
                fromPath={fromPath}
                onBack={clearSemantic}
                onRetry={() => void runSemantic(semantic.activeQuery, semantic.activeFolderId)}
              />
            ) : (
              <DocumentList
                route={route}
                rows={visibleRows}
                placeholders={placeholders}
                trees={trees}
                loading={listLoading}
                loadError={listError}
                onRetryLoad={retryLoad}
                continueReading={continueReading}
                sort={effectiveSort}
                onSortChange={handleSortChange}
                density={density}
                onDensityChange={handleDensityChange}
                includeSubfolders={includeSubfolders}
                hasSubfolders={hasSubfolders}
                onToggleSubfolders={handleToggleSubfolders}
                typeFilter={hasArticles ? typeFilter : "all"}
                hasArticles={hasArticles}
                onTypeFilterChange={setTypeFilter}
                retryableAttentionCount={retryableAttentionDocIds.length}
                onRetryAllAttention={() => void retryAllAttention(retryableAttentionDocIds)}
                searchQuery={rawQuery}
                isSearching={isTextSearching}
                searchFolderRanges={searchFolderRanges}
                searchDocRanges={searchDocRanges}
                searchClipRanges={searchClipRanges}
                scopeFolderName={currentFolder?.name ?? null}
                inFolderScope={inFolderScope}
                onToggleFolderScope={handleToggleFolderScope}
                searchActiveIndex={searchActiveIndex}
                onRunSemanticSearch={() => runSemanticForCurrentQuery()}
                onClearSearch={handleClearSearch}
                listContainerRef={listContainerRef}
                focusedKey={focusedKey}
                selectedKeys={selectedKeys}
                ownedSelectedCount={selectionSummary.ownedCount}
                sharedSelectedCount={selectionSummary.sharedCount}
                onFocusRow={focusKey}
                onPreviewRow={handlePreviewRow}
                onToggleSelect={toggleSelect}
                onSelectRange={selectRange}
                onToggleSelectAll={toggleSelectAll}
                onClearSelection={clearSelection}
                fromPath={fromPath}
                onOpenFolder={openFolder}
                onOpenDoc={openDocument}
                onOpenWebClip={openArticle}
                onInspectFolder={handleInspectFolder}
                onInspectDoc={handleInspectDoc}
                onInspectWebClip={handleInspectWebClip}
                onNewSubfolder={handleNewSubfolder}
                onRenameFolder={setRenameFolderTarget}
                onRenameDoc={setRenameDocTarget}
                onRenameWebClip={setRenameClipTarget}
                onMoveFolder={setMoveFolderTarget}
                onMoveDoc={setMoveDocTarget}
                onMoveWebClip={setMoveClipTarget}
                onBulkMove={() => setMoveBulkOpen(true)}
                onBulkDelete={handleBulkDelete}
                onDeleteFolder={handleDeleteFolder}
                onDeleteDoc={handleDeleteDoc}
                onDeleteWebClip={handleDeleteWebClip}
                onRemoveShared={handleRemoveShared}
                onShare={setShareTarget}
                onCite={handleOpenCite}
                onCiteWebClip={handleCiteWebClip}
                onExport={setExportDoc}
                onRetryProcessing={handleRetryProcessing}
                onCancelProcessing={handleCancelProcessing}
                onDropFiles={(files) => void handleUploadFiles(files)}
                onUploadClick={() => filesInputRef.current?.click()}
                onConnectExtension={openExtension}
                onUploadFolderClick={() => folderInputRef.current?.click()}
                isLibraryEmpty={isLibraryEmpty}
                flagshipDocId={flagshipDoc?.id ?? null}
                currentFolderLabel={folderLabel}
                isPhone={viewport.isPhone}
              />
            )}
            <UploadTray
              isPhone={viewport.isPhone}
              lifted={selectedKeys.size > 0 && !semantic.showing}
            />
          </main>

          <InspectorPanel
            open={inspectorOpen}
            isOverlay={!viewport.canDockBoth}
            isPhone={viewport.isPhone}
            onOpenChange={setInspector}
          >
            {inspectorBody}
          </InspectorPanel>
        </div>

        <LibraryDialogs
          actions={actions}
          dialogs={dialogs}
          trees={trees}
          selectedOwnedDocIds={selectionSummary.ownedDocIds}
          selectedOwnedFolderIds={selectionSummary.ownedFolderIds}
          selectedOwnedClipIds={selectionSummary.ownedClipIds}
          bulkSourceFolderId={selectionSummary.sourceFolderId}
          confirmPrompt={activeConfirm}
          onDismissConfirm={dismissActiveConfirm}
          onIndexChanged={refreshIndex}
          onStartExport={handleStartExport}
          onDocumentMetadataUpdated={handleDocumentMetadataUpdated}
        />

        <SettingsModal
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          initialTab={settingsTab}
        />

        <LibraryCommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          index={libraryIndex.index}
          trees={trees}
          attentionCount={attentionCount}
          onNavigatePath={(path) => navigate(path)}
          onOpenFolder={openFolder}
          onOpenDocument={openDocument}
          onOpenArticle={openArticle}
          onUploadFiles={() => filesInputRef.current?.click()}
          onUploadFolder={() => folderInputRef.current?.click()}
          onNewFolder={handleNewFolderAtCurrent}
          onSemanticSearch={(q) => runSemanticForCurrentQuery(q)}
          onFocusSearch={() => searchInputRef.current?.focus()}
          onToggleSidebar={() => setSidebar(!sidebarOpen)}
          onToggleInspector={() => setInspector(!inspectorOpen)}
          onOpenSettings={() => openSettings("profile")}
          onConnectExtension={openExtension}
          onStartGuide={() => guide?.startGuide("library")}
        />
      </div>
    </LibraryDndContext.Provider>
  );
}
