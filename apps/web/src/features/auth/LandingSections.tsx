import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ArrowUp,
  AudioLines,
  BookmarkPlus,
  BookOpen,
  BookOpenText,
  Download,
  ExternalLink,
  FileDown,
  Folder,
  Globe,
  Highlighter,
  Loader2,
  NotebookPen,
  Puzzle,
  Quote,
  ScanText,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

import extensionPreviewDark from "../../assets/extension-preview-dark.webp";
import extensionPreviewLight from "../../assets/extension-preview-light.webp";

import viewerPreviewAnnotateDark from "../../assets/viewer-preview-annotate-dark.webp";
import viewerPreviewAnnotateLight from "../../assets/viewer-preview-annotate-light.webp";
import viewerPreviewAnnotateSepia from "../../assets/viewer-preview-annotate-sepia.webp";
import viewerPreviewAskDark from "../../assets/viewer-preview-ask-dark.webp";
import viewerPreviewAskLight from "../../assets/viewer-preview-ask-light.webp";
import viewerPreviewAskSepia from "../../assets/viewer-preview-ask-sepia.webp";
import viewerPreviewNotebookDark from "../../assets/viewer-preview-notebook-dark.webp";
import viewerPreviewNotebookLight from "../../assets/viewer-preview-notebook-light.webp";
import viewerPreviewNotebookSepia from "../../assets/viewer-preview-notebook-sepia.webp";
import { PaperPalLogo } from "../../components/PaperPalLogo";
import { Button } from "../../components/ui/button";
import { useTheme } from "../../contexts/ThemeContext";
import { cn } from "../../lib/utils";
import { handleRadioGroupKeyDown } from "../viewer/shell/a11y";

export function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 2C6.48 2 2 6.58 2 12.23c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.49 0-.24-.01-.88-.01-1.72-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.9 1.57 2.35 1.12 2.92.85.09-.66.35-1.12.63-1.38-2.22-.26-4.55-1.14-4.55-5.07 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05A9.36 9.36 0 0 1 12 6.84c.85 0 1.71.12 2.51.35 1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.64 1.03 2.76 0 3.94-2.34 4.81-4.57 5.06.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.6.69.49A10.22 10.22 0 0 0 22 12.23C22 6.58 17.52 2 12 2Z"
      />
    </svg>
  );
}

type ShowcaseTabId = "ask" | "annotate" | "notebook";
export type PreviewTheme = "light" | "sepia" | "dark";

interface ShowcaseSlide {
  id: ShowcaseTabId;
  label: string;
  icon: LucideIcon;
  caption: string;
  alt: string;
  sources: Record<PreviewTheme, string>;
}

const SHOWCASE_SLIDES: readonly ShowcaseSlide[] = [
  {
    id: "ask",
    label: "Ask & Cite",
    icon: Sparkles,
    caption: "Ask questions and jump straight to the grounded page citation.",
    alt: "PaperPal PDF viewer displaying the GameNGen paper with a yellow highlight, red ink circle, DOOM frames, and a grounded AI answer with numbered page citations",
    sources: {
      light: viewerPreviewAskLight,
      sepia: viewerPreviewAskSepia,
      dark: viewerPreviewAskDark,
    },
  },
  {
    id: "annotate",
    label: "Annotate",
    icon: Highlighter,
    caption: "Color-coded highlights, underlines, tags, and threaded comments beside the page.",
    alt: "PaperPal PDF viewer displaying the Video Game Reissue Market report with yellow, blue, and red marks synchronized with tagged cards in the Annotations panel",
    sources: {
      light: viewerPreviewAnnotateLight,
      sepia: viewerPreviewAnnotateSepia,
      dark: viewerPreviewAnnotateDark,
    },
  },
  {
    id: "notebook",
    label: "Notebook",
    icon: NotebookPen,
    caption: "Private rich-text notes with live quote cards linked back to the paper.",
    alt: "PaperPal PDF viewer displaying the GameNGen method diagram in a purple area snapshot beside a private notebook containing an embedded quote card",
    sources: {
      light: viewerPreviewNotebookLight,
      sepia: viewerPreviewNotebookSepia,
      dark: viewerPreviewNotebookDark,
    },
  },
];

