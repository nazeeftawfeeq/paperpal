import type {
  GuideEventMap,
  GuideEventName,
  GuidePlacement,
  GuideRuntimeInfo,
  GuideTrackId,
} from "./types";

export interface GuideStepAction {
  id:
    | "demo-search"
    | "open-flagship"
    | "jump-reissue"
    | "toggle-sepia"
    | "toggle-focus"
    | "open-export"
    | "sign-in-own"
    | "open-panel-ai"
    | "open-panel-annotations"
    | "open-panel-notes";
  label: string;
  /** Optional secondary label when toggled (e.g. "Switch back" for Sepia preview). */
  activeLabel?: string;
}

export interface GuideReactRule {
  event: GuideEventName;
  message: string;
  match?: <K extends GuideEventName>(payload: GuideEventMap[K]) => boolean;
}

export interface GuideChecklistItem {
  /** Stable task id stored in GuideContext.completedTasks so ticks stack and persist for the tour. */
  id: string;
  /** Muted/grey label before the user tries this action. */
  label: string;
  /** Green label once tried (stays green even after toggling back off or closing a dialog). */
  doneLabel: string;
  /** Optional keyboard hint shown on desktop/tablet (e.g. "F"). */
  shortcutHint?: string;
  /** Domain event that completes this checklist item (whether triggered via 1-click or manually). */
  event: GuideEventName;
  match?: <K extends GuideEventName>(payload: GuideEventMap[K]) => boolean;
  /** Optional 1-click shortcut action right on the checklist row. */
  action?: {
    id: "toggle-sepia" | "toggle-focus" | "open-export";
    label: string;
    activeLabel?: string;
  };
}

export interface GuideStepDefinition {
  id: string;
  chapter: string;
  title: string;
  body: string;
  /** Compact inline "Try it" prompt that morphs in place to the green checkmark once triggered. */
  tryHint?: string;
  /** Stacked multi-item interactive checklist (each row starts muted and stays green once tried). */
  checklist?: readonly GuideChecklistItem[];
  /** Ordered priority list of fixed chrome `data-guide="..."` targets to spotlight. Empty = no fixed ring. */
  targets: readonly string[];
  /** Optional scrollable inline `data-guide="..."` target highlighted natively via CSS (zero scroll drift). */
  inlineTarget?: string;
  placement: GuidePlacement;
  /** Viewer panel tab to auto-open on desktop/tablet when entering this step. */
  autoPanel?: "ai" | "annotations" | "notes";
  /** Optional 1-click interactive helper button inside the card. */
  action?: GuideStepAction;
  /** Optional secondary button shown in the footer (e.g. Sign in on final demo beat). */
  secondaryAction?: GuideStepAction;
  /** Override label for the primary Next / Done button. */
  nextLabel?: string;
  /** Reactive domain event(s) that show a green celebration checkmark on this step. */
  reactTo?: GuideReactRule | readonly GuideReactRule[];
}

const COMFORT_CHECKLIST: readonly GuideChecklistItem[] = [
  {
    id: "comfort-sepia",
    label: "Preview warm Sepia mode",
    doneLabel: "Warm Sepia previewed",
    event: "theme-changed",
    match: (payload) =>
      Boolean(payload && typeof payload === "object" && "theme" in payload && payload.theme === "sepia"),
    action: {
      id: "toggle-sepia",
      label: "Preview",
      activeLabel: "Switch back",
    },
  },
  {
    id: "comfort-focus",
    label: "Try Focus mode",
    doneLabel: "Focus mode tried",
    shortcutHint: "F",
    event: "focus-mode-entered",
    action: {
      id: "toggle-focus",
      label: "Try",
      activeLabel: "Exit",
    },
  },
  {
    id: "comfort-export",
    label: "Preview editable PDF export",
    doneLabel: "PDF export previewed",
    event: "export-opened",
    action: {
      id: "open-export",
      label: "Open",
    },
  },
];

const SEEDED_DEMO_FILE_RE =
  /__demo-(video-game-reissue-market|diffusion-game-engines|video-games-well-being)\b/i;
const SEEDED_DEMO_TITLE_RE =
  /reissue market|diffusion models are real-time game engines|positively correlated with well-being/i;

/**
 * Whether the currently open demo paper has a pre-seeded AI conversation with `[1]..[n]` citations.
 * Prefers live conversation status reported by AIPanel; falls back to the known seeded papers
 * while the conversation request is still loading.
 */
export function hasSeededDemoConversation(runtime: GuideRuntimeInfo): boolean {
  if (runtime.viewerHasConversation !== null) return runtime.viewerHasConversation;
  if (runtime.viewerDocFile && SEEDED_DEMO_FILE_RE.test(runtime.viewerDocFile)) return true;
  if (runtime.viewerDocTitle && SEEDED_DEMO_TITLE_RE.test(runtime.viewerDocTitle)) return true;
  return false;
}

