import { useEffect, useState, useRef, useCallback } from "react";
import type { Document as DocType } from "../../lib/api";
import { getDocument, listDocumentShares, deleteExport, cancelExport } from "../../lib/api";

import { Worker, Viewer, SpecialZoomLevel } from "@react-pdf-viewer/core";
import { defaultLayoutPlugin } from "@react-pdf-viewer/default-layout";
import "@react-pdf-viewer/core/lib/styles/index.css";
import "@react-pdf-viewer/default-layout/lib/styles/index.css";
// Bundle the pdf.js worker with the app instead of loading it from a CDN.
// Its version must match the pdfjs-dist that @react-pdf-viewer resolves.
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.js?url";

import { useAnnotations } from "./hooks/useAnnotations";
import { NoteDialog } from "./components/NoteDialog";
import { DrawingPicker } from "./components/DrawingPicker";
import { ActiveNoteModal } from "./components/ActiveNoteModal";
import { PdfToolbar } from "./components/PdfToolbar";
import type { SelectionData, Annotation } from "./types/annotations";
import { getTooltipStyles } from "./components/AnnotationTooltip";
import { renderDrawingAnnotation } from "./components/DrawingAnnotation";
import { renderHighlightNoteAnnotation } from "./components/HighlightNoteAnnotation";
import { useParams, useLocation, useNavigate } from "react-router-dom";
import { useUser } from "../../contexts/UserContext";
import { CollaboratorAvatars } from "./components/CollaboratorAvatars";
import ShareModal from "../library/components/ShareModal";
import { ArrowLeft, FileText } from "lucide-react";
import { MobileBottomNav } from "./components/MobileBottomNav";
import { MobileAnnotationSheet } from "./components/MobileAnnotationSheet";
import { MobileConfirmButton } from "./components/MobileConfirmButton";
import { useMobile } from "../../hooks/useMobile";
import { useAutoHideUI } from "../../hooks/useAutoHideUI";
import { ChatPanel } from "./components/ChatPanel";
import { AIPanel } from "./components/AIPanel";
import { TextSelectionMenu } from "./components/TextSelectionMenu";
import { ExportOptionsModal } from "./components/ExportOptionsModal";
import { ExportProgressPanel } from "./components/ExportProgressPanel";
import { useExportDocument } from "./hooks/useExportDocument";
import type { ExportOptions } from "./hooks/useExportDocument";
import type { ExportItem } from "./types/export";
import { CitationsModal } from "./components/CitationsModal";

// User color palette for collaborative annotations
const USER_COLORS = [
  "#E74C3C", // Red
  "#3498DB", // Blue
  "#2ECC71", // Green
  "#F39C12", // Orange
  "#9B59B6", // Purple
  "#1ABC9C", // Teal
  "#E91E63", // Pink
  "#FF5722", // Deep Orange
];

const YOUR_COLOR = "#FFD700"; // Gold for current user

// Inline cursor for eraser (data URL SVG) - properly encoded
const ERASER_CURSOR =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none'%3E%3Cpath d='M16 3l5 5-9 9H7l-5-5 9-9h5z' stroke='black' stroke-width='2' fill='white' /%3E%3C/svg%3E";
const ERASER_CURSOR_STYLE = `url("${ERASER_CURSOR}") 8 8, auto`;

// Simple hash function to generate consistent color for each user
const hashUserId = (userId: number): number => {
  // Simple hash that distributes user IDs across color palette
  return userId % USER_COLORS.length;
};

const getInitials = (
  firstName: string | undefined,
  lastName: string | undefined,
  username: string
): string => {
  // Try to get initials from first and last name
  if (firstName && lastName) {
    return (firstName[0] + lastName[0]).toUpperCase();
  }
  // Fallback to first 2 chars of username
  if (username.length >= 2) {
    return username.substring(0, 2).toUpperCase();
  }
  return username.substring(0, 1).toUpperCase();
};

const getDisplayName = (
  firstName: string | undefined,
  lastName: string | undefined,
  username: string
): string => {
  // Try to get full name
  if (firstName && lastName) {
    return `${firstName} ${lastName}`;
  }
  if (firstName) {
    return firstName;
  }
  // Fallback to username
  return username;
};

const getUserInfo = (
  annotation: Annotation,
  currentUserId: number | null | undefined,
  showYou: boolean = true
) => {
  const user = annotation.user;
  const isCurrentUser = currentUserId === user.id;

  const initials = getInitials(user.first_name, user.last_name, user.username);
  const displayName = getDisplayName(
    user.first_name,
    user.last_name,
    user.username
  );

  return {
    name: isCurrentUser && showYou ? "You" : displayName,
    initials,
    color: isCurrentUser ? YOUR_COLOR : USER_COLORS[hashUserId(user.id)],
    isCurrentUser,
  };
};

const formatTimeAgo = (timestamp?: string) => {
  if (!timestamp) return "just now";
  const now = new Date();
  const created = new Date(timestamp);
  const diffMs = now.getTime() - created.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 1) return "just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return created.toLocaleDateString();
};

type ShareRow = {
  id: number;
  user: {
    id: number;
    username: string;
    email?: string;
    first_name?: string;
    last_name?: string;
  };
  role: "viewer" | "commenter";
  can_reshare: boolean;
};

type CollaboratorInfo = {
  user: {
    id: number;
    username: string;
    email?: string;
    first_name?: string;
    last_name?: string;
  };
  role: "owner" | "viewer" | "commenter";
};

type NoteTarget = {
  selection: SelectionData;
  position: {
    x: number;
    y: number;
    width: number;
    height: number;
    pageWidth: number;
    pageHeight: number;
    rects?: Array<{ x: number; y: number; width: number; height: number }>;
  };
};

