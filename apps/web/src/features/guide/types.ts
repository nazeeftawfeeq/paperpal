export type GuideTrackId = "demo" | "new-user-library" | "new-user-viewer";

export const TRACK_STEP_COUNTS: Record<GuideTrackId, number> = {
  demo: 8,
  "new-user-library": 3,
  "new-user-viewer": 4,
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
  "quote-jumped": { page?: number } | undefined;
  "theme-changed": { theme: string };
}

export type GuideEventName = keyof GuideEventMap;

export type GuideEventListener = <K extends GuideEventName>(
  event: K,
  payload: GuideEventMap[K],
) => void;

export interface LibraryGuideActions {
  runDemoSearch: () => void;
  openFlagshipPaper: () => boolean;
}

export interface ViewerGuideActions {
  openPanel: (tab: "ai" | "notes" | "annotations" | "comments") => void;
  closePanel: () => void;
  getTheme: () => "light" | "sepia" | "dark";
  setTheme: (theme: "light" | "sepia" | "dark") => void;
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
  viewerCanAnnotate: boolean;
}

export const INITIAL_RUNTIME_INFO: GuideRuntimeInfo = {
  libraryLoaded: false,
  libraryDocCount: 0,
  libraryFolderCount: 0,
  libraryHasContinueReading: false,
  librarySemanticShowing: false,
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