export function isReissueMarketPaper(runtime: GuideRuntimeInfo): boolean {
  if (runtime.viewerDocFile && /__demo-video-game-reissue-market\b/i.test(runtime.viewerDocFile)) {
    return true;
  }
  if (runtime.viewerDocTitle && /reissue market/i.test(runtime.viewerDocTitle)) {
    return true;
  }
  return false;
}

export function resolveTrackSteps(
  track: GuideTrackId,
  runtime: GuideRuntimeInfo,
): GuideStepDefinition[] {
  if (track === "demo") {
    const seededAI = hasSeededDemoConversation(runtime);
    const onReissue = isReissueMarketPaper(runtime);

    return [
      // Chapter 1: The Library (Beats 1–3)
      {
        id: "demo-1-archive",
        chapter: "Chapter 1 of 2 · The Library",
        title: "Welcome to the Archive",
        body:
          "Explore 9 papers and 3 web articles on the history, craft, and future of video games — filed together in your folders (filter anytime with All · Papers · Articles).",
        tryHint: "Click any paper row once to preview it in the Inspector",
        targets: ["library-list", "continue-reading"],
        placement: "bottom",
        reactTo: {
          event: "inspector-opened",
          message: "Nice — you opened the Inspector!",
        },
      },
      {
        id: "demo-2-search",
        chapter: "Chapter 1 of 2 · The Library",
        title: "Search by Meaning, Not Exact Words",
        body: runtime.aiPaused
          ? "Filter titles and metadata instantly — when AI is active, hybrid vector + full-text search finds passages by concept."
          : "Hybrid vector + full-text search indexes every page, finding concepts even when the exact words aren't in the title.",
        targets: ["library-search"],
        placement: "bottom",
        action: {
          id: "demo-search",
          label: runtime.aiPaused ? 'Try filtering: "GameNGen"' : 'Try searching: "neural DOOM"',
        },
        reactTo: {
          event: "search-submitted",
          message: runtime.aiPaused ? "Filtered right to GameNGen!" : "Searching every page by meaning!",
        },
      },
      {
        id: "demo-3-open",
        chapter: "Chapter 1 of 2 · The Library",
        title: "Step Inside a Paper",
        body: runtime.librarySemanticShowing
          ? "Found a match by meaning! Click it to read — or open Survey of the Video Game Reissue Market (only 13% of classic US games survive!)."
          : "Open Survey of the Video Game Reissue Market (only 13% of classic US games survive!) — or click any paper. The guide will meet you inside.",
        targets: ["flagship-paper"],
        placement: "bottom",
        nextLabel: runtime.flagshipDocId ? "Open Reissue Market" : "Next",
      },

      // Chapter 2: Inside the Reader (Beats 4–8)
      {
        id: "demo-4-ai",
        chapter: "Chapter 2 of 2 · Inside the Reader",
        title: "AI Answers with Receipts",
        body: seededAI
          ? "Every answer is grounded in this paper — click a [1] citation chip to jump straight to the exact sentence and watch it flash, or ask by Voice below."
          : "Ask PaperPal anything by text or Voice — pick a suggested question below. Answers cite exact pages as clickable [1] chips that flash the source passage.",
        tryHint: seededAI ? "Click a [1] citation chip to flash the source passage" : undefined,
        targets: ["panel-ai", "panel-switcher"],
        inlineTarget: seededAI ? "ai-citation" : undefined,
        placement: "left",
        autoPanel: "ai",
        action:
          !seededAI && !onReissue && runtime.flagshipDocId
            ? {
                id: "jump-reissue",
                label: "Open Reissue Market",
              }
            : undefined,
        reactTo: {
          event: "citation-clicked",
          message: "Jumped right to the source!",
        },
      },
      {
        id: "demo-5-annotate",
        chapter: "Chapter 2 of 2 · Inside the Reader",
        title: "Think in Color & Collaborate",
        body:
          "Highlight colors carry your own meanings (Yellow = Important, Blue = Definition, Purple = Follow up), synced two-way with margin comments and the Pen & Precision Eraser below.",
        tryHint: "Highlight any sentence or pick a tool in the dock",
        targets: ["viewer-dock", "panel-annotations", "panel-switcher"],
        placement: "top",
        autoPanel: "annotations",
        reactTo: {
          event: "annotation-created",
          message: "Nice — your mark is synced!",
        },
      },
      {
        id: "demo-6-notes",
        chapter: "Chapter 2 of 2 · Inside the Reader",
        title: "Private Notebook with Live Quotes",
        body:
          "Every paper gets its own private rich-text notebook. Drag highlights in while you read, or click an embedded quote card to jump straight back.",
        tryHint: "Click the quote card to jump back to its passage",
        targets: ["panel-notes", "panel-switcher"],
        inlineTarget: "note-quote",
        placement: "left",
        autoPanel: "notes",
        reactTo: {
          event: "quote-jumped",
          message: "Jumped straight back to the passage!",
        },
      },
      {
        id: "demo-7-comfort",
        chapter: "Chapter 2 of 2 · Inside the Reader",
        title: "Reading Comfort & Power Tools",
        body:
          "Switch to warm Sepia for long reads, press F for Focus mode, or export a real editable PDF whose highlights and replies work in Acrobat and Preview.",
        targets: ["viewer-more"],
        placement: "bottom",
        checklist: COMFORT_CHECKLIST,
      },
      {
        id: "demo-8-done",
        chapter: "Chapter 2 of 2 · Tour Complete",
        title: "You're Ready to Explore",
        body:
          "Keep exploring all 9 papers and 3 web articles freely — try opening an article for the Editorial Reader View. Everything resets nightly, and you can replay anytime from the ? button.",
        targets: [],
        placement: "auto",
        nextLabel: "Keep exploring",
        secondaryAction: {
          id: "sign-in-own",
          label: "Sign in for your own library",
        },
      },
    ];
  }

  if (track === "new-user-library") {
    return [
      {
        id: "new-lib-1-upload",
        chapter: "Getting started · Your Library",
        title: "Drop your first PDF or folder",
        body:
          "Upload single PDFs or an entire folder — or drag files straight onto the page. PaperPal runs local OCR on scans, extracts metadata and summaries, and indexes every page.",
        tryHint: "Upload or drop a PDF or folder to get started",
        // On phones the sidebar lives in a sheet, so fall back to the ☰ button that opens it.
        targets: ["library-upload", "empty-upload", "library-menu"],
        placement: "right",
        reactTo: {
          event: "upload-started",
          message: "Upload started — PaperPal is reading it now!",
        },
      },
      {
        id: "new-lib-2-organize",
        chapter: "Getting started · Your Library",
        title: "Organize & share",
        body:
          "Keep projects tidy with nested folders and smart views like Continue reading. Share any paper or folder with collaborators as Viewer or Commenter.",
        tryHint: "Try clicking a sidebar view or creating a folder",
        targets: ["library-sidebar", "library-menu"],
        placement: "right",
        reactTo: [
          {
            event: "sidebar-navigated",
            message: "Nice — exploring your library views!",
          },
          {
            event: "new-folder-opened",
            message: "Nice — organizing with folders!",
          },
        ],
      },
      {
        id: "new-lib-3-search",
        chapter: "Getting started · Your Library",
        title: "Search across every page",
        body:
          "Press / to filter titles and articles instantly, hit Enter for hybrid semantic search across passages, or open the command palette for quick actions.",
        tryHint: "Type in the search bar or press Enter to try it",
        targets: ["library-search"],
        placement: "bottom",
        reactTo: {
          event: "search-submitted",
          message: "Search ready — you're all set!",
        },
      },
    ];
  }

  // Track B2: new-user-viewer (4 quick beats)
  const stillProcessing =
    Boolean(runtime.viewerProcessingStatus) && runtime.viewerProcessingStatus !== "completed";

  return [
    {
      id: "new-viewer-1-annotate",
      chapter: "Quick start · The Reader",
      title: "Highlight & color meanings",
      body:
        "Select text to highlight, or grab the Pen, Precision Eraser, Comment pin, or Area tool below. Customize color meanings anytime from the ⋯ menu.",
      tryHint: "Highlight a sentence or try a tool below",
      targets: ["viewer-dock"],
      placement: "top",
      reactTo: {
        event: "annotation-created",
        message: "Nice — your first mark is saved!",
      },
    },
    {
      id: "new-viewer-2-ai",
      chapter: "Quick start · The Reader",
      title: "Ask AI & Voice with [n] citations",
      body: stillProcessing
        ? "Your paper is still indexing — once ready, ask questions by text or Voice and click any [n] citation chip to jump straight to the exact source passage."
        : "Ask questions about this paper by text or Voice. Every answer cites exact pages as clickable [n] chips that flash the source passage.",
      targets: ["panel-ai", "panel-switcher"],
      placement: "left",
      autoPanel: "ai",
      reactTo: {
        event: "citation-clicked",
        message: "Jumped right to the source!",
      },
    },
    {
      id: "new-viewer-3-notes",
      chapter: "Quick start · The Reader",
      title: "Private notebook & quote cards",
      body:
        "Keep a private rich-text notebook beside each paper. Send any highlight or AI answer here as a live quote card that jumps right back to its page.",
      targets: ["panel-notes", "panel-switcher"],
      placement: "left",
      autoPanel: "notes",
      reactTo: {
        event: "quote-jumped",
        message: "Jumped straight back to the passage!",
      },
    },
    {
      id: "new-viewer-4-comfort",
      chapter: "Quick start · The Reader",
      title: "Sepia, Focus & editable PDF export",
      body:
        "Try warm Sepia for long reads, press F for Focus mode, and export a real editable PDF whose highlights and replies work in Acrobat and Preview.",
      targets: ["viewer-more"],
      placement: "bottom",
      checklist: COMFORT_CHECKLIST,
      nextLabel: "Start reading",
    },
  ];
}
