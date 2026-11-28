import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import {
  ExternalLink,
  Highlighter,
  Loader2,
  Moon,
  NotebookPen,
  Sparkles,
  Sun,
  type LucideIcon,
} from "lucide-react";
import viewerPreviewAskDark from "../../assets/viewer-preview-ask-dark.webp";
import viewerPreviewAskLight from "../../assets/viewer-preview-ask-light.webp";
import viewerPreviewAnnotateDark from "../../assets/viewer-preview-annotate-dark.webp";
import viewerPreviewAnnotateLight from "../../assets/viewer-preview-annotate-light.webp";
import viewerPreviewNotebookDark from "../../assets/viewer-preview-notebook-dark.webp";
import viewerPreviewNotebookLight from "../../assets/viewer-preview-notebook-light.webp";
import { PaperPalLogo } from "../../components/PaperPalLogo";
import { Button } from "../../components/ui/button";
import { useTheme } from "../../contexts/ThemeContext";
import { useUser } from "../../contexts/useUser";
import {
  demoLogin,
  getAllauthConfig,
  startSocialLogin,
} from "../../lib/api";
import {
  loginErrorMessage,
  safeNextPath,
  type SocialProviderId,
} from "../../lib/auth";
import { cn } from "../../lib/utils";

const GITHUB_REPO_URL =
  (import.meta.env.VITE_GITHUB_REPO_URL || "https://github.com/nazeeftawfeeq/paperpal").trim();
const TURNSTILE_SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY || "").trim();

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        opts: {
          sitekey: string;
          theme?: "light" | "dark" | "auto";
          callback: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
        },
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.49-1.71 4.37-5.27 4.37-3.17 0-5.76-2.63-5.76-5.89s2.59-5.89 5.76-5.89c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.09 14.69 3.2 12.17 3.2 7.21 3.2 3.2 7.22 3.2 12.5s4.01 9.3 8.97 9.3c5.18 0 8.62-3.64 8.62-8.77 0-.59-.07-1.04-.14-1.48Z"
      />
    </svg>
  );
}