const PREVIEW_THEMES: readonly {
  id: PreviewTheme;
  label: string;
  swatchClass: string;
}[] = [
  {
    id: "light",
    label: "Light",
    swatchClass: "bg-[#ffffff] ring-1 ring-inset ring-black/15",
  },
  {
    id: "sepia",
    label: "Sepia",
    swatchClass: "bg-[#f4ecd8] ring-1 ring-inset ring-[#9c8258]/40",
  },
  {
    id: "dark",
    label: "Dark",
    swatchClass: "bg-[#232327] ring-1 ring-inset ring-white/20",
  },
];

const AUTO_ADVANCE_MS = 6500;

/**
 * Framed 2× showcase of the PaperPal PDF viewer on the CC BY 4.0 video-games demo papers,
 * with a quiet 3-pill mode switcher (`Ask & Cite`, `Annotate`, `Notebook`) and a 3-dot
 * Light / Sepia / Dark reader-theme preview swatch.
 */
export function ViewerShowcase() {
  const { effectiveTheme } = useTheme();
  const pageTheme: "light" | "dark" = effectiveTheme === "dark" ? "dark" : "light";

  const [activeTab, setActiveTab] = useState<ShowcaseTabId>("ask");
  const [prevPageTheme, setPrevPageTheme] = useState<"light" | "dark">(pageTheme);
  const [manualTheme, setManualTheme] = useState<PreviewTheme | null>(null);
  const [autoPlay, setAutoPlay] = useState(true);
  const [hoverPaused, setHoverPaused] = useState(false);
  const [focusPaused, setFocusPaused] = useState(false);
  const [tabHidden, setTabHidden] = useState(
    () => typeof document !== "undefined" && document.hidden,
  );
  const [reducedMotion, setReducedMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches),
  );

  // Clear any manual preview override whenever the user flips the global Light/Dark toggle.
  if (prevPageTheme !== pageTheme) {
    setPrevPageTheme(pageTheme);
    setManualTheme(null);
  }
  const previewTheme: PreviewTheme = manualTheme ?? pageTheme;

  const activeIndex = SHOWCASE_SLIDES.findIndex((slide) => slide.id === activeTab);
  const current = SHOWCASE_SLIDES[activeIndex === -1 ? 0 : activeIndex];

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const onVisibility = () => setTabHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const isCycling = autoPlay && !hoverPaused && !focusPaused && !tabHidden && !reducedMotion;

  useEffect(() => {
    if (!isCycling) return;
    const timer = window.setInterval(() => {
      setActiveTab((prev) => {
        const idx = SHOWCASE_SLIDES.findIndex((slide) => slide.id === prev);
        const nextIdx = (idx + 1) % SHOWCASE_SLIDES.length;
        return SHOWCASE_SLIDES[nextIdx].id;
      });
    }, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [isCycling]);

  const selectManually = (id: ShowcaseTabId) => {
    setAutoPlay(false);
    setActiveTab(id);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const delta = e.key === "ArrowRight" ? 1 : -1;
    const next =
      SHOWCASE_SLIDES[(activeIndex + delta + SHOWCASE_SLIDES.length) % SHOWCASE_SLIDES.length];
    selectManually(next.id);
  };

  return (
    <figure
      className="flex w-full max-w-[740px] flex-col items-center gap-4"
      onMouseEnter={() => setHoverPaused(true)}
      onMouseLeave={() => setHoverPaused(false)}
      onFocusCapture={() => setFocusPaused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setFocusPaused(false);
        }
      }}
    >
      <div
        id={`showcase-panel-${current.id}`}
        role="tabpanel"
        aria-labelledby={`showcase-tab-${current.id}`}
        data-preview-theme={previewTheme}
        className={cn(
          "w-full overflow-hidden rounded-xl border bg-card shadow-xl shadow-black/8 ring-1 ring-foreground/[0.03] transition-colors duration-300 dark:shadow-2xl dark:shadow-black/50 dark:ring-white/[0.04]",
          previewTheme === "sepia"
            ? "border-[#d6c8ae] dark:border-[#635642]"
            : "border-border/90",
        )}
      >
        <div className="relative aspect-[1200/780] w-full bg-card">
          {SHOWCASE_SLIDES.map((slide) => {
            const selected = slide.id === activeTab;
            return (
              <img
                key={slide.id}
                src={slide.sources[previewTheme]}
                alt={selected ? slide.alt : ""}
                aria-hidden={!selected}
                width={1200}
                height={780}
                loading={selected ? "eager" : "lazy"}
                decoding="async"
                className={cn(
                  "absolute inset-0 block h-full w-full select-none object-cover transition-opacity duration-500 ease-out motion-reduce:transition-none",
                  selected ? "opacity-100" : "pointer-events-none opacity-0",
                )}
              />
            );
          })}
        </div>
      </div>

      <div className="flex flex-col items-center gap-2.5">
        <div className="flex flex-wrap items-center justify-center gap-2">
          <div
            role="tablist"
            aria-label="Viewer preview modes"
            onKeyDown={handleTabKeyDown}
            className="inline-flex items-center gap-0.5 rounded-full border border-border/80 bg-card/90 p-1 shadow-xs"
          >
            {SHOWCASE_SLIDES.map((slide) => {
              const Icon = slide.icon;
              const selected = slide.id === activeTab;
              return (
                <button
                  key={slide.id}
                  id={`showcase-tab-${slide.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`showcase-panel-${slide.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => selectManually(slide.id)}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors duration-300 ease-out outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                    selected
                      ? "bg-foreground text-background shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5" aria-hidden="true" />
                  <span>{slide.label}</span>
                </button>
              );
            })}
          </div>

          <div
            role="radiogroup"
            aria-label="Preview reader theme"
            onKeyDown={handleRadioGroupKeyDown}
            className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-card/90 py-1 pr-2.5 pl-1.5 shadow-xs"
          >
            {PREVIEW_THEMES.map((option) => {
              const checked = previewTheme === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  aria-label={`${option.label} reader preview`}
                  title={`${option.label} reading theme`}
                  tabIndex={checked ? 0 : -1}
                  onClick={() => setManualTheme(option.id)}
                  className={cn(
                    "inline-flex size-6 cursor-pointer items-center justify-center rounded-full transition-transform outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    checked && "scale-105",
                  )}
                >
                  <span
                    className={cn(
                      "block size-3.5 rounded-full transition-shadow",
                      option.swatchClass,
                      checked && "ring-2 ring-primary ring-offset-1 ring-offset-card",
                    )}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
            <span
              aria-hidden="true"
              className="ml-0.5 min-w-[2.25rem] text-[11px] font-medium text-muted-foreground"
            >
              {PREVIEW_THEMES.find((t) => t.id === previewTheme)?.label}
            </span>
          </div>
        </div>

        <figcaption className="max-w-md text-center text-xs leading-relaxed text-muted-foreground">
          {current.caption}
        </figcaption>
      </div>
    </figure>
  );
}

interface WorkflowAct {
  step: string;
  title: string;
  description: string;
  accentBar: string;
  accentDot: string;
  badges: readonly { label: string; cite?: boolean }[];
}

const WORKFLOW_ACTS: readonly WorkflowAct[] = [
  {
    step: "01",
    title: "Organize & Search",
    description:
      "Drop PDFs or whole folders, or capture papers and web articles from Chrome in one click. PaperPal extracts text, runs local OCR, writes summaries, and indexes every page for hybrid semantic search.",
    accentBar: "bg-ann-yellow",
    accentDot: "bg-ann-yellow",
    badges: [
      { label: "Nested folders" },
      { label: "1-click Chrome capture" },
      { label: "Semantic search" },
    ],
  },
  {
    step: "02",
    title: "Read & Annotate",
    description:
      "Read distraction-free in Light, Sepia, or Dark. Color-code highlights with your own meanings, sketch with pen and precision eraser, and discuss in margin threads.",
    accentBar: "bg-ann-blue",
    accentDot: "bg-ann-blue",
    badges: [
      { label: "Highlight · Ink · Precision eraser" },
      { label: "Margin threads" },
    ],
  },
  {
    step: "03",
    title: "Ask, Cite & Synthesize",
    description:
      "Question papers by typing or voice. Every AI answer cites exact passages you can click to flash on the page — or save directly into your private notebook.",
    accentBar: "bg-ann-purple",
    accentDot: "bg-ann-purple",
    badges: [
      { label: "[1] p. 9", cite: true },
      { label: "Voice Q&A" },
      { label: "Quote card ↗" },
    ],
  },
];

/** Papers + saved web articles per demo folder (library/demo/content.py: 9 papers, 3 articles). */
const DEMO_COLLECTIONS = [
  { name: "Start here", count: 2 },
  { name: "History & Craft", count: 3 },
  { name: "Players & Industry", count: 4 },
  { name: "Future of Games", count: 3 },
] as const;

interface DemoShelfItem {
  title: string;
  author: string;
  year: number;
  collection: string;
  discipline: string;
  hook: string;
  seededNote: string;
  spineColor: string;
  kind?: "paper" | "article";
}

const DEMO_SHELF_ITEMS: readonly DemoShelfItem[] = [
  {
    title: "Survey of the Video Game Reissue Market",
    author: "Phil Salvador",
    year: 2023,
    collection: "Start here",
    discipline: "Video game preservation",
    hook: "Only 13% of classic US video games remain commercially available.",
    seededNote: "51 pp · Pre-seeded AI citations, 6 marks & notebook",
    spineColor: "bg-ann-yellow",
  },
  {
    title: "Diffusion Models Are Real-Time Game Engines — GameNGen",
    author: "Dani Valevski et al.",
    year: 2025,
    collection: "Future of Games",
    discipline: "AI & future game engines",
    hook: "Playable DOOM generated live at 20 FPS by a diffusion model.",
    seededNote: "Pre-seeded AI citations, ink & quote card",
    spineColor: "bg-ann-purple",
  },
  {
    title: "Video game play is positively correlated with well-being",
    author: "Niklas Johannes et al.",
    year: 2021,
    collection: "Players & Industry",
    discipline: "Player psychology",
    hook: "Real Nintendo & EA console telemetry challenges screen-time myths.",
    seededNote: "Empirical console telemetry study",
    spineColor: "bg-ann-green",
  },
  {
    title: "Act now to preserve our disappearing videogame culture",
    author: "James Newman · The Conversation",
    year: 2016,
    collection: "History & Craft",
    discipline: "Saved web article",
    hook: "A bootleg cassette inlay and a copy-protection card tell stories the code can't.",
    seededNote: "Editorial Reader · AI answer linked to the reissue survey",
    spineColor: "bg-ann-blue",
    kind: "article",
  },
];

interface CraftItem {
  title: string;
  description: string;
  icon: LucideIcon;
}

const CRAFT_ITEMS: readonly CraftItem[] = [
  {
    title: "PDFium WASM Engine",
    description:
      "Virtualized scrolling, touch selection handles, Light/Sepia/Dark themes, and distraction-free Focus mode.",
    icon: BookOpen,
  },
  {
    title: "Real Editable PDF Exports",
    description:
      "Native /Highlight, /Ink, and threaded /Popup replies via pikepdf — open and edit them in Acrobat or Preview.",
    icon: Download,
  },
  {
    title: "Hybrid Search & Voice Q&A",
    description:
      "pgvector + PostgreSQL full-text RRF fusion, plus Groq Whisper voice input primed with each paper's jargon.",
    icon: AudioLines,
  },
  {
    title: "Local $0/page OCR",
    description:
      "Scanned PDFs gain selectable, searchable text layers via OCRmyPDF and Tesseract right on the server.",
    icon: ScanText,
  },
  {
    title: "Private by Design",
    description:
      "Zero-retention OpenRouter routing (data_collection: deny), private expiring R2 links, and zero tracking.",
    icon: ShieldCheck,
  },
  {
    title: "Editorial Article Reader",
    description:
      "Read saved web articles distraction-free in Newsreader serif with Light/Sepia/Dark themes, highlight-to-quote, and synced AI chat.",
    icon: BookOpenText,
  },
];

interface ExtensionCapability {
  title: string;
  description: string;
  icon: LucideIcon;
}

const EXTENSION_CAPABILITIES: readonly ExtensionCapability[] = [
  {
    title: "1-click PDF & Open Access capture",
    description:
      "Saves arXiv, PubMed, IEEE, ScienceDirect, Google Scholar, and direct PDFs through your browser session — with automatic Unpaywall Open Access fallback when a publisher PDF is paywalled.",
    icon: FileDown,
  },
  {
    title: "Zero-reflow popup & quiet paper pill",
    description:
      "Click the toolbar icon to file any page or create folders without resizing the page; academic pages and Google Scholar get an unobtrusive inline save pill.",
    icon: BookmarkPlus,
  },
  {
    title: "Synced Editorial Reader & Q&A",
    description:
      "Saved articles open in PaperPal's Newsreader reader (Light/Sepia/Dark), continuing the same streaming chat.",
    icon: BookOpenText,
  },
  {
    title: "Instant library search & 6-style citations",
    description:
      "Instant filtering, on-demand semantic search, .bib download, and Alt+Shift+P / Alt+Shift+S shortcuts.",
    icon: Quote,
  },
];

/**
 * Chrome Extension & Editorial Reader showcase: capability rows, a GitHub Releases download, and
 * a framed 2× screenshot of the side panel that follows the page's Light/Dark theme.
 */
function ExtensionShowcase({ githubRepoUrl }: { githubRepoUrl: string }) {
  const { effectiveTheme } = useTheme();
  const preview = effectiveTheme === "dark" ? extensionPreviewDark : extensionPreviewLight;

  return (
    <section
      id="extension"
      aria-labelledby="extension-heading"
      className="scroll-mt-14 border-t border-border/80 bg-canvas/45 py-16 sm:py-22 dark:bg-canvas/60"
    >
      <div className="mx-auto grid max-w-[1120px] grid-cols-1 items-center gap-12 px-5 sm:px-8 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16">
        <div className="min-w-0">
          <p className="text-xs font-medium tracking-[0.08em] text-muted-foreground uppercase">
            Chrome MV3 companion
          </p>
          <h2
            id="extension-heading"
            className="mt-2 font-serif text-2xl font-normal leading-tight tracking-[-0.015em] text-balance text-foreground sm:text-[2rem]"
          >
            Save papers and articles as you browse — read them in calm.
          </h2>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground">
            Click the PaperPal toolbar icon for a fast, zero-reflow capture popup, or open the
            persistent side panel to ask AI with your library as context, search papers, and copy
            citations.
          </p>

          <ul className="mt-7 flex flex-col gap-4.5">
            {EXTENSION_CAPABILITIES.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.title} className="flex gap-3.5">
                  <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-card text-foreground shadow-2xs">
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold tracking-tight text-foreground">
                      {item.title}
                    </h3>
                    <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="mt-8 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4">
            <Button
              asChild
              size="lg"
              className="h-10 bg-foreground px-5 text-sm font-semibold tracking-[-0.01em] text-background hover:bg-foreground/90"
            >
              <a
                href={`${githubRepoUrl}/releases/latest`}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="extension-download-link"
              >
                <Puzzle className="size-4" aria-hidden="true" />
                <span>Download for Chrome</span>
                <ExternalLink className="size-3.5 opacity-80" aria-hidden="true" />
                <span className="sr-only"> (opens GitHub Releases in a new tab)</span>
              </a>
            </Button>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Chrome &amp; Chromium · unpacked zip · 1-click pairing
            </p>
          </div>
        </div>

        <figure className="mx-auto flex w-full max-w-[320px] flex-col items-center gap-3 lg:max-w-[340px]">
          <div className="w-full overflow-hidden rounded-xl border border-border/90 bg-card shadow-xl shadow-black/8 ring-1 ring-foreground/[0.03] dark:shadow-2xl dark:shadow-black/50 dark:ring-white/[0.04]">
            <div
              aria-hidden="true"
              className="flex h-7 items-center gap-1.5 border-b border-border/80 bg-muted/60 px-3"
            >
              <Globe className="size-3 text-muted-foreground" />
              <span className="truncate text-[11px] text-muted-foreground">
                arxiv.org/abs/2402.15391 · Side panel
              </span>
            </div>
            <img
              src={preview}
              alt="PaperPal's Chrome side panel on the arXiv page for Genie: Generative Interactive Environments, with a Save PDF button and folder picker, and an answer comparing Genie with GameNGen that links to related papers in the library"
              width={800}
              height={1624}
              loading="lazy"
              decoding="async"
              className="block h-auto w-full select-none"
            />
          </div>
          <figcaption className="max-w-xs text-center text-xs leading-relaxed text-muted-foreground">
            Ask about any page with your library as context — related papers open at the right page.
          </figcaption>
        </figure>
      </div>
    </section>
  );
}

interface LandingSectionsProps {
  githubRepoUrl: string;
  busy: string | null;
  onDemoLogin: () => void;
  onScrollToSignIn: () => void;
}

/**
 * Below-the-fold scrollable editorial story for `/login`: 3-Act workflow, Chrome Extension &
 * Editorial Reader showcase, video-games Demo Library shelf (9 papers & 3 articles), Craft &
 * Privacy bento, and closing CTA.
 */
export function LandingSections({
  githubRepoUrl,
  busy,
  onDemoLogin,
  onScrollToSignIn,
}: LandingSectionsProps) {
  return (
    <div className="bg-background">
      {/* 1. The 3-Act Workflow Strip */}
      <section
        id="features"
        aria-labelledby="workflow-heading"
        className="scroll-mt-14 border-t border-border/80 py-16 sm:py-22"
      >
        <div className="mx-auto max-w-[1120px] px-5 sm:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-medium tracking-[0.08em] text-muted-foreground uppercase">
              The workflow
            </p>
            <h2
              id="workflow-heading"
              className="mt-2 font-serif text-2xl font-normal leading-tight tracking-[-0.015em] text-balance text-foreground sm:text-[2rem]"
            >
              Three quiet steps from raw PDFs to lasting understanding.
            </h2>
          </div>

          <ol className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-3">
            {WORKFLOW_ACTS.map((act) => (
              <li
                key={act.step}
                className="relative flex flex-col justify-between overflow-hidden rounded-xl border border-border bg-card p-6 shadow-2xs"
              >
                <span
                  aria-hidden="true"
                  className={cn("absolute inset-x-0 top-0 h-[3px]", act.accentBar)}
                />
                <div>
                  <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                    <span
                      aria-hidden="true"
                      className={cn("inline-block size-2 rounded-full", act.accentDot)}
                    />
                    <span className="font-mono tracking-wider">{act.step}</span>
                  </div>
                  <h3 className="mt-3 font-serif text-xl font-normal tracking-[-0.01em] text-foreground">
                    {act.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    {act.description}
                  </p>
                </div>

                <div className="mt-5 flex flex-wrap gap-1.5 border-t border-border/70 pt-4">
                  {act.badges.map((badge) => (
                    <span
                      key={badge.label}
                      className={cn(
                        "inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium",
                        badge.cite
                          ? "border border-primary/25 bg-primary/10 font-mono text-primary"
                          : "border border-border/80 bg-muted/70 text-muted-foreground",
                      )}
                    >
                      {badge.label}
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* 2. Chrome Extension & Editorial Reader */}
      <ExtensionShowcase githubRepoUrl={githubRepoUrl} />

      {/* 3. "Inside the Demo Library" Preview Shelf */}
      <section
        id="demo-library"
        aria-labelledby="demo-library-heading"
        className="scroll-mt-14 border-y border-border/80 bg-canvas/55 py-16 sm:py-22 dark:bg-canvas/70"
      >
        <div className="mx-auto max-w-[1120px] px-5 sm:px-8">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <p className="text-xs font-medium tracking-[0.08em] text-muted-foreground uppercase">
                Inside the demo library · 9 papers &amp; 3 articles
              </p>
              <h2
                id="demo-library-heading"
                className="mt-2 font-serif text-2xl font-normal leading-tight tracking-[-0.015em] text-balance text-foreground sm:text-[2rem]"
              >
                Twelve open-licensed reads on the history, craft &amp; future of video games.
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
                Step straight into a lived-in library — pre-organized into folders with sample
                highlights, threaded margin replies, notebook quote cards, and grounded AI answers.
                Each folder pairs its papers with a saved web article, ready for the Editorial
                Reader.
              </p>
            </div>

            <div
              aria-label="Demo library collections"
              className="flex flex-wrap items-center gap-2"
            >
              {DEMO_COLLECTIONS.map((col) => (
                <span
                  key={col.name}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border/90 bg-card/90 px-3 py-1 text-xs text-foreground shadow-2xs"
                >
                  <Folder className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span className="font-medium">{col.name}</span>
                  <span className="text-muted-foreground">{col.count}</span>
                </span>
              ))}
            </div>
          </div>

          <ul className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {DEMO_SHELF_ITEMS.map((paper) => (
              <li
                key={paper.title}
                className="relative flex flex-col justify-between overflow-hidden rounded-xl border border-border bg-card p-5 pl-6 shadow-2xs"
              >
                <span
                  aria-hidden="true"
                  className={cn("absolute inset-y-0 left-0 w-[3px]", paper.spineColor)}
                />
                <div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    {paper.kind === "article" && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-muted/70 px-1.5 py-px text-[10.5px] font-medium text-muted-foreground">
                        <BookOpenText className="size-3" aria-hidden="true" />
                        Article
                      </span>
                    )}
                    <span className="font-medium text-foreground/85">{paper.collection}</span>
                    <span aria-hidden="true">·</span>
                    <span>{paper.year}</span>
                    <span aria-hidden="true">·</span>
                    <span>{paper.discipline}</span>
                  </div>
                  <h3 className="mt-2 font-serif text-[1.125rem] font-normal leading-snug tracking-[-0.01em] text-foreground">
                    {paper.title}
                  </h3>
                  <p className="mt-1 text-xs text-muted-foreground">{paper.author}</p>
                  <p className="mt-3 text-sm leading-relaxed text-foreground/90">
                    “{paper.hook}”
                  </p>
                </div>

                <p className="mt-4 border-t border-border/60 pt-3 text-xs text-muted-foreground">
                  {paper.seededNote}
                </p>
              </li>
            ))}
          </ul>

          <div className="mt-8 flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
            <p className="text-xs leading-relaxed text-muted-foreground">
              Plus 8 more on game coins, graphics history, flow &amp; immersion, loot boxes,
              esports, immersive VR, and game-playing AI — everything resets nightly.
            </p>
            <Button
              type="button"
              size="lg"
              disabled={busy !== null}
              onClick={onDemoLogin}
              className="h-10 shrink-0 bg-foreground px-5 text-sm font-semibold tracking-[-0.01em] text-background hover:bg-foreground/90"
            >
              {busy === "demo" ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : null}
              <span>{busy === "demo" ? "Opening demo…" : "Open the demo library"}</span>
              {busy !== "demo" && <ArrowRight className="size-4" aria-hidden="true" />}
            </Button>
          </div>
        </div>
      </section>

      {/* 4. Craft & Privacy Bento */}
      <section
        id="craft"
        aria-labelledby="craft-heading"
        className="scroll-mt-14 py-16 sm:py-22"
      >
        <div className="mx-auto max-w-[1120px] px-5 sm:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-medium tracking-[0.08em] text-muted-foreground uppercase">
              Craft &amp; privacy
            </p>
            <h2
              id="craft-heading"
              className="mt-2 font-serif text-2xl font-normal leading-tight tracking-[-0.015em] text-balance text-foreground sm:text-[2rem]"
            >
              Built on real PDF standards — and kept out of your way.
            </h2>
          </div>

          <ul className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {CRAFT_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <li
                  key={item.title}
                  className="flex flex-col rounded-xl border border-border bg-card p-5 shadow-2xs"
                >
                  <div className="flex size-9 items-center justify-center rounded-lg border border-border/80 bg-muted/60 text-foreground">
                    <Icon className="size-4" aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 text-sm font-semibold tracking-tight text-foreground">
                    {item.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    {item.description}
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {/* 5. Quiet Closing CTA */}
      <section id="closing-cta" aria-labelledby="closing-cta-heading" className="pb-16 sm:pb-22">
        <div className="mx-auto max-w-[1120px] px-5 sm:px-8">
          <div className="rounded-2xl border border-border bg-canvas/55 px-6 py-10 text-center sm:px-10 sm:py-14 dark:bg-card">
            <h2
              id="closing-cta-heading"
              className="font-serif text-2xl font-normal tracking-[-0.015em] text-balance text-foreground sm:text-[2rem]"
            >
              Ready for a calmer reading workflow?
            </h2>
            <p className="mx-auto mt-2.5 max-w-lg text-sm leading-relaxed text-muted-foreground">
              Explore the demo library — 9 papers &amp; 3 articles — with an optional 2-minute
              interactive tour, or sign in with Google or GitHub for your own private desk.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Button
                type="button"
                size="lg"
                disabled={busy !== null}
                onClick={onDemoLogin}
                className="h-11 bg-foreground px-6 text-sm font-semibold tracking-[-0.01em] text-background hover:bg-foreground/90"
              >
                {busy === "demo" ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : null}
                <span>{busy === "demo" ? "Starting demo…" : "Explore the demo"}</span>
                {busy !== "demo" && <ArrowRight className="size-4" aria-hidden="true" />}
              </Button>

              <Button
                type="button"
                variant="outline"
                size="lg"
                onClick={onScrollToSignIn}
                className="h-11 px-5 text-sm font-medium"
              >
                <ArrowUp className="size-4" aria-hidden="true" />
                <span>Sign in</span>
              </Button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

/** Top-level page footer for `/login` (rendered outside `<main>` for `contentinfo` landmark). */
export function LandingFooter({ githubRepoUrl }: { githubRepoUrl: string }) {
  return (
    <footer className="border-t border-border bg-background">
      <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-7 text-xs text-muted-foreground sm:px-8">
        <div className="flex items-center gap-2.5">
          <PaperPalLogo className="size-5" />
          <span className="font-semibold tracking-tight text-foreground">PaperPal</span>
          <span aria-hidden="true" className="text-border">
            ·
          </span>
          <span>A quieter place to read research.</span>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Link
            to="/privacy"
            className="font-medium text-foreground/80 underline-offset-4 transition-colors hover:text-foreground hover:underline"
          >
            Privacy
          </Link>
          <a
            href={githubRepoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 font-medium text-foreground/80 transition-colors hover:text-foreground"
          >
            <GitHubIcon className="size-3.5" />
            <span>View source on GitHub</span>
            <ExternalLink className="size-3 text-muted-foreground" aria-hidden="true" />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
      </div>
    </footer>
  );
}