export default function ViewerPage() {
  const { id } = useParams();
  const { currentUser } = useUser();
  const { isMobile } = useMobile();
  const { isHeaderVisible, isBottomNavVisible } = useAutoHideUI();
  const [doc, setDoc] = useState<DocType | null>(null);
  const [selectionData, setSelectionData] = useState<SelectionData | null>(
    null
  );
  const noteTargetRef = useRef<NoteTarget | null>(null);
  const [showNoteDialog, setShowNoteDialog] = useState(false);
  const [activeNote, setActiveNote] = useState<Annotation | null>(null);
  const [isEditingNote, setIsEditingNote] = useState(false);
  const [editedNoteText, setEditedNoteText] = useState("");
  const [pdfLoaded, setPdfLoaded] = useState(false);
  const renderTimerRef = useRef<number | null>(null);
  const noteSelected = selectionData || noteTargetRef.current?.selection;

  // Collaborator state
  const [collaborators, setCollaborators] = useState<CollaboratorInfo[]>([]);
  const [showShareModal, setShowShareModal] = useState(false);

  // Block renders for a short window to avoid tearing UI during clicks
  const suppressRenderUntil = useRef<number>(0);

  // ✨ While hovering overlays, avoid repaint churn
  const hoveringOverlayRef = useRef(false); // ✨

  // Drawing state
  const [isDrawing, setIsDrawing] = useState(false);
  const currentDrawingPathRef = useRef<{ x: number; y: number }[]>([]);
  const [drawingPageIndex, setDrawingPageIndex] = useState<number | null>(null);
  const drawingTextLayerRef = useRef<HTMLElement | null>(null);
  const previewSvgRef = useRef<SVGSVGElement | null>(null);
  const pathDataRef = useRef<string>("");
  const [drawingColor, setDrawingColor] = useState("#000000");
  const [drawingThickness, setDrawingThickness] = useState(2);
  const [showDrawingPicker, setShowDrawingPicker] = useState(false);
  const drawButtonRef = useRef<HTMLButtonElement | null>(null);
  const [showMobileAnnotationSheet, setShowMobileAnnotationSheet] = useState(false);

  // Chat and AI state
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isAIOpen, setIsAIOpen] = useState(false);
  const [aiInitialQuery, setAiInitialQuery] = useState<string | undefined>(undefined);
  const [currentPage, setCurrentPage] = useState(1); // For voice transcription context

  // Text selection menu state
  const [selectionMenuPosition, setSelectionMenuPosition] = useState<{ x: number; y: number } | null>(null);
  const [selectedText, setSelectedText] = useState<string>('');

  // Export state
  const [showExportModal, setShowExportModal] = useState(false);
  const [showCitationsModal, setShowCitationsModal] = useState(false);
  const [exports, setExports] = useState<ExportItem[]>(() => {
    // Load exports from localStorage on mount
    try {
      const stored = localStorage.getItem('viewer-exports');
      if (stored) {
        const parsed = JSON.parse(stored);
        // Convert startedAt strings back to Date objects
        return parsed.map((e: any) => ({
          ...e,
          startedAt: new Date(e.startedAt),
        }));
      }
    } catch (error) {
      console.error('Failed to load exports from localStorage:', error);
    }
    return [];
  });
  const [showExportProgress, setShowExportProgress] = useState(false);
  const exportButtonRef = useRef<HTMLButtonElement>(null);
  const { exportDocument, checkExportStatus, downloadExport } = useExportDocument();

  // Save exports to localStorage whenever they change (debounced to avoid blocking main thread)
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem('viewer-exports', JSON.stringify(exports));
      } catch (error) {
        console.error('Failed to save exports to localStorage:', error);
      }
    }, 500); // Debounce by 500ms

    return () => clearTimeout(timer);
  }, [exports]);

  const nav = useNavigate();
  const location = useLocation() as {
    state?: {
      folderId?: number | null;
      viewMode?: string;
    };
  };
  const fromFolderId = location.state?.folderId;
  const fromViewMode = location.state?.viewMode || "home";

  const removeOverlaysInstant = (annId: string) => {
    document
      .querySelectorAll<HTMLElement>(`[data-annotation-id="${annId}"]`)
      .forEach((el) => el.remove());
  };

  const {
    annotations,
    selectedTool,
    setSelectedTool,
    loadAnnotations,
    addAnnotation,
    updateAnnotation,
    deleteAnnotation,
  } = useAnnotations(Number(id), currentUser);

  // Keep latest annotations for renderer (avoid stale closure)
  const annRef = useRef<Annotation[]>([]);
  useEffect(() => {
    annRef.current = annotations;
  }, [annotations]);

  // Cache DOM queries to avoid expensive querySelectorAll
  const textLayerCache = useRef<Map<number, HTMLElement>>(new Map());
  const clearTextLayerCache = useCallback(() => {
    textLayerCache.current.clear();
  }, []);

  // ✅ FIX: Periodically clean up disconnected text layers from cache
  useEffect(() => {
    const cleanupInterval = setInterval(() => {
      const keysToDelete: number[] = [];
      textLayerCache.current.forEach((element, pageIndex) => {
        if (!element.isConnected) {
          keysToDelete.push(pageIndex);
        }
      });
      keysToDelete.forEach(key => textLayerCache.current.delete(key));

      // Also limit scaled path cache size to prevent unbounded growth
      if (scaledPathCache.current.size > 500) {
        console.warn('Scaled path cache exceeded 500 entries, clearing...');
        scaledPathCache.current.clear();
      }
    }, 30000); // Every 30 seconds

    return () => clearInterval(cleanupInterval);
  }, []);

  // Keep latest selectedTool for event handlers
  const selectedToolRef = useRef<string | null>(null);
  useEffect(() => {
    selectedToolRef.current = selectedTool;
  }, [selectedTool]);

  // MutationObserver ref to pause/resume during drawing
  const mutationObserverRef = useRef<MutationObserver | null>(null);

  // Determine if user can annotate (owners and commenters can, viewers cannot)
  const canAnnotate = doc?.my_role !== "viewer";

  // Cache for scaled drawing paths (prevents GC pauses during erasing)
  const scaledPathCache = useRef(new Map<string, {x: number, y: number}[]>());

  const layoutPluginInstance = defaultLayoutPlugin({
    renderToolbar: (Toolbar: any) => (
      <Toolbar>
        {(slots: any) => (
          <PdfToolbar
            slots={slots}
            selectedTool={selectedTool}
            setSelectedTool={setSelectedTool}
            showDrawingPicker={showDrawingPicker}
            setShowDrawingPicker={setShowDrawingPicker}
            drawButtonRef={drawButtonRef}
            drawingColor={drawingColor}
            canAnnotate={canAnnotate}
            isChatOpen={isChatOpen}
            onChatToggle={() => {
              setIsChatOpen(!isChatOpen);
              if (!isChatOpen) setIsAIOpen(false); // Close AI when opening chat
            }}
            isAIOpen={isAIOpen}
            onAIToggle={() => {
              setIsAIOpen(!isAIOpen);
              if (!isAIOpen) setIsChatOpen(false); // Close chat when opening AI
            }}
            onExport={handleExportClick}
            exportButtonRef={exportButtonRef}
            hasActiveExport={exports.length > 0}
            showExportProgress={showExportProgress}
            onToggleExportProgress={handleToggleExportProgress}
            onOpenCitations={() => setShowCitationsModal(true)}
          />
        )}
      </Toolbar>
    ),
  });

  useEffect(() => {
    (async () => {
      const document = await getDocument(Number(id));
      setDoc(document);
    })();
  }, [id]);

  // Close export progress panel when clicking outside
  useEffect(() => {
    if (!showExportProgress) return;
    const close = () => setShowExportProgress(false);
    const timer = setTimeout(() => {
      document.addEventListener('click', close);
    }, 0);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('click', close);
    };
  }, [showExportProgress]);

  // Load collaborators (owner + shares)
  useEffect(() => {
    if (!doc) return;

    (async () => {
      try {
        const shares = await listDocumentShares(Number(id));

        // Build collaborators list: owner first, then shares
        const collabList: CollaboratorInfo[] = [];

        // Determine if current user is the owner
        const isOwner = doc.my_role === "owner";

        // Add owner (only if we have owner info and owner is not in shares list)
        if (doc.owner && isOwner) {
          // Current user is the owner - add them with full info
          collabList.push({
            user: {
              id: currentUser?.id || 0,
              username: currentUser?.username || doc.owner,
              first_name: currentUser?.first_name,
              last_name: currentUser?.last_name,
              email: currentUser?.email,
            },
            role: "owner",
          });
        } else if (doc.owner && !isOwner) {
          // Someone else is the owner - add with minimal info
          collabList.push({
            user: {
              id: 0, // We don't have owner's ID
              username: doc.owner,
              first_name: undefined,
              last_name: undefined,
              email: undefined,
            },
            role: "owner",
          });
        }

        // Add shared users
        shares.forEach((share: ShareRow) => {
          collabList.push({
            user: share.user,
            role: share.role,
          });
        });

        setCollaborators(collabList);
      } catch (error) {
        console.error("Failed to load collaborators:", error);
      }
    })();
  }, [doc, id, currentUser]);

  useEffect(() => {
    if (doc) {
      loadAnnotations();
      setPdfLoaded(false);
    }
  }, [doc, loadAnnotations]);

  // Handle Esc key to deactivate tools and close panels/modals
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Remove focus from any focused element (fixes lingering button focus effect)
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }

        // Priority order: close modals/panels first, then deselect tools

        // Close export modal
        if (showExportModal) {
          setShowExportModal(false);
          return;
        }

        // Close chat panel
        if (isChatOpen) {
          setIsChatOpen(false);
          return;
        }

        // Close AI panel
        if (isAIOpen) {
          setIsAIOpen(false);
          return;
        }

        // Close note dialog
        if (showNoteDialog) {
          setShowNoteDialog(false);
          return;
        }

        // Close active note modal
        if (activeNote) {
          setActiveNote(null);
          return;
        }

        // Close drawing picker
        if (showDrawingPicker) {
          setShowDrawingPicker(false);
          return;
        }

        // Close text selection menu
        if (selectionMenuPosition) {
          setSelectionMenuPosition(null);
          return;
        }

        // Deselect tool and clear selection
        if (selectedTool) {
          setSelectedTool(null);
          setSelectionData(null);
          window.getSelection()?.removeAllRanges();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [
    selectedTool,
    setSelectedTool,
    showExportModal,
    isChatOpen,
    isAIOpen,
    showNoteDialog,
    activeNote,
    showDrawingPicker,
    selectionMenuPosition,
  ]);

  // ---------- Duplicate detection helper ----------
  const findDuplicateAnnotation = (
    pageIndex: number,
    text: string,
    type: "highlight" | "note"
  ): Annotation | null => {
    const anns = annRef.current;
    return (
      anns.find(
        (a) =>
          a.page_index === pageIndex &&
          a.type === type &&
          a.text.trim() === text.trim()
      ) || null
    );
  };

  // ---------- Rectangle merging helper ----------
  const mergeRectsOnSameLine = (
    rects: Array<{ x: number; y: number; width: number; height: number }>
  ) => {
    if (rects.length === 0) return [];

    // Sort by y position, then by x
    const sorted = [...rects].sort((a, b) => {
      const yDiff = a.y - b.y;
      return Math.abs(yDiff) < 5 ? a.x - b.x : yDiff;
    });

    const merged: typeof rects = [];
    let current = { ...sorted[0] };

    for (let i = 1; i < sorted.length; i++) {
      const rect = sorted[i];
      // Check if on same line (y and height within 5px tolerance for better merging)
      const sameLine =
        Math.abs(rect.y - current.y) < 5 &&
        Math.abs(rect.height - current.height) < 5;

      if (sameLine) {
        // Merge by extending the current rectangle
        const newRight = Math.max(
          current.x + current.width,
          rect.x + rect.width
        );
        current.x = Math.min(current.x, rect.x);
        current.width = newRight - current.x;
        // Use average y and height for more accurate positioning
        current.y = (current.y + rect.y) / 2;
        current.height = (current.height + rect.height) / 2;
      } else {
        // Different line, push current and start new
        merged.push(current);
        current = { ...rect };
      }
    }
    merged.push(current);
    return merged;
  };

  // ---------- Subset detection helper ----------
  const isSubsetOfExistingHighlight = (
    pageIndex: number,
    newRects: Array<{ x: number; y: number; width: number; height: number }>
  ): boolean => {
    const anns = annRef.current;
    const existingHighlights = anns.filter(
      (a) => a.page_index === pageIndex && a.type === "highlight"
    );

    // Helper to check if rect1 is completely inside rect2
    const rectIsInside = (
      rect1: { x: number; y: number; width: number; height: number },
      rect2: { x: number; y: number; width: number; height: number }
    ): boolean => {
      return (
        rect1.x >= rect2.x &&
        rect1.y >= rect2.y &&
        rect1.x + rect1.width <= rect2.x + rect2.width &&
        rect1.y + rect1.height <= rect2.y + rect2.height
      );
    };

    // Check if ALL new rectangles are completely inside ANY single existing highlight
    for (const existing of existingHighlights) {
      // Get existing rects (multi-line) or fallback to single rect
      const existingRects = existing.position.rects || [
        {
          x: existing.position.x,
          y: existing.position.y,
          width: existing.position.width,
          height: existing.position.height,
        },
      ];

      // Check if all newRects are inside this existing highlight
      const allInside = newRects.every((newRect) =>
        existingRects.some((existingRect) =>
          rectIsInside(newRect, existingRect)
        )
      );

      if (allInside) {
        return true; // New selection is a subset
      }
    }

    return false; // Not a subset
  };

  // ---------- Rendering helpers (optimized with caching) ----------
  const renderAllAnnotations = useCallback(() => {
    performance.mark('render-annotations-start');

    // Respect the suppression window
    if (
      Date.now() < suppressRenderUntil.current ||
      hoveringOverlayRef.current
    ) {
      // reschedule just after the window
      const delay = Math.max(1, suppressRenderUntil.current - Date.now() + 1);
      window.setTimeout(scheduleRender, delay);
      return;
    }

    const anyTextLayer = document.querySelector(".rpv-core__text-layer");
    if (!anyTextLayer) {
      setTimeout(() => scheduleRender(), 60);
      return;
    }

    const anns = annRef.current;
    if (!anns || anns.length === 0) {
      // Remove any leftover overlays
      document
        .querySelectorAll("[data-annotation-id]")
        .forEach((el) => el.remove());
      return;
    }

    // Build lookup of what we want rendered
    const wantedIds = new Set(anns.map((a) => a.id));

    // Gather existing overlays by id (any element that carries the id)
    const existingById = new Map<string, HTMLElement[]>();
    document
      .querySelectorAll<HTMLElement>("[data-annotation-id]")
      .forEach((el) => {
        const id = el.getAttribute("data-annotation-id")!;
        const list = existingById.get(id) || [];
        list.push(el);
        existingById.set(id, list);
      });

    // Create any missing overlays (id not present at all)
    let renderedCount = 0;
    anns.forEach((annotation) => {
      if (existingById.has(annotation.id)) return; // already present; don't re-create

      // Use cached text layer if available
      let textLayer = textLayerCache.current.get(annotation.page_index);
      if (!textLayer) {
        const element = document.querySelector(
          `[data-testid="core__page-layer-${annotation.page_index}"] .rpv-core__text-layer`
        ) as HTMLElement | null;
        if (element) {
          textLayer = element;
          textLayerCache.current.set(annotation.page_index, textLayer);
        }
      }

      if (textLayer) {
        renderAnnotation(textLayer, annotation);
        renderedCount++;
      }
    });

    // Remove stale overlays (ids we no longer want)
    existingById.forEach((els, id) => {
      if (!wantedIds.has(id)) {
        els.forEach((el) => {
          // ✅ FIX: Keep hovered elements only during active hover (not during deletion)
          const isActivelyHovered = el.matches(":hover") && !suppressRenderUntil.current;
          if (!isActivelyHovered) {
            el.remove();
          }
        });
      }
    });

    if (renderedCount > 0) {
      performance.mark('render-annotations-end');
      performance.measure('render-annotations', 'render-annotations-start', 'render-annotations-end');
      const measure = performance.getEntriesByName('render-annotations')[0];
      console.log(
        `✅ Rendered ${renderedCount}/${anns.length} annotations in ${measure.duration.toFixed(2)}ms`
      );
      performance.clearMarks('render-annotations-start');
      performance.clearMarks('render-annotations-end');
      performance.clearMeasures('render-annotations');
    }
  }, []); // Empty deps - uses refs for latest values

  const scheduleRender = useCallback(() =>
    requestAnimationFrame(() => renderAllAnnotations()), [renderAllAnnotations]);

  // Wait a bit after zoom/page changes so pdf.js finishes layout (memoized)
  const scheduleAfterLayout = useCallback((passes = 3, delay = 100) => {
    clearTextLayerCache(); // Clear cache on layout changes
    for (let i = 1; i <= passes; i++) setTimeout(scheduleRender, i * delay);
  }, [scheduleRender, clearTextLayerCache]);

  // Rebuild overlays when tool changes (so handlers attach)
  useEffect(() => {
    requestAnimationFrame(() => renderAllAnnotations());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTool]);

  // Also repaint when data changes
  useEffect(() => {
    scheduleRender();

    // ✅ FIX: Clean up stale cache entries when annotations change
    if (scaledPathCache.current.size > 0) {
      const currentIds = new Set(annotations.map(a => a.id));
      const keysToDelete: string[] = [];

      scaledPathCache.current.forEach((_, key) => {
        const annotationId = key.split('_')[0];
        if (!currentIds.has(annotationId)) {
          keysToDelete.push(key);
        }
      });

      keysToDelete.forEach(key => scaledPathCache.current.delete(key));
    }
  }, [annotations, scheduleRender]);

  // Tag the viewer root to suppress static tooltips while tools (except eraser) are active
  useEffect(() => {
    const root =
      (document.querySelector(".rpv-core__inner-pages") as HTMLElement) ||
      (document.querySelector(".rpv-core__viewer") as HTMLElement);
    if (!root) return;

    const toolsActive =
      selectedTool === "highlight" ||
      selectedTool === "note" ||
      selectedTool === "draw";
    root.setAttribute("data-sk-tools-active", toolsActive ? "1" : "0");
  }, [selectedTool]);

  // Monitor DOM for text layer changes (zoom, scroll, page changes)
  useEffect(() => {
    if (!pdfLoaded) return;

    const viewer =
      (document.querySelector(".rpv-core__inner-pages") as HTMLElement) ||
      (document.querySelector(".rpv-core__viewer") as HTMLElement);
    if (!viewer) return;

    let rafId: number | null = null;
    const timerRef = renderTimerRef;

    const schedule = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        renderAllAnnotations();
        rafId = null;
      });
    };

    const debounceTo = (fn: () => void, delay = 80) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(fn, delay) as unknown as number;
    };

    // ✨ Only react to childList (structure) changes, not attribute/style churn
    const observer = new MutationObserver((mutations) => {
      if (mutations.some((m) => m.type === "childList")) {
        debounceTo(() => scheduleAfterLayout(1, 0), 50); // Reduced to 50ms for better perceived performance
      }
    });

    observer.observe(viewer, {
      childList: true,
      subtree: true,
    });

    // Store observer ref so we can pause it during drawing
    mutationObserverRef.current = observer;

    const handleScroll = () => debounceTo(() => scheduleAfterLayout(1, 0), 50); // Reduced for better UX
    const handleResize = () => {
      clearTextLayerCache(); // Clear cache on resize
      scheduleAfterLayout(2, 100);
    };

    viewer.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleResize);

    setTimeout(schedule, 0);

    return () => {
      observer.disconnect();
      mutationObserverRef.current = null;
      viewer.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleResize);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null as unknown as number;
      }
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [pdfLoaded]);

  // Prevent text selection when drawing or erasing and set cursor
  useEffect(() => {
    const viewerContainer = document.querySelector(".rpv-core__viewer");
    if (!viewerContainer) return;

    // Update drawing hit areas based on selected tool
    const updateDrawingHitAreas = () => {
      const hitAreas =
        document.querySelectorAll<SVGPathElement>("[data-drawing-hit]");
      hitAreas.forEach((hit) => {
        if (selectedTool === "draw") {
          hit.setAttribute("pointer-events", "none");
          hit.style.cursor = "crosshair";
        } else if (selectedTool === "eraser") {
          hit.setAttribute("pointer-events", "stroke");
          hit.style.cursor = ERASER_CURSOR_STYLE;
        } else {
          hit.setAttribute("pointer-events", "stroke");
          hit.style.cursor = "pointer";
        }
      });
    };

    // Force cursor on all text layer elements
    const updateTextLayerCursors = () => {
      const textLayers = document.querySelectorAll<HTMLElement>(".rpv-core__text-layer");
      const cursor = selectedTool === "eraser" ? ERASER_CURSOR_STYLE : selectedTool === "draw" ? "crosshair" : "";

      textLayers.forEach((layer) => {
        if (selectedTool === "draw" || selectedTool === "eraser") {
          layer.style.cursor = cursor;
          // Also set cursor on all text spans
          const spans = layer.querySelectorAll<HTMLElement>("span");
          spans.forEach((span) => {
            span.style.cursor = cursor;
          });
        } else {
          layer.style.cursor = "";
          const spans = layer.querySelectorAll<HTMLElement>("span");
          spans.forEach((span) => {
            span.style.cursor = "";
          });
        }
      });
    };

    // toggle sk-no-select for draw/eraser
    if (selectedTool === "draw" || selectedTool === "eraser") {
      viewerContainer.classList.add("sk-no-select");
    } else {
      viewerContainer.classList.remove("sk-no-select");
    }

    // toggle sk-erasing class for eraser mode
    if (selectedTool === "eraser") {
      viewerContainer.classList.add("sk-erasing");
      viewerContainer.classList.remove("sk-drawing");
    } else if (selectedTool === "draw") {
      viewerContainer.classList.add("sk-drawing");
      viewerContainer.classList.remove("sk-erasing");
    } else {
      viewerContainer.classList.remove("sk-erasing");
      viewerContainer.classList.remove("sk-drawing");
    }

    // Update hit areas whenever tool changes
    updateDrawingHitAreas();
    updateTextLayerCursors();

    // Watch for new text layers being added (on scroll/zoom) and update their cursors
    let cursorObserver: MutationObserver | null = null;
    if (selectedTool === "draw" || selectedTool === "eraser") {
      cursorObserver = new MutationObserver(() => {
        updateTextLayerCursors();
      });
      cursorObserver.observe(viewerContainer, {
        childList: true,
        subtree: true,
      });
    }

    if (selectedTool === "draw" || selectedTool === "eraser") {
      (viewerContainer as HTMLElement).style.userSelect = "none";
      (viewerContainer as HTMLElement).style.webkitUserSelect = "none";
      (viewerContainer as HTMLElement).style.cursor =
        selectedTool === "eraser"
          ? ERASER_CURSOR_STYLE
          : "crosshair";
    } else {
      (viewerContainer as HTMLElement).style.userSelect = "auto";
      (viewerContainer as HTMLElement).style.webkitUserSelect = "auto";
      (viewerContainer as HTMLElement).style.cursor = "";
    }

    return () => {
      if (cursorObserver) {
        cursorObserver.disconnect();
      }
    };
  }, [selectedTool]);

  // ---------- Render single annotation ----------
  const renderAnnotation = (textLayer: HTMLElement, annotation: Annotation) => {
    if (!textLayer) return;

    const pageRect = textLayer.getBoundingClientRect();
    const pageWidth = pageRect.width;
    const pageHeight = pageRect.height;
    if (!pageWidth || !pageHeight) return;

    // Determine if user can delete this annotation
    // Owners can delete anyone's annotations
    // Commenters can only delete their own annotations
    const isOwner = doc?.my_role === "owner";
    const isAnnotationOwner =
      currentUser && annotation.user.id === currentUser.id;
    const canDelete = !!(isOwner || isAnnotationOwner);

    // === DRAWING ================================================================
    if (annotation.type === "draw") {
      renderDrawingAnnotation({
        annotation,
        textLayer,
        pageWidth,
        pageHeight,
        selectedToolRef,
        hoveringOverlayRef,
        suppressRenderUntil,
        getUserInfo: (ann) => getUserInfo(ann, currentUser?.id),
        formatTimeAgo,
        removeOverlaysInstant,
        deleteAnnotation,
        scheduleRender,
        canDelete,
      });
      return;
    }

    // === HIGHLIGHT / NOTE =======================================================
    renderHighlightNoteAnnotation({
      annotation,
      textLayer,
      pageWidth,
      pageHeight,
      selectedTool,
      selectedToolRef,
      hoveringOverlayRef,
      suppressRenderUntil,
      getUserInfo: (ann) => getUserInfo(ann, currentUser?.id),
      formatTimeAgo,
      deleteAnnotation,
      scheduleRender,
      setActiveNote,
      canDelete,
    });
  };

  // Handle text selection for highlight and note (mouse + touch via Pointer Events)
  useEffect(() => {
    if (selectedTool !== "highlight" && selectedTool !== "note") return;

    const handlePointerUp = (e: PointerEvent) => {
      if (!e.isPrimary) return;
      // For mouse, only left button
      if (e.pointerType === "mouse" && e.button !== 0) return;

      const pointerType = e.pointerType;

      // Let the browser finish updating the selection first
      setTimeout(() => {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed) return;

        const selectedText = selection.toString().trim();
        if (!selectedText) return;

        const range = selection.getRangeAt(0);
        let element = range.commonAncestorContainer as HTMLElement;

        // Find the text layer
        while (element && element !== document.body) {
          if (
            element.classList &&
            element.classList.contains("rpv-core__text-layer")
          ) {
            break;
          }
          element = element.parentElement as HTMLElement;
        }
        if (!element || !element.classList.contains("rpv-core__text-layer"))
          return;

        // Find page index from data-testid
        let pageContainer = element.parentElement;
        while (pageContainer && !pageContainer.hasAttribute("data-testid")) {
          pageContainer = pageContainer.parentElement;
        }

        let pageIndex = 0;
        if (pageContainer) {
          const testId = pageContainer.getAttribute("data-testid") || "";
          const match = testId.match(/core__page-layer-(\d+)/);
          if (match) pageIndex = parseInt(match[1], 10);
        }

        const pageRect = element.getBoundingClientRect();
        const rangeRect = range.getBoundingClientRect();

        // Multi-line support
        const clientRects = Array.from(range.getClientRects());
        const rawRects = clientRects.map((rect) => ({
          x: rect.left - pageRect.left,
          y: rect.top - pageRect.top,
          width: rect.width,
          height: rect.height,
        }));

        const rects = mergeRectsOnSameLine(rawRects);

        const selData: SelectionData = {
          text: selectedText,
          pageIndex,
          rects: clientRects,
          boundingRect: rangeRect,
        };

        // Always store the latest selection
        setSelectionData(selData);

        const isMouse = pointerType === "mouse";

        if (isMouse) {
          // 🔵 DESKTOP: keep old behavior – apply immediately
          if (selectedTool === "highlight") {
            const isSubset = isSubsetOfExistingHighlight(pageIndex, rects);

            if (!isSubset) {
              const position = {
                x: rangeRect.left - pageRect.left,
                y: rangeRect.top - pageRect.top,
                width: rangeRect.width,
                height: rangeRect.height,
                pageWidth: pageRect.width,
                pageHeight: pageRect.height,
                rects,
              };

              addAnnotation({
                document: Number(id),
                page_index: pageIndex,
                type: "highlight",
                text: selectedText,
                position,
                color: "#FFD700",
              }).then(() => scheduleRender());
            } else {
              console.log(
                "Selection is already highlighted (subset), skipping"
              );
            }

            selection.removeAllRanges();
            // keep tool active
          } else if (selectedTool === "note") {
            // Store selection data and position for note
            const position = {
              x: rangeRect.left - pageRect.left,
              y: rangeRect.top - pageRect.top,
              width: rangeRect.width,
              height: rangeRect.height,
              pageWidth: pageRect.width,
              pageHeight: pageRect.height,
              rects,
            };

            const selectionData: SelectionData = {
              text: selectedText,
              pageIndex,
              rects: clientRects,
              boundingRect: rangeRect,
            };

            noteTargetRef.current = {
              selection: selectionData,
              position,
            };

            setShowNoteDialog(true);
          }
        } else {
          // 🔶 MOBILE (touch/pen):
          // Just store selection; user will tap ✅ to confirm.
          // Don't clear the selection or open dialogs here.
        }
      }, 10);
    };

    document.addEventListener("pointerup", handlePointerUp);
    return () => {
      document.removeEventListener("pointerup", handlePointerUp);
    };
  }, [selectedTool, id, addAnnotation, setSelectedTool]);

  // Handle text selection when NO tool is active - show context menu
  useEffect(() => {
    if (selectedTool !== null) return; // Only when no tool is selected

    const handlePointerUp = (e: PointerEvent) => {
      if (!e.isPrimary) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;

      setTimeout(() => {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed) {
          // Close menu if selection is cleared
          setSelectionMenuPosition(null);
          return;
        }

        const text = selection.toString().trim();
        if (!text) {
          setSelectionMenuPosition(null);
          return;
        }

        // Check if selection is within PDF viewer (text layer)
        const range = selection.getRangeAt(0);
        let element = range.commonAncestorContainer as HTMLElement;

        while (element && element !== document.body) {
          if (element.classList && element.classList.contains("rpv-core__text-layer")) {
            break;
          }
          element = element.parentElement as HTMLElement;
        }

        if (!element || !element.classList.contains("rpv-core__text-layer")) {
          setSelectionMenuPosition(null);
          return;
        }

        // Get position for menu
        const rangeRect = range.getBoundingClientRect();
        setSelectedText(text);
        setSelectionMenuPosition({
          x: rangeRect.left + rangeRect.width / 2,
          y: rangeRect.top,
        });
      }, 10);
    };

    document.addEventListener("pointerup", handlePointerUp);
    return () => {
      document.removeEventListener("pointerup", handlePointerUp);
    };
  }, [selectedTool]);

  // Apply current selection for highlight/note (used by mobile ✅)
  const handleConfirmSelection = () => {
    if (!selectionData || !selectedTool) return;

    const { pageIndex, rects, boundingRect, text } = selectionData;

    const textLayer = document.querySelector(
      `[data-testid="core__page-layer-${pageIndex}"] .rpv-core__text-layer`
    ) as HTMLElement | null;
    if (!textLayer) return;

    const pageRect = textLayer.getBoundingClientRect();
    const rangeRect = boundingRect;

    const rawRects = Array.from(rects).map((rect) => ({
      x: rect.left - pageRect.left,
      y: rect.top - pageRect.top,
      width: rect.width,
      height: rect.height,
    }));

    const mergedRects = mergeRectsOnSameLine(rawRects);

    // HIGHLIGHT: create immediately
    if (selectedTool === "highlight") {
      const isSubset = isSubsetOfExistingHighlight(pageIndex, mergedRects);

      if (!isSubset) {
        const position = {
          x: rangeRect.left - pageRect.left,
          y: rangeRect.top - pageRect.top,
          width: rangeRect.width,
          height: rangeRect.height,
          pageWidth: pageRect.width,
          pageHeight: pageRect.height,
          rects: mergedRects,
        };

        addAnnotation({
          document: Number(id),
          page_index: pageIndex,
          type: "highlight",
          text,
          position,
          color: "#FFD700",
        }).then(() => scheduleRender());
      }

      setSelectionData(null);
      window.getSelection()?.removeAllRanges();
      return;
    }

    // NOTE: compute once and store for later save
    if (selectedTool === "note") {
      const position = {
        x: rangeRect.left - pageRect.left,
        y: rangeRect.top - pageRect.top,
        width: rangeRect.width,
        height: rangeRect.height,
        pageWidth: pageRect.width,
        pageHeight: pageRect.height,
        rects: mergedRects,
      };

      noteTargetRef.current = {
        selection: selectionData,
        position,
      };

      setShowNoteDialog(true);
      return;
    }
  };

  // Handle drawing (mouse + touch via Pointer Events)
  useEffect(() => {
    if (selectedTool !== "draw") return;

    // Cache for getBoundingClientRect to avoid layout reflows
    let cachedRect: DOMRect | null = null;

    // RAF throttling for pointer move
    let rafId: number | null = null;
    let pendingPointerEvent: PointerEvent | null = null;

    const handlePointerDown = (e: PointerEvent) => {
      // Only primary pointer + left button
      if (!e.isPrimary || e.button !== 0) return;

      const target = e.target as HTMLElement;
      const textLayer = target.closest(".rpv-core__text-layer") as HTMLElement;
      if (!textLayer) return;

      // Prevent scrolling/selection/start-of-gesture
      e.preventDefault();

      // Pause MutationObserver during drawing to prevent re-renders
      if (mutationObserverRef.current) {
        mutationObserverRef.current.disconnect();
      }

      // Find page index
      let pageContainer = textLayer.parentElement;
      while (pageContainer && !pageContainer.hasAttribute("data-testid")) {
        pageContainer = pageContainer.parentElement;
      }

      let pageIndex = 0;
      if (pageContainer) {
        const testId = pageContainer.getAttribute("data-testid") || "";
        const match = testId.match(/core__page-layer-(\d+)/);
        if (match) pageIndex = parseInt(match[1], 10);
      }

      // Cache rect for this stroke to avoid repeated getBoundingClientRect calls
      const rect = textLayer.getBoundingClientRect();
      cachedRect = rect;

      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      setIsDrawing(true);
      setDrawingPageIndex(pageIndex);
      drawingTextLayerRef.current = textLayer;
      currentDrawingPathRef.current = [{ x, y }];
      pathDataRef.current = `M ${x} ${y}`;

      // Create preview SVG once
      if (pageContainer) {
        const svg = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "svg"
        );
        svg.id = "drawing-preview";
        svg.style.position = "absolute";
        svg.style.left = "0";
        svg.style.top = "0";
        svg.style.width = "100%";
        svg.style.height = "100%";
        svg.style.pointerEvents = "none";
        svg.style.zIndex = "40";

        const path = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "path"
        );
        path.setAttribute("d", pathDataRef.current);
        path.setAttribute("stroke", drawingColor);
        path.setAttribute("stroke-opacity", "1");
        path.setAttribute("stroke-width", String(drawingThickness));
        path.setAttribute("fill", "none");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");

        svg.appendChild(path);
        pageContainer.appendChild(svg);
        previewSvgRef.current = svg;
      }
    };

    const processPointerMove = (e: PointerEvent) => {
      if (!isDrawing || !drawingTextLayerRef.current) return;

      // Use cached rect to avoid expensive getBoundingClientRect calls
      const rect = cachedRect || drawingTextLayerRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      // Update path incrementally (no React state update!)
      currentDrawingPathRef.current.push({ x, y });
      pathDataRef.current += ` L ${x} ${y}`;

      // Update existing preview SVG path (reuse, don't recreate)
      if (previewSvgRef.current) {
        const path = previewSvgRef.current.querySelector("path");
        if (path) {
          path.setAttribute("d", pathDataRef.current);
        }
      }

      rafId = null;
      pendingPointerEvent = null;
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!isDrawing || !drawingTextLayerRef.current) return;
      if (!e.isPrimary) return;

      e.preventDefault();

      // Store pending event and schedule RAF if not already scheduled
      pendingPointerEvent = e;
      if (rafId === null) {
        rafId = requestAnimationFrame(() => {
          if (pendingPointerEvent) {
            processPointerMove(pendingPointerEvent);
          }
        });
      }
    };

    const finishStroke = () => {
      // Cancel any pending RAF
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      pendingPointerEvent = null;

      if (
        !isDrawing ||
        currentDrawingPathRef.current.length < 2 ||
        drawingPageIndex === null ||
        !drawingTextLayerRef.current
      ) {
        setIsDrawing(false);
        currentDrawingPathRef.current = [];
        pathDataRef.current = "";
        setDrawingPageIndex(null);
        const pageContainer = drawingTextLayerRef.current?.parentElement;
        const preview = pageContainer?.querySelector("#drawing-preview");
        if (preview) preview.remove();
        drawingTextLayerRef.current = null;
        previewSvgRef.current = null;
        cachedRect = null;
        return;
      }

      const xs = currentDrawingPathRef.current.map((p) => p.x);
      const ys = currentDrawingPathRef.current.map((p) => p.y);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const maxX = Math.max(...xs);
      const maxY = Math.max(...ys);

      // Use cached rect here too
      const layerRect = cachedRect || drawingTextLayerRef.current.getBoundingClientRect();
      const position = {
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY,
        pageWidth: layerRect.width,
        pageHeight: layerRect.height,
      };

      const pageContainerRef = drawingTextLayerRef.current.parentElement;

      // Save annotation, then let overlays render, then drop preview
      addAnnotation({
        document: Number(id),
        page_index: drawingPageIndex,
        type: "draw",
        text: "Drawing",
        position,
        color: drawingColor,
        stroke_width: drawingThickness,
        drawing_path: currentDrawingPathRef.current,
      }).then(() => {
        scheduleRender();
        const preview = pageContainerRef?.querySelector("#drawing-preview");
        if (preview) preview.remove();
      });

      setIsDrawing(false);
      currentDrawingPathRef.current = [];
      pathDataRef.current = "";
      setDrawingPageIndex(null);
      drawingTextLayerRef.current = null;
      previewSvgRef.current = null;
      cachedRect = null;

      // Resume MutationObserver after drawing completes
      if (mutationObserverRef.current) {
        const viewer =
          (document.querySelector(".rpv-core__inner-pages") as HTMLElement) ||
          (document.querySelector(".rpv-core__viewer") as HTMLElement);
        if (viewer) {
          mutationObserverRef.current.observe(viewer, {
            childList: true,
            subtree: true,
          });
        }
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (!e.isPrimary) return;
      finishStroke();
    };

    // Invalidate cache on window resize
    const handleResize = () => {
      cachedRect = null;
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("pointermove", handlePointerMove);
    document.addEventListener("pointerup", handlePointerUp);
    document.addEventListener("pointercancel", handlePointerUp);
    window.addEventListener("resize", handleResize);

    return () => {
      // Clean up RAF on unmount
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup", handlePointerUp);
      document.removeEventListener("pointercancel", handlePointerUp);
      window.removeEventListener("resize", handleResize);
    };
  }, [
    selectedTool,
    isDrawing,
    drawingPageIndex,
    drawingColor,
    drawingThickness,
    id,
    addAnnotation,
  ]);

  // When Draw tool is active, prevent touch scrolling on the PDF surface (mobile)
  useEffect(() => {
    const viewerInner =
      (document.querySelector(
        ".rpv-core__inner-pages"
      ) as HTMLElement | null) ||
      (document.querySelector(".rpv-core__viewer") as HTMLElement | null);

    const html = document.documentElement;
    const body = document.body;

    // All page/text layers where the pointer actually starts
    const layers = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".rpv-core__page-layer, .rpv-core__text-layer"
      )
    );

    if (selectedTool === "draw") {
      // 1) Lock the PDF surface
      if (viewerInner) {
        viewerInner.style.touchAction = "none";
      }
      layers.forEach((el) => {
        el.style.touchAction = "none";
      });

      // 2) Also strongly discourage page scroll / overscroll
      html.style.touchAction = "none";
      body.style.touchAction = "none";
      body.style.overscrollBehavior = "contain";
    } else {
      // Restore defaults
      if (viewerInner) {
        viewerInner.style.touchAction = "";
      }
      layers.forEach((el) => {
        el.style.touchAction = "";
      });

      html.style.touchAction = "";
      body.style.touchAction = "";
      body.style.overscrollBehavior = "";
      body.style.overflow = "";
    }
  }, [selectedTool]);

  // Robust eraser hit-testing with drag-to-erase support
  useEffect(() => {
    if (selectedTool !== "eraser") return;
    const viewer = document.querySelector(".rpv-core__viewer");
    if (!viewer) return;

    let isErasing = false;
    const recentlyDeleted = new Set<string>(); // Track recently deleted to avoid duplicates

    // Cache for eraser to avoid repeated getBoundingClientRect calls
    const rectCache = new Map<HTMLElement, DOMRect>();

    // RAF throttling for pointer move - prevents 90% of unnecessary calculations
    let eraseRafId: number | null = null;
    let pendingEraseEvent: PointerEvent | null = null;

    const pointToSegmentDist = (
      px: number,
      py: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number
    ) => {
      const dx = x2 - x1;
      const dy = y2 - y1;
      if (dx === 0 && dy === 0) return Math.hypot(px - x1, py - y1);
      const t = ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy);
      const tt = Math.max(0, Math.min(1, t));
      const cx = x1 + dx * tt;
      const cy = y1 + dy * tt;
      return Math.hypot(px - cx, py - cy);
    };

    // Helper to check if user can delete annotation
    const canDeleteAnnotation = (ann: any) => {
      const isOwner = doc?.my_role === "owner";
      const isAnnotationOwner = currentUser && ann.user.id === currentUser.id;
      return !!(isOwner || isAnnotationOwner);
    };

    const tryEraseAtPoint = (e: PointerEvent) => {
      const el = document.elementFromPoint(
        e.clientX,
        e.clientY
      ) as HTMLElement | null;
      if (!el) return;

      const textLayer = el.closest(
        ".rpv-core__text-layer"
      ) as HTMLElement | null;
      if (!textLayer) return;

      let pageContainer = textLayer.parentElement;
      while (pageContainer && !pageContainer.hasAttribute("data-testid")) {
        pageContainer = pageContainer.parentElement;
      }
      if (!pageContainer) return;
      const testId = pageContainer.getAttribute("data-testid") || "";
      const match = testId.match(/core__page-layer-(\d+)/);
      if (!match) return;
      const pageIndex = parseInt(match[1]);

      // Use cached rect to avoid expensive getBoundingClientRect calls
      let layerRect = rectCache.get(textLayer);
      if (!layerRect) {
        layerRect = textLayer.getBoundingClientRect();
        rectCache.set(textLayer, layerRect);
      }

      const px = e.clientX - layerRect.left;
      const py = e.clientY - layerRect.top;

      // ✅ FIX: Always get fresh annotation list to avoid stale closure
      const anns = annRef.current;
      const THRESHOLD = 12; // px

      // ✅ NEW: Find ALL matching annotations, then pick the best one to delete
      const candidates: Array<{ annotation: any; distance: number; zIndex: number }> = [];

      // 1) Check drawings - with bounding box culling
      const pageDraws = anns.filter(
        (a) => a.type === "draw" && a.page_index === pageIndex && a.drawing_path
      );

      for (const ann of pageDraws) {
        if (recentlyDeleted.has(ann.id)) continue;

        const scaleX = layerRect.width / ann.position.pageWidth;
        const scaleY = layerRect.height / ann.position.pageHeight;

        // Bounding box culling - skip annotations far from cursor
        const bboxLeft = ann.position.x * scaleX;
        const bboxTop = ann.position.y * scaleY;
        const bboxRight = bboxLeft + ann.position.width * scaleX;
        const bboxBottom = bboxTop + ann.position.height * scaleY;

        if (
          px < bboxLeft - THRESHOLD ||
          px > bboxRight + THRESHOLD ||
          py < bboxTop - THRESHOLD ||
          py > bboxBottom + THRESHOLD
        ) {
          continue;
        }

        // Use cached scaled path
        const cacheKey = `${ann.id}_${scaleX.toFixed(3)}_${scaleY.toFixed(3)}`;
        let pts = scaledPathCache.current.get(cacheKey);

        if (!pts) {
          pts = ann.drawing_path!.map((p) => ({
            x: p.x * scaleX,
            y: p.y * scaleY,
          }));
          scaledPathCache.current.set(cacheKey, pts);
        }

        let minDist = Infinity;
        for (let i = 0; i < pts.length - 1; i++) {
          const d = pointToSegmentDist(
            px,
            py,
            pts[i].x,
            pts[i].y,
            pts[i + 1].x,
            pts[i + 1].y
          );
          if (d < minDist) minDist = d;
        }

        if (minDist <= THRESHOLD && canDeleteAnnotation(ann)) {
          // Drawings have z-index 30 (from DrawingAnnotation.tsx line 63)
          candidates.push({ annotation: ann, distance: minDist, zIndex: 30 });
        }
      }

      // 2) Check rectangles (highlight/note)
      const pageRects = anns.filter(
        (a) =>
          (a.type === "highlight" || a.type === "note") &&
          a.page_index === pageIndex
      );

      for (const ann of pageRects) {
        if (recentlyDeleted.has(ann.id)) continue;

        const scaleX = layerRect.width / ann.position.pageWidth;
        const scaleY = layerRect.height / ann.position.pageHeight;
        const left = ann.position.x * scaleX;
        const top = ann.position.y * scaleY;
        const width = ann.position.width * scaleX;
        const height = ann.position.height * scaleY;

        const MARGIN = 3;
        const inside =
          px >= left - MARGIN &&
          px <= left + width + MARGIN &&
          py >= top - MARGIN &&
          py <= top + height + MARGIN;

        if (inside && canDeleteAnnotation(ann)) {
          // Calculate distance from cursor to center of rectangle
          const centerX = left + width / 2;
          const centerY = top + height / 2;
          const distToCenter = Math.hypot(px - centerX, py - centerY);

          // Highlights/notes have z-index 20 (below drawings)
          candidates.push({ annotation: ann, distance: distToCenter, zIndex: 20 });
        }
      }

      // ✅ FIX: Delete the BEST candidate (highest z-index, then closest)
      if (candidates.length > 0) {
        // Sort by z-index (descending), then distance (ascending)
        candidates.sort((a, b) => {
          if (b.zIndex !== a.zIndex) return b.zIndex - a.zIndex; // Higher z-index first
          return a.distance - b.distance; // Then closer distance
        });

        const target = candidates[0].annotation;

        e.stopPropagation();
        e.preventDefault();
        recentlyDeleted.add(target.id);
        removeOverlaysInstant(target.id);
        hoveringOverlayRef.current = false;

        // Suppress re-renders during deletion to prevent ghost annotations
        suppressRenderUntil.current = Date.now() + 150;

        deleteAnnotation(target.id).finally(() => {
          suppressRenderUntil.current = 0;
          scheduleRender();
        });
        return;
      }
    };

    const handlePointerDown = (evt: Event) => {
      const e = evt as PointerEvent;
      if (e.button !== 0) return;
      isErasing = true;
      recentlyDeleted.clear(); // Clear tracking at start of new drag
      rectCache.clear(); // Clear cache at start of erase gesture

      // ✅ Suppress renders while actively erasing to prevent jank
      hoveringOverlayRef.current = true;

      tryEraseAtPoint(e);
    };

    const handlePointerMove = (evt: Event) => {
      if (!isErasing) return;
      const e = evt as PointerEvent;

      // Throttle using RAF - only process one erase per animation frame (60fps max)
      pendingEraseEvent = e;

      if (eraseRafId === null) {
        eraseRafId = requestAnimationFrame(() => {
          if (pendingEraseEvent) {
            tryEraseAtPoint(pendingEraseEvent);
          }
          eraseRafId = null;
          pendingEraseEvent = null;
        });
      }
    };

    const handlePointerUp = () => {
      isErasing = false;
      recentlyDeleted.clear(); // Clear tracking when drag ends
      rectCache.clear(); // Clear cache when drag ends

      // ✅ Re-enable renders after erasing completes
      hoveringOverlayRef.current = false;

      // Cancel any pending RAF
      if (eraseRafId !== null) {
        cancelAnimationFrame(eraseRafId);
        eraseRafId = null;
      }
      pendingEraseEvent = null;

      // ✅ Trigger final render to ensure state is synced with DOM
      setTimeout(() => {
        suppressRenderUntil.current = 0;
        scheduleRender();
      }, 50);
    };

    // Invalidate cache on window resize
    const handleResize = () => {
      rectCache.clear();
    };

    viewer.addEventListener("pointerdown", handlePointerDown, { capture: true });
    viewer.addEventListener("pointermove", handlePointerMove, { capture: true });
    viewer.addEventListener("pointerup", handlePointerUp, { capture: true });
    viewer.addEventListener("pointercancel", handlePointerUp, { capture: true });
    window.addEventListener("resize", handleResize);

    return () => {
      // Clean up RAF on unmount
      if (eraseRafId !== null) {
        cancelAnimationFrame(eraseRafId);
      }

      viewer.removeEventListener("pointerdown", handlePointerDown, { capture: true });
      viewer.removeEventListener("pointermove", handlePointerMove, { capture: true });
      viewer.removeEventListener("pointerup", handlePointerUp, { capture: true });
      viewer.removeEventListener("pointercancel", handlePointerUp, { capture: true });
      window.removeEventListener("resize", handleResize);
    };
  }, [selectedTool, deleteAnnotation]);

  // Context menu handlers (memoized to prevent recreation)
  const handleContextMenuHighlight = useCallback(() => {
    setSelectionMenuPosition(null);

    // Get current selection
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return;

    const range = selection.getRangeAt(0);
    let element = range.commonAncestorContainer as HTMLElement;

    // Find the text layer
    while (element && element !== document.body) {
      if (element.classList && element.classList.contains("rpv-core__text-layer")) {
        break;
      }
      element = element.parentElement as HTMLElement;
    }
    if (!element || !element.classList.contains("rpv-core__text-layer")) return;

    // Find page index
    let pageContainer = element.parentElement;
    while (pageContainer && !pageContainer.hasAttribute("data-testid")) {
      pageContainer = pageContainer.parentElement;
    }

    let pageIndex = 0;
    if (pageContainer) {
      const testId = pageContainer.getAttribute("data-testid") || "";
      const match = testId.match(/core__page-layer-(\d+)/);
      if (match) pageIndex = parseInt(match[1], 10);
    }

    const pageRect = element.getBoundingClientRect();
    const rangeRect = range.getBoundingClientRect();
    const clientRects = Array.from(range.getClientRects());

    const rawRects = clientRects.map((rect) => ({
      x: rect.left - pageRect.left,
      y: rect.top - pageRect.top,
      width: rect.width,
      height: rect.height,
    }));

    const rects = mergeRectsOnSameLine(rawRects);

    // Check if already highlighted
    const isSubset = isSubsetOfExistingHighlight(pageIndex, rects);
    if (!isSubset) {
      addAnnotation({
        document: Number(id),
        page_index: pageIndex,
        type: "highlight",
        text: selectedText,
        position: {
          x: rangeRect.left - pageRect.left,
          y: rangeRect.top - pageRect.top,
          width: rangeRect.width,
          height: rangeRect.height,
          pageWidth: pageRect.width,
          pageHeight: pageRect.height,
          rects,
        },
        color: "#FFD700",
      }).then(() => scheduleRender());
    }

    selection.removeAllRanges();
  }, [selectedText, id, addAnnotation, scheduleRender]);

  const handleContextMenuNote = useCallback(() => {
    setSelectionMenuPosition(null);

    // Get current selection
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return;

    const text = selection.toString().trim();
    const range = selection.getRangeAt(0);
    let element = range.commonAncestorContainer as HTMLElement;

    // Find the text layer
    while (element && element !== document.body) {
      if (element.classList && element.classList.contains("rpv-core__text-layer")) {
        break;
      }
      element = element.parentElement as HTMLElement;
    }
    if (!element || !element.classList.contains("rpv-core__text-layer")) return;

    // Find page index
    let pageContainer = element.parentElement;
    while (pageContainer && !pageContainer.hasAttribute("data-testid")) {
      pageContainer = pageContainer.parentElement;
    }

    let pageIndex = 0;
    if (pageContainer) {
      const testId = pageContainer.getAttribute("data-testid") || "";
      const match = testId.match(/core__page-layer-(\d+)/);
      if (match) pageIndex = parseInt(match[1], 10);
    }

    const pageRect = element.getBoundingClientRect();
    const rangeRect = range.getBoundingClientRect();
    const clientRects = Array.from(range.getClientRects());

    const rawRects = clientRects.map((rect) => ({
      x: rect.left - pageRect.left,
      y: rect.top - pageRect.top,
      width: rect.width,
      height: rect.height,
    }));

    const rects = mergeRectsOnSameLine(rawRects);

    const position = {
      x: rangeRect.left - pageRect.left,
      y: rangeRect.top - pageRect.top,
      width: rangeRect.width,
      height: rangeRect.height,
      pageWidth: pageRect.width,
      pageHeight: pageRect.height,
      rects,
    };

    // Store for note dialog
    noteTargetRef.current = {
      selection: { text, pageIndex, rects: clientRects, boundingRect: rangeRect },
      position,
    };

    setShowNoteDialog(true);
  }, []);

  const handleContextMenuAskPaperPal = useCallback(() => {
    setAiInitialQuery(`${selectedText}?`);
    setIsAIOpen(true);
    setSelectionMenuPosition(null);
    window.getSelection()?.removeAllRanges();
  }, [selectedText]);

  const handleSaveNote = useCallback((note: string) => {
    const target = noteTargetRef.current;
    if (!target) return;

    const { selection, position } = target;
    const { pageIndex, text } = selection;

    // Check for duplicate note on same text
    const duplicate = findDuplicateAnnotation(pageIndex, text, "note");

    if (duplicate) {
      updateAnnotation(duplicate.id, { note }).then(() => scheduleRender());
      console.log("Updated existing note for the same text");
    } else {
      addAnnotation({
        document: Number(id),
        page_index: pageIndex,
        type: "note",
        text,
        note,
        position, // use precomputed, stable position
        color: "#4A90E2",
      }).then(() => scheduleRender());
    }

    // Clean up after save
    setShowNoteDialog(false);
    setSelectionData(null);
    noteTargetRef.current = null;
    setSelectedTool(null);
    window.getSelection()?.removeAllRanges();
  }, [id, updateAnnotation, addAnnotation, scheduleRender]);

  // Export handlers (memoized)
  const handleExportClick = useCallback(() => {
    setShowExportModal(true);
  }, []);

  const handleExport = useCallback(async (options: ExportOptions) => {
    if (!doc) return;

    try {
      const taskId = await exportDocument(doc.id, options);

      // Add new export to the list
      const newExport: ExportItem = {
        id: taskId,
        documentTitle: doc.title,
        status: 'pending',
        progress: 0,
        startedAt: new Date(),
      };

      setExports(prev => [...prev, newExport]);
      setShowExportModal(false);
      setShowExportProgress(true);
    } catch (error) {
      console.error('Failed to start export:', error);
      // Error is already handled by the hook
    }
  }, [doc, exportDocument]);

  const handleRemoveExport = useCallback(async (id: string) => {
    // Remove from UI
    setExports(prev => prev.filter(e => e.id !== id));

    // Delete file from storage
    try {
      await deleteExport(id);
    } catch (error) {
      console.error('Failed to delete export:', error);
    }
  }, []);

  const handleCancelExport = useCallback(async (id: string) => {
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
  }, []);

  const handleCloseExportProgress = useCallback(() => {
    setShowExportProgress(false);
  }, []);

  const handleToggleExportProgress = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setShowExportProgress(prev => !prev);
  }, []);

  // Poll export statuses (optimized with longer interval and batching)
  useEffect(() => {
    const activeExports = exports.filter(e =>
      e.status !== 'completed' && e.status !== 'failed'
    );

    if (activeExports.length === 0) return;

    const pollInterval = setInterval(async () => {
      // Batch all status checks to avoid multiple state updates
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
    }, 3000); // Increased from 2s to 3s to reduce load

    return () => clearInterval(pollInterval);
  }, [exports, checkExportStatus]);

  if (!doc) return <div className="p-3">Loading…</div>;

  const panelWidth = 420;
  const isPanelOpen = isChatOpen || isAIOpen;

  return (
    <div className="d-flex flex-column h-100" style={{ overflow: 'hidden' }}>
      <style>{`
        /* Unified tooltip styles */
        ${getTooltipStyles()}

        /* Hide our SKIDE mini tooltips while a tool is active (except eraser) */
        [data-sk-tools-active="1"] .sk-tip[data-tooltip]::after,
        [data-sk-tools-active="1"] .sk-tip[data-tooltip]::before {
          display: none !important;
        }
        [data-sk-tools-active="1"] .sk-mini-tip {
          display: none !important;
        }

        @media (max-width: 768px) {
          /* === 1) Hide left PDF sidebar on mobile === */
          [data-testid="default-layout__sidebar"],
          [data-testid="default-layout__sidebar"] * {
            display: none !important;
          }

          .rpv-default-layout__main {
            width: 100% !important;
            flex: 1 1 auto !important;
          }

          /* === 2) Kill PDF viewer tooltips on mobile (Zoom in/out etc.) === */
          .rpv-core__tooltip-body,
          .rpv-core__tooltip-body * {
            display: none !important;
            pointer-events: none !important;
          }

          /* === 3) Hint browser to treat taps as clicks (no double-tap weirdness) === */
          .rpv-default-layout__toolbar button,
          .rpv-core__toolbar button,
          .rpv-core__dropdown button,
          .rpv-core__menu-item {
            touch-action: manipulation !important;
            pointer-events: auto !important;
          }

          /* Disable hover/focus tooltip delays on mobile */
          .rpv-core__tooltip,
          .rpv-core__tooltip-body,
          .rpv-core__tooltip-arrow {
            pointer-events: none !important;
          }

          /* Force dropdowns (like zoom options) to open with one tap */
          .rpv-core__dropdown[aria-expanded="false"] button:active,
          .rpv-core__dropdown[aria-expanded="false"] button:focus {
            pointer-events: auto !important;
          }

          /* Optional: prevent accidental zoom gestures (pinch) while using toolbar */
          .rpv-default-layout__toolbar {
            touch-action: pan-y !important;
          }

          /* === Custom mobile toolbar tweaks === */

          /* Center zoom group */
          .sk-mobile-zoom-group {
            margin-left: auto;
            margin-right: auto;
          }

          /* Compact page count */
          .sk-page-nav .rpv-core__textbox {
            width: 28px !important;
            font-size: 0.75rem !important;
            padding: 0 !important;
            text-align: center !important;
          }

          .sk-page-nav span,
          .sk-page-nav div {
            font-size: 0.75rem;
          }

          /* Mobile zoom buttons */
          .sk-mobile-zoom-btn {
            box-shadow: none !important;
            -webkit-tap-highlight-color: transparent;
            touch-action: manipulation;
          }

          .sk-mobile-zoom-btn:active {
            transform: scale(0.94);
          }

          /* Zoom dropdown pill */
          .sk-mobile-zoom-select .rpv-core__minimal-button {
            border-radius: 10px !important;
            height: 32px !important;
            padding: 0 8px !important;
            font-size: 0.85rem !important;
          }
        }
      `}</style>

      <div
        className="border-bottom d-flex align-items-center justify-content-between px-3 py-2"
        style={{
          backgroundColor: "#f8f9fa",
          paddingTop: isMobile ? "calc(0.5rem + env(safe-area-inset-top))" : "0.5rem",
          ...(isMobile ? {
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            zIndex: 1040,
            transform: isHeaderVisible ? 'translateY(0)' : 'translateY(calc(-100% - env(safe-area-inset-top)))',
            transition: 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.08)',
          } : {})
        }}
      >
        <div className="d-flex align-items-center flex-grow-1 overflow-hidden gap-3">
          <button
            className="btn btn-sm btn-light border-0 d-flex align-items-center justify-content-center p-2 flex-shrink-0"
            onClick={() => {
              console.log(
                "[ViewerPage] Back button clicked. fromFolderId:",
                fromFolderId,
                "fromViewMode:",
                fromViewMode
              );

              const fallback = (doc as any)?.folder ?? null;
              const folderId =
                typeof fromFolderId !== "undefined" ? fromFolderId : fallback;

              const to =
                folderId === null || typeof folderId === "undefined"
                  ? "/library"
                  : `/library/f/${folderId}`;

              nav(to, { state: { viewMode: fromViewMode } });
            }}
            style={{
              width: isMobile ? "44px" : "32px",
              height: isMobile ? "44px" : "32px",
              borderRadius: "6px"
            }}
            title="Back to library"
          >
            <ArrowLeft size={18} />
          </button>

          {/* Title + avatars in one row */}
          <div
            className="d-flex align-items-center gap-2 text-truncate"
            style={{ minWidth: 0 }}
          >
            <FileText size={isMobile ? 18 : 20} className="text-muted flex-shrink-0" />
            <strong
              className="mb-0 text-truncate"
              style={{ fontSize: isMobile ? "0.9rem" : "1rem" }}
            >
              {doc.extracted_title || doc.title}
            </strong>

            {/* Avatars sit right after title */}
            <div className="ms-1 flex-shrink-0">
              <CollaboratorAvatars
                collaborators={collaborators}
                onClick={() => setShowShareModal(true)}
                maxVisible={isMobile ? 2 : 3}
              />
            </div>
          </div>
        </div>

        <div className="d-flex align-items-center gap-2 flex-shrink-0">
          <span
            className={`badge bg-secondary text-white px-2 py-1 ${isMobile ? "d-none d-sm-inline-block" : ""}`}
            style={{ fontSize: "0.75rem", fontWeight: "500" }}
          >
            {doc.mime === "application/pdf"
              ? "PDF"
              : doc.mime.split("/")[1]?.toUpperCase() || doc.mime}
          </span>
        </div>
      </div>

      <div className="d-flex flex-fill position-relative" style={{ minHeight: 0, overflow: 'hidden' }}>
        {/* Main PDF Viewer Container */}
        <div
          className="flex-fill position-relative"
          style={{
            minHeight: 0,
            marginRight: isPanelOpen ? `${panelWidth}px` : '0',
            transition: 'margin-right 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
          }}
        >
          {/* Transform wrapper - GPU accelerated, no reflow */}
          <div
            style={{
              height: '100%',
              position: 'relative',
              transform: isMobile && isHeaderVisible
                ? 'translateY(calc(60px + env(safe-area-inset-top)))'
                : 'translateY(0)',
              transition: 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
              willChange: 'transform',
            }}
          >
            <div
              style={{
                height: '100%',
                position: 'relative',
                cursor: "default",
              }}
            >
              <Worker workerUrl={pdfWorkerUrl}>
                <Viewer
                  fileUrl={doc.file}
                  // CVE-2024-4367: pdfjs-dist 3.x can run JS from a crafted PDF font
                  // when eval is enabled. Never remove this or set it back to true.
                  transformGetDocumentParams={(options) =>
                    Object.assign(options, { isEvalSupported: false })
                  }
                  plugins={[layoutPluginInstance]}
                  defaultScale={
                    window.innerWidth < 768
                      ? SpecialZoomLevel.PageFit // fills width on mobile
                      : 1.5 // 150% zoom on desktop
                  }
                  onDocumentLoad={() => {
                    setPdfLoaded(true);
                    setTimeout(scheduleRender, 0);
                  }}
                  onZoom={() => {
                    scaledPathCache.current.clear(); // Clear cache on zoom
                    scheduleAfterLayout(3, 100);
                  }}
                  onPageChange={() => scheduleAfterLayout(2, 80)}
                />
              </Worker>
            </div>
          </div>
        </div>

        {/* Side Panel Container */}
        <div
          style={{
            position: 'fixed',
            right: isPanelOpen ? 0 : `-${panelWidth}px`,
            top: 0,
            bottom: 0,
            width: `${panelWidth}px`,
            zIndex: 1050,
            transition: 'right 0.3s ease-in-out',
            pointerEvents: isPanelOpen ? 'auto' : 'none',
          }}
        >
          {/* Chat Panel */}
          {doc && (
            <ChatPanel
              documentId={Number(id)}
              isOpen={isChatOpen}
              onClose={() => setIsChatOpen(false)}
              onPageClick={(pageNumber) => {
                console.log('Navigate to page:', pageNumber);
              }}
              collaborators={collaborators.map(c => c.user)}
              isOwner={doc.my_role === 'owner'}
            />
          )}

          {/* AI Panel */}
          {doc && (
            <AIPanel
              documentId={Number(id)}
              currentPage={currentPage}
              isOpen={isAIOpen}
              onClose={() => setIsAIOpen(false)}
              onPageClick={(pageNumber) => {
                console.log('Navigate to page:', pageNumber);
                setCurrentPage(pageNumber);
              }}
              initialQuery={aiInitialQuery}
              onQuerySet={() => setAiInitialQuery(undefined)}
            />
          )}
        </div>
      </div>

      {/* Text Selection Context Menu */}
      {selectionMenuPosition && (
        <TextSelectionMenu
          position={selectionMenuPosition}
          onHighlight={handleContextMenuHighlight}
          onNote={handleContextMenuNote}
          onAskPaperPal={handleContextMenuAskPaperPal}
          onClose={() => {
            setSelectionMenuPosition(null);
            // Don't clear selection - let user keep it
          }}
          canAnnotate={canAnnotate}
        />
      )}

      {isMobile && (
        <>
          {/* Mobile confirm button for highlight/note */}
          {selectionData && (selectedTool === 'highlight' || selectedTool === 'note') && (
            <MobileConfirmButton
              onConfirm={handleConfirmSelection}
              toolType={selectedTool}
            />
          )}

          <MobileBottomNav
            onChatClick={() => {
              setIsChatOpen(!isChatOpen);
              if (!isChatOpen) setIsAIOpen(false);
            }}
            onAIClick={() => {
              setIsAIOpen(!isAIOpen);
              if (!isAIOpen) setIsChatOpen(false);
            }}
            onExportClick={handleExportClick}
            onCiteClick={() => setShowCitationsModal(true)}
            onAnnotateClick={() => setShowMobileAnnotationSheet(true)}
            isChatActive={isChatOpen}
            isAIActive={isAIOpen}
            hasActiveExport={exports.length > 0}
            isVisible={isBottomNavVisible}
            selectedTool={selectedTool}
            onDeselectTool={() => setSelectedTool(null)}
          />

          <MobileAnnotationSheet
            isOpen={showMobileAnnotationSheet}
            onClose={() => setShowMobileAnnotationSheet(false)}
            selectedTool={selectedTool}
            onSelectTool={setSelectedTool}
            onOpenDrawingPicker={() => setShowDrawingPicker(true)}
          />
        </>
      )}

      {showNoteDialog && noteSelected && (
        <NoteDialog
          selectedText={noteSelected.text}
          onSave={handleSaveNote}
          onClose={() => {
            setShowNoteDialog(false);
            setSelectionData(null);
            noteTargetRef.current = null;
            setSelectedTool(null);
            window.getSelection()?.removeAllRanges();
          }}
        />
      )}

      {activeNote && (
        <ActiveNoteModal
          activeNote={activeNote}
          isEditingNote={isEditingNote}
          editedNoteText={editedNoteText}
          onClose={() => {
            setActiveNote(null);
            setIsEditingNote(false);
          }}
          onEditTextChange={setEditedNoteText}
          onStartEdit={() => {
            setEditedNoteText(activeNote.note || "");
            setIsEditingNote(true);
          }}
          onCancelEdit={() => setIsEditingNote(false)}
          onUpdate={() => {
            updateAnnotation(activeNote.id, {
              note: editedNoteText,
            }).then(() => {
              scheduleRender();
              setIsEditingNote(false);
              setActiveNote(null);
            });
          }}
          onDelete={() => {
            deleteAnnotation(activeNote.id).then(() => scheduleRender());
            setActiveNote(null);
          }}
        />
      )}

      {showDrawingPicker && (
        <DrawingPicker
          color={drawingColor}
          thickness={drawingThickness}
          onColorChange={setDrawingColor}
          onThicknessChange={setDrawingThickness}
          onClose={() => setShowDrawingPicker(false)}
          anchorEl={drawButtonRef.current}
        />
      )}

      {showShareModal && (
        <ShareModal
          kind="document"
          targetId={Number(id)}
          targetName={doc.extracted_title || doc.title}
          isOpen={showShareModal}
          onClose={() => setShowShareModal(false)}
          readOnly={doc?.my_role !== "owner"} // Only owners can modify shares
          onSharesChange={() => {
            // Reload collaborators when shares change
            (async () => {
              try {
                const shares = await listDocumentShares(Number(id));
                const collabList: CollaboratorInfo[] = [];

                const isOwner = doc.my_role === "owner";

                if (doc.owner && isOwner) {
                  collabList.push({
                    user: {
                      id: currentUser?.id || 0,
                      username: currentUser?.username || doc.owner,
                      first_name: currentUser?.first_name,
                      last_name: currentUser?.last_name,
                      email: currentUser?.email,
                    },
                    role: "owner",
                  });
                } else if (doc.owner && !isOwner) {
                  collabList.push({
                    user: {
                      id: 0,
                      username: doc.owner,
                      first_name: undefined,
                      last_name: undefined,
                      email: undefined,
                    },
                    role: "owner",
                  });
                }

                shares.forEach((share: ShareRow) => {
                  collabList.push({
                    user: share.user,
                    role: share.role,
                  });
                });

                setCollaborators(collabList);
              } catch (error) {
                console.error("Failed to reload collaborators:", error);
              }
            })();
          }}
        />
      )}

      {showExportModal && (
        <ExportOptionsModal
          documentTitle={doc.title}
          annotationCount={annotations.length}
          onClose={() => setShowExportModal(false)}
          onExport={handleExport}
        />
      )}

      {showCitationsModal && (
        <CitationsModal
          isOpen={showCitationsModal}
          onClose={() => setShowCitationsModal(false)}
          document={doc}
        />
      )}

      {exports.length > 0 && showExportProgress && (
        <ExportProgressPanel
          exports={exports}
          onRemove={handleRemoveExport}
          onCancel={handleCancelExport}
          onDownload={downloadExport}
          onClose={handleCloseExportProgress}
          anchorRef={exportButtonRef}
        />
      )}
    </div>
  );
}
