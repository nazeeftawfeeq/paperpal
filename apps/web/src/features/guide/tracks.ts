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
    | "sign-in-own"
    | "open-panel-ai"
    | "open-panel-annotations"
    | "open-panel-notes"
    | "open-extension-download"
    | "open-connect-extension";
  label: string;
  /** Optional secondary label when toggled (e.g. "Switch back" for Sepia preview). */
  activeLabel?: string;
}

export interface GuideStepDefinition {
  id: string;
  chapter: string;
  title: string;
  body: string;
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
  /** Reactive domain event that shows a brief celebration checkmark on this step. */
  reactTo?: {
    event: GuideEventName;
    message: string;
    match?: <K extends GuideEventName>(payload: GuideEventMap[K]) => boolean;
  };
}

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
      // Chapter 1: The Library (Beats 1–4)
      {
        id: "demo-1-archive",
        chapter: "Chapter 1 of 2 · The Library",
        title: "Welcome to the Archive",
        body:
          "Welcome to PaperPal's demo desk — 9 papers and 3 web articles on the history, craft, and future of video games. Papers and articles live together in your folders (filter anytime with All · Papers · Articles). Try clicking any row once (not its title) to preview it in the Inspector.",
        targets: ["continue-reading", "library-list"],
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
          ? "PaperPal filters titles and metadata instantly, and when AI is active it indexes every page with hybrid vector + full-text search."
          : "PaperPal indexes every page with hybrid vector + full-text search. Look up a concept even when the exact phrase isn't in the title.",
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
        id: "demo-3-extension",
        chapter: "Chapter 1 of 2 · The Library",
        title: "Bring the Web to Your Desk",
        body:
          "Save arXiv and PubMed PDFs in one click, or file clean web articles straight into folders, with the Chrome side-panel extension — then read them in PaperPal's distraction-free reader or chat with live pages.",
        targets: ["library-extension", "library-sidebar"],
        placement: "right",
        action: {
          id: "open-extension-download",
          label: "Get Chrome extension",
        },
      },
      {
        id: "demo-4-open",
        chapter: "Chapter 1 of 2 · The Library",
        title: "Step Inside a Paper",
        body:
          "Ready to read? Open Survey of the Video Game Reissue Market (only 13% of classic US games survive!) — or click GameNGen from your search results. The guide will meet you inside.",
        targets: ["flagship-paper"],
        placement: "bottom",
        nextLabel: runtime.flagshipDocId ? "Open Reissue Market →" : "Next",
      },

      // Chapter 2: Inside the Reader (Beats 5–9)
      {
        id: "demo-5-ai",
        chapter: "Chapter 2 of 2 · Inside the Reader",
        title: "AI Answers with Receipts",
        body: seededAI
          ? "Here's a grounded answer built directly from this paper. Don't trust AI blindly — click a [1] citation chip to jump straight to the exact sentence and watch it flash. You can also ask by Voice with the mic below."
          : "Ask PaperPal anything about this paper — pick a suggested question or tap the Voice mic below. Answers cite exact pages as clickable [1] chips that flash the source passage.",
        targets: ["panel-ai", "panel-switcher"],
        inlineTarget: seededAI ? "ai-citation" : undefined,
        placement: "left",
        autoPanel: "ai",
        action:
          !seededAI && !onReissue && runtime.flagshipDocId
            ? {
                id: "jump-reissue",
                label: "Open Reissue Market →",
              }
            : undefined,
        reactTo: {
          event: "citation-clicked",
          message: "Jumped right to the source!",
        },
      },
      {
        id: "demo-6-annotate",
        chapter: "Chapter 2 of 2 · Inside the Reader",
        title: "Think in Color & Collaborate",
        body:
          "Highlight colors carry your own meanings (Yellow = Important, Blue = Definition, Purple = Follow up), synced two-way with the page and margin comment threads. Try highlighting any sentence — or grab the Pen & Precision Eraser in the dock below.",
        targets: ["viewer-dock", "panel-annotations", "panel-switcher"],
        placement: "top",
        autoPanel: "annotations",
        reactTo: {
          event: "annotation-created",
          message: "Nice — your mark is synced!",
        },
      },
      {
        id: "demo-7-notes",
        chapter: "Chapter 2 of 2 · Inside the Reader",
        title: "Private Notebook with Live Quotes",
        body:
          "Every paper gets its own private rich-text notebook. Click the embedded quote card inside to jump straight back to that passage, or drag any highlight in while you read.",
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
        id: "demo-8-comfort",
        chapter: "Chapter 2 of 2 · Inside the Reader",
        title: "Reading Comfort & Power Tools",
        body:
          "Long reading session? Switch to warm Sepia, enter Focus mode (F), open Commands, or export a real editable PDF whose highlights and replies work in Acrobat and Preview.",
        targets: ["viewer-more"],
        placement: "bottom",
        action: {
          id: "toggle-sepia",
          label: "Preview Sepia mode",
          activeLabel: "Switch back",
        },
        reactTo: {
          event: "theme-changed",
          message: "Warm Sepia reading mode active!",
          match: (payload) =>
            Boolean(payload && typeof payload === "object" && "theme" in payload && payload.theme === "sepia"),
        },
      },
      {
        id: "demo-9-done",
        chapter: "Chapter 2 of 2 · Tour Complete",
        title: "You're Ready to Explore",
        body:
          "That's the tour! Keep exploring all 9 papers and 3 web articles freely — try opening an article to see the Editorial Reader View. Everything resets nightly, and you can replay this guide anytime from the ? button or command palette.",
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
          "Upload single PDFs or an entire folder — or drag files straight onto the page. PaperPal runs local OCR on scans, extracts metadata and summaries, and indexes every page for search.",
        targets: ["library-upload", "empty-upload"],
        placement: "right",
      },
      {
        id: "new-lib-2-organize",
        chapter: "Getting started · Your Library",
        title: "Organize & share",
        body:
          "Keep projects tidy with nested folders and smart views like Continue reading. Share any paper or folder with collaborators as Viewer or Commenter.",
        targets: ["library-sidebar"],
        placement: "right",
      },
      {
        id: "new-lib-3-search",
        chapter: "Getting started · Your Library",
        title: "Search across every page",
        body:
          "Press / to filter titles and articles instantly, hit Enter for hybrid semantic search across passages, or open the command palette for quick actions.",
        targets: ["library-search"],
        placement: "bottom",
      },
      {
        id: "new-lib-4-extension",
        chapter: "Getting started · Your Library",
        title: "Capture from Chrome",
        body:
          "Install the Chrome side-panel extension to capture arXiv, PubMed, or direct PDFs in one click, save clean web articles into folders, and ask AI about live pages.",
        targets: ["library-extension", "library-sidebar"],
        placement: "right",
        action: {
          id: "open-connect-extension",
          label: "Connect Chrome extension",
        },
        nextLabel: "Got it",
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
        "Select any text to highlight, or switch to the Pen, Precision Eraser, Comment pin, or Area tool below. Customize what each color means from the ⋯ menu.",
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
        : "Ask questions about this paper by text or Voice. Every answer cites exact pages as clickable [n] chips that flash the source passage on the page.",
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
        "Try warm Sepia for long reads, press F for Focus mode or open Commands, and export a real editable PDF whose highlights and replies work in Acrobat and Preview.",
      targets: ["viewer-more"],
      placement: "bottom",
      action: {
        id: "toggle-sepia",
        label: "Preview Sepia mode",
        activeLabel: "Switch back",
      },
      nextLabel: "Start reading",
    },
  ];
}
