export type GuideTrackId = "demo" | "new-user-library" | "new-user-viewer";

export const TRACK_STEP_IDS: Record<GuideTrackId, readonly string[]> = {
  demo: [
    "demo-1-archive",
    "demo-2-search",
    "demo-3-open",
    "demo-4-ai",
    "demo-5-annotate",
    "demo-6-notes",
    "demo-7-comfort",
    "demo-8-done",
  ],
  "new-user-library": ["new-lib-1-upload", "new-lib-2-organize", "new-lib-3-search"],
  "new-user-viewer": [
    "new-viewer-1-annotate",
    "new-viewer-2-ai",
    "new-viewer-3-notes",
    "new-viewer-4-comfort",
  ],
};

export const TRACK_STEP_COUNTS: Record<GuideTrackId, number> = {
  demo: TRACK_STEP_IDS.demo.length,
  "new-user-library": TRACK_STEP_IDS["new-user-library"].length,
  "new-user-viewer": TRACK_STEP_IDS["new-user-viewer"].length,
};

/** 0-based step index where the Demo track transitions from Library (0..2) to Viewer (3..7). */
export const DEMO_VIEWER_START_STEP = 3;

export type GuideScope = "library" | "viewer";

export interface GuideEventMap {
  "inspector-opened": undefined;
  "search-submitted": { query?: string; semantic?: boolean } | undefined;
  "document-opened": { docId: number; title?: string };
  "citation-clicked": { index?: number; page?: number } | undefined;
  "annotation-created": { kind?: string } | undefined;
  "panel-switched": { tab: string };
  "panel-closed": undefined;
  "quote-jumped": { page?: number } | undefined;
  "theme-changed": { theme: string };
  "focus-mode-entered": undefined;
  "export-opened": undefined;
  "upload-started": undefined;
  "new-folder-opened": undefined;
  "sidebar-navigated": { pathname: string };
  "ai-input-engaged": undefined;
  "note-edited": undefined;
  "offscript-action": { source: string };
}

export type GuideEventName = keyof GuideEventMap;

export type GuideEventListener = <K extends GuideEventName>(
  event: K,
  payload: GuideEventMap[K],
) => void;

export interface GuidePauseNotice {
  id: number;
  reason: "auto" | "manual";
  resumeTrack: GuideTrackId;
  resumeStepIndex: number;
  /** Route pathname where this notice appeared; navigating elsewhere clears it immediately. */
  originPathname: string;
  /** True when the user jumped straight from Library Beat 1/2 into the Viewer. */
  crossedToViewer?: boolean;
}

export interface LibraryGuideActions {
  runDemoSearch: () => void;
  clearSearch: () => void;
  closeInspector: () => void;
  openFlagshipPaper: () => boolean;
}

export interface ViewerGuideActions {
  openPanel: (tab: "ai" | "notes" | "annotations" | "comments") => void;
  closePanel: () => void;
  getTheme: () => "light" | "sepia" | "dark";
  getAppTheme: () => "light" | "dark";
  setTheme: (theme: "light" | "sepia" | "dark") => void;
  getFocusMode: () => boolean;
  setFocusMode: (on: boolean) => void;
  openExportDialog: () => void;
  openFlagshipDemoPaper?: () => boolean;
}

export interface GuideActionsMap {
  library: LibraryGuideActions;
  viewer: ViewerGuideActions;
}

export interface GuideRuntimeInfo {
  libraryLoaded: boolean;
  libraryDocCount: number;
  libraryFolderCount: number;
  libraryHasContinueReading: boolean;
  librarySemanticShowing: boolean;
  librarySemanticLoading: boolean;
  librarySemanticError: string | null;
  librarySemanticSeq: number;
  librarySearchQuery: string;
  aiPaused: boolean;
  flagshipDocId: number | null;
  flagshipDocTitle: string | null;
  viewerDocId: number | null;
  viewerDocTitle: string | null;
  viewerDocFile: string | null;
  viewerProcessingStatus: string | null;
  viewerReady: boolean;
  viewerHasConversation: boolean | null;
  viewerNotesLoaded: boolean;
  /** A phone's panel sheet is open (it covers the page and dims everything else). */
  viewerPhoneSheetOpen: boolean;
  viewerTheme: "light" | "sepia" | "dark" | null;
  viewerFocusMode: boolean;
  viewerCanAnnotate: boolean;
}

export const INITIAL_RUNTIME_INFO: GuideRuntimeInfo = {
  libraryLoaded: false,
  libraryDocCount: 0,
  libraryFolderCount: 0,
  libraryHasContinueReading: false,
  librarySemanticShowing: false,
  librarySemanticLoading: false,
  librarySemanticError: null,
  librarySemanticSeq: 0,
  librarySearchQuery: "",
  aiPaused: false,
  flagshipDocId: null,
  flagshipDocTitle: null,
  viewerDocId: null,
  viewerDocTitle: null,
  viewerDocFile: null,
  viewerProcessingStatus: null,
  viewerReady: false,
  viewerHasConversation: null,
  viewerNotesLoaded: false,
  viewerPhoneSheetOpen: false,
  viewerTheme: null,
  viewerFocusMode: false,
  viewerCanAnnotate: true,
};

export interface RealUserGuideState {
  libraryDone: boolean;
  viewerDone: boolean;
  dismissed: boolean;
}

export interface DemoGuideState {
  active: boolean;
  stepIndex: number;
  completed: boolean;
  dismissed: boolean;
}

export type GuidePlacement = "bottom" | "top" | "left" | "right" | "auto";