function GitHubIcon({ className }: { className?: string }) {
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

interface ShowcaseSlide {
  id: ShowcaseTabId;
  label: string;
  icon: LucideIcon;
  caption: string;
  alt: string;
  darkSrc: string;
  lightSrc: string;
}

const SHOWCASE_SLIDES: readonly ShowcaseSlide[] = [
  {
    id: "ask",
    label: "Ask & Cite",
    icon: Sparkles,
    caption: "Ask questions and jump straight to the grounded page citation.",
    alt: "PaperPal PDF viewer displaying the AlphaFold Nature article with blue and yellow highlights and a grounded AI answer with numbered page citations",
    darkSrc: viewerPreviewAskDark,
    lightSrc: viewerPreviewAskLight,
  },
  {
    id: "annotate",
    label: "Annotate",
    icon: Highlighter,
    caption: "Color-coded highlights, underlines, tags, and threaded comments beside the page.",
    alt: "PaperPal PDF viewer displaying AlphaFold page 2 with yellow, purple, and green marks synchronized with tagged cards in the Annotations panel",
    darkSrc: viewerPreviewAnnotateDark,
    lightSrc: viewerPreviewAnnotateLight,
  },
  {
    id: "notebook",
    label: "Notebook",
    icon: NotebookPen,
    caption: "Private rich-text notes with live quote cards linked back to the paper.",
    alt: "PaperPal PDF viewer displaying AlphaFold Figure 1 protein structures beside a private notebook containing an embedded quote card",
    darkSrc: viewerPreviewNotebookDark,
    lightSrc: viewerPreviewNotebookLight,
  },
];

const AUTO_ADVANCE_MS = 6500;

/**
 * Framed high-DPI showcase of the PaperPal PDF viewer on the CC BY 4.0 AlphaFold Nature article,
 * with a quiet 3-pill switcher that calmly crossfades between Ask & Cite, Annotate, and Notebook
 * until the visitor hovers, focuses, or picks a view manually.
 */
function ViewerShowcase() {
  const { effectiveTheme } = useTheme();
  const isDark = effectiveTheme === "dark";
  const [activeTab, setActiveTab] = useState<ShowcaseTabId>("ask");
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

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const delta = e.key === "ArrowRight" ? 1 : -1;
    const next = SHOWCASE_SLIDES[(activeIndex + delta + SHOWCASE_SLIDES.length) % SHOWCASE_SLIDES.length];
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
        className="w-full overflow-hidden rounded-xl border border-border/90 bg-card shadow-xl shadow-black/8 ring-1 ring-foreground/[0.03] dark:shadow-2xl dark:shadow-black/50 dark:ring-white/[0.04]"
      >
        <div className="relative aspect-[1200/780] w-full bg-card">
          {SHOWCASE_SLIDES.map((slide) => {
            const selected = slide.id === activeTab;
            return (
              <img
                key={slide.id}
                src={isDark ? slide.darkSrc : slide.lightSrc}
                alt={selected ? slide.alt : ""}
                aria-hidden={!selected}
                width={1200}
                height={780}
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
        <div
          role="tablist"
          aria-label="Viewer preview modes"
          onKeyDown={handleKeyDown}
          className="inline-flex items-center gap-0.5 rounded-full border border-border/80 bg-card/80 p-1 shadow-xs backdrop-blur-xs"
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

        <figcaption className="text-center text-xs text-muted-foreground">
          {current.caption}
        </figcaption>
      </div>
    </figure>
  );
}

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { currentUser, isLoading: userLoading, setCurrentUser } = useUser();
  const { effectiveTheme, toggleTheme } = useTheme();
  const isDark = effectiveTheme === "dark";

  const nextPath = safeNextPath(searchParams.get("next"));
  const urlError = loginErrorMessage(searchParams.get("error"));

  const [error, setError] = useState<string | null>(urlError);
  const [busy, setBusy] = useState<SocialProviderId | "demo" | null>(null);
  const [configuredProviders, setConfiguredProviders] = useState<Set<string> | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string>("");
  const turnstileRef = useRef<HTMLDivElement>(null);
  const turnstileWidgetId = useRef<string | null>(null);

  useEffect(() => {
    setError(urlError);
  }, [urlError]);

  // Discover which OAuth providers are configured on this server so we can fail cleanly in dev.
  useEffect(() => {
    let alive = true;
    getAllauthConfig()
      .then((cfg) => {
        if (!alive) return;
        const ids = (cfg.socialaccount?.providers ?? []).map((p) => p.id);
        setConfiguredProviders(new Set(ids));
      })
      .catch(() => {
        // Leave null so buttons still attempt the redirect if config endpoint is unreachable.
      });
    return () => {
      alive = false;
    };
  }, []);

  // Lazily load Cloudflare Turnstile only when VITE_TURNSTILE_SITE_KEY is configured.
  useEffect(() => {
    if (!TURNSTILE_SITE_KEY || !turnstileRef.current) return;
    let alive = true;

    const mountWidget = () => {
      if (!alive || !turnstileRef.current || !window.turnstile) return;
      if (turnstileWidgetId.current) return;
      turnstileWidgetId.current = window.turnstile.render(turnstileRef.current, {
        sitekey: TURNSTILE_SITE_KEY,
        theme: "auto",
        callback: (token) => alive && setTurnstileToken(token),
        "expired-callback": () => alive && setTurnstileToken(""),
        "error-callback": () => alive && setTurnstileToken(""),
      });
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[data-pp-turnstile="1"]',
      );
      if (existing) {
        existing.addEventListener("load", mountWidget, { once: true });
      } else {
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.dataset.ppTurnstile = "1";
        script.addEventListener("load", mountWidget, { once: true });
        document.head.appendChild(script);
      }
    }

    return () => {
      alive = false;
      if (turnstileWidgetId.current && window.turnstile) {
        window.turnstile.remove(turnstileWidgetId.current);
        turnstileWidgetId.current = null;
      }
    };
  }, []);

  if (!userLoading && currentUser) {
    return <Navigate to={nextPath} replace />;
  }

  const handleSocialLogin = async (provider: SocialProviderId, label: string) => {
    setError(null);
    if (configuredProviders !== null && !configuredProviders.has(provider)) {
      setError(`${label} sign-in isn't configured on this server yet.`);
      return;
    }
    setBusy(provider);
    try {
      const callbackUrl = `${window.location.origin}${nextPath}`;
      await startSocialLogin(provider, callbackUrl);
    } catch {
      setBusy(null);
      setError(`Couldn't start ${label} sign-in. Please check your connection and try again.`);
    }
  };

  const handleDemoLogin = async () => {
    setError(null);
    if (TURNSTILE_SITE_KEY && !turnstileToken) {
      setError("Please complete the verification check before starting the demo.");
      return;
    }
    setBusy("demo");
    try {
      const user = await demoLogin(turnstileToken || undefined);
      setCurrentUser(user);
      navigate(nextPath, { replace: true });
    } catch (err: unknown) {
      if (turnstileWidgetId.current && window.turnstile) {
        window.turnstile.reset(turnstileWidgetId.current);
        setTurnstileToken("");
      }
      if (axios.isAxiosError<{ detail?: string }>(err)) {
        const status = err.response?.status;
        const detail = err.response?.data?.detail;
        if (status === 429) {
          setError("Too many demo sign-in attempts. Please wait a little while and try again.");
        } else {
          setError(detail || "Couldn't start the demo right now. Please try again.");
        }
      } else {
        setError("Couldn't reach the server. Please try again.");
      }
    } finally {
      setBusy(null);
    }
  };

  const themeToggleLabel = isDark ? "Switch to light mode" : "Switch to dark mode";
  const ThemeIcon = isDark ? Sun : Moon;

  return (
    <div className="relative h-full w-full overflow-y-auto bg-canvas min-[900px]:bg-background text-foreground">
      {/* Quiet light/dark toggle — desktop top-right corner */}
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={themeToggleLabel}
        title={themeToggleLabel}
        className="fixed top-4 right-4 z-10 hidden min-[900px]:inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-border/80 bg-background/80 text-muted-foreground shadow-xs backdrop-blur-xs transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none"
      >
        <ThemeIcon className="size-4" aria-hidden="true" />
      </button>

      <div className="grid min-h-full grid-cols-1 min-[900px]:grid-cols-[minmax(380px,44%)_1fr]">
        {/* Left pane (desktop) / Centered card (phone & narrow tablet) */}
        <main className="flex flex-col justify-center px-5 py-8 sm:px-8 min-[900px]:border-r min-[900px]:border-border min-[900px]:bg-background min-[900px]:px-12 min-[900px]:py-10">
          <div className="mx-auto flex w-full max-w-[400px] flex-col rounded-xl border border-border bg-card p-6 shadow-xs sm:p-8 min-[900px]:max-w-[380px] min-[900px]:rounded-none min-[900px]:border-0 min-[900px]:bg-transparent min-[900px]:p-0 min-[900px]:shadow-none">
            {/* Minimal PaperPal mark (+ inline theme toggle on phone/tablet) */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <PaperPalLogo className="size-7" />
                <span className="text-sm font-semibold tracking-tight text-foreground">
                  PaperPal
                </span>
              </div>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={themeToggleLabel}
                title={themeToggleLabel}
                className="inline-flex min-[900px]:hidden size-8 cursor-pointer items-center justify-center rounded-lg border border-border/80 bg-background/60 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none"
              >
                <ThemeIcon className="size-4" aria-hidden="true" />
              </button>
            </div>

            {/* Editorial headline + 1-sentence pitch */}
            <div className="mt-7">
              <h1 className="font-serif text-[2rem] font-normal leading-[1.14] tracking-[-0.02em] text-foreground sm:text-[2.25rem]">
                A quieter place to read research.
              </h1>
              <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-muted-foreground">
                Read, annotate, and question your research papers.
              </p>
            </div>

            {/* Error alert */}
            {error && (
              <div
                role="alert"
                className="mt-5 rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-sm leading-snug text-destructive"
              >
                {error}
              </div>
            )}

            {/* Stacked auth actions */}
            <div className="mt-6 flex flex-col gap-2.5">
              <Button
                type="button"
                variant="default"
                size="lg"
                disabled={busy !== null}
                onClick={() => handleSocialLogin("google", "Google")}
                className="h-11 w-full justify-center text-sm font-medium"
              >
                {busy === "google" ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <GoogleIcon className="size-4" />
                )}
                <span>Continue with Google</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="lg"
                disabled={busy !== null}
                onClick={() => handleSocialLogin("github", "GitHub")}
                className="h-11 w-full justify-center text-sm font-medium"
              >
                {busy === "github" ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <GitHubIcon className="size-4" />
                )}
                <span>Continue with GitHub</span>
              </Button>

              {/* Hairline divider */}
              <div className="my-2 flex items-center gap-3" role="separator">
                <div className="h-px flex-1 bg-border" />
                <span className="text-xs text-muted-foreground">or</span>
                <div className="h-px flex-1 bg-border" />
              </div>

              {TURNSTILE_SITE_KEY && (
                <div
                  ref={turnstileRef}
                  className="flex justify-center pb-1"
                />
              )}

              <Button
                type="button"
                variant="secondary"
                size="lg"
                disabled={busy !== null}
                onClick={handleDemoLogin}
                className="h-11 w-full justify-center border border-border/70 text-sm font-medium"
              >
                {busy === "demo" && (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                )}
                <span>{busy === "demo" ? "Starting demo…" : "Try the demo"}</span>
              </Button>

              <p className="text-center text-xs text-muted-foreground">
                No sign-up needed · pre-loaded papers, resets nightly
              </p>
            </div>

            {/* Quiet hairline footer */}
            <footer className="mt-8 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border pt-4 text-xs text-muted-foreground">
              <span>Private by default</span>
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-medium text-foreground/80 transition-colors hover:text-foreground"
              >
                <GitHubIcon className="size-3.5" />
                <span>View source on GitHub</span>
                <ExternalLink className="size-3 text-muted-foreground" aria-hidden="true" />
              </a>
            </footer>
          </div>
        </main>

        {/* Right pane: framed viewer showcase on desktop (>= 900px) */}
        <aside
          aria-label="PaperPal viewer preview"
          className="hidden min-[900px]:flex items-center justify-center bg-canvas p-8 lg:p-12"
        >
          <ViewerShowcase />
        </aside>
      </div>
    </div>
  );
}
