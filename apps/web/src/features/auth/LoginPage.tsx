import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowDown, ArrowRight, Compass, ExternalLink, Loader2, X } from "lucide-react";

import { PaperPalLogo } from "../../components/PaperPalLogo";
import { ThemeToggle } from "../../components/ThemeToggle";
import { Button } from "../../components/ui/button";
import { useUser } from "../../contexts/useUser";
import { usePageTitle } from "../../hooks/usePageTitle";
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
import { domScrollBehavior } from "../viewer/shell/a11y";
import { GUIDE_PENDING_STORAGE_KEY } from "../guide/storage";
import {
  GitHubIcon,
  LandingFooter,
  LandingSections,
  ViewerShowcase,
} from "./LandingSections";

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

export default function LoginPage() {
  usePageTitle(null);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { currentUser, isLoading: userLoading, setCurrentUser } = useUser();
  const nextPath = safeNextPath(searchParams.get("next"));
  const urlError = loginErrorMessage(searchParams.get("error"));

  const [error, setError] = useState<string | null>(urlError);
  const [busy, setBusy] = useState<SocialProviderId | "demo" | null>(null);
  const [configuredProviders, setConfiguredProviders] = useState<Set<string> | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string>("");
  const [nudgeHovered, setNudgeHovered] = useState(false);
  const [heroDemoInView, setHeroDemoInView] = useState(true);
  const [closingCtaInView, setClosingCtaInView] = useState(false);
  const [scrollPillDismissed, setScrollPillDismissed] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const googleButtonRef = useRef<HTMLButtonElement>(null);
  const demoButtonRef = useRef<HTMLButtonElement>(null);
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

  const scrollToSection = useCallback((id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: domScrollBehavior(), block: "start" });
  }, []);

  const scrollToTop = useCallback((focusSignIn = false) => {
    scrollRef.current?.scrollTo({ top: 0, behavior: domScrollBehavior() });
    if (focusSignIn) {
      window.setTimeout(() => {
        googleButtonRef.current?.focus({ preventScroll: true });
      }, 250);
    }
  }, []);

  // Show the calm floating demo pill only when scrolled past the hero button and before the closing CTA.
  useEffect(() => {
    const root = scrollRef.current;
    const heroBtn = demoButtonRef.current;
    if (!root || !heroBtn || typeof IntersectionObserver === "undefined") return;

    const closingEl = document.getElementById("closing-cta");
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === heroBtn) {
            setHeroDemoInView(entry.isIntersecting);
          } else if (closingEl && entry.target === closingEl) {
            setClosingCtaInView(entry.isIntersecting);
          }
        }
      },
      { root, threshold: 0.05 },
    );

    observer.observe(heroBtn);
    if (closingEl) observer.observe(closingEl);
    return () => observer.disconnect();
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
      scrollToTop(false);
      return;
    }
    setBusy("demo");
    try {
      const user = await demoLogin(turnstileToken || undefined);
      try {
        sessionStorage.setItem(GUIDE_PENDING_STORAGE_KEY, "demo");
      } catch {
        /* ignore storage errors in restricted browsing modes */
      }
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
      scrollToTop(false);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      ref={scrollRef}
      data-landing-page
      className="relative h-full w-full overflow-x-hidden overflow-y-auto bg-background text-foreground"
    >
      {/* Minimal sticky top bar */}
      <header className="sticky top-0 z-20 h-14 border-b border-border/80 bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-4 px-5 sm:px-8">
          <button
            type="button"
            onClick={() => scrollToTop(false)}
            className="inline-flex cursor-pointer items-center gap-2 rounded-md py-1 pr-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <PaperPalLogo className="size-7" />
            <span className="text-sm font-semibold tracking-tight text-foreground">
              PaperPal
            </span>
          </button>

          <div className="flex items-center gap-4 sm:gap-5">
            <nav
              aria-label="Landing navigation"
              className="hidden items-center gap-5 text-xs font-medium text-muted-foreground min-[900px]:flex"
            >
              <a
                href="#features"
                onClick={(e) => {
                  e.preventDefault();
                  scrollToSection("features");
                }}
                className="transition-colors hover:text-foreground"
              >
                Features
              </a>
              <a
                href="#demo-library"
                onClick={(e) => {
                  e.preventDefault();
                  scrollToSection("demo-library");
                }}
                className="transition-colors hover:text-foreground"
              >
                Demo Library
              </a>
              <Link
                to="/privacy"
                className="transition-colors hover:text-foreground"
              >
                Privacy
              </Link>
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
              >
                <span>GitHub</span>
                <ExternalLink className="size-3 text-muted-foreground" aria-hidden="true" />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </nav>

            <ThemeToggle className="inline-flex bg-background/60" />
          </div>
        </div>
      </header>

      <main>
        {/* Above the fold: Instant Split-Screen Hero */}
        <section
          aria-label="Sign in and viewer preview"
          className="grid grid-cols-1 bg-canvas bg-[radial-gradient(color-mix(in_oklch,var(--foreground)_6%,transparent)_1px,transparent_1px)] [background-size:18px_18px] min-[900px]:min-h-[calc(100dvh-3.5rem)] min-[900px]:grid-cols-[minmax(380px,43%)_1fr] min-[900px]:bg-background min-[900px]:bg-none"
        >
          {/* Left pane (desktop) / Centered card (phone & narrow tablet) */}
          <div className="flex flex-col justify-between px-5 py-7 sm:px-8 min-[900px]:border-r min-[900px]:border-border min-[900px]:bg-background min-[900px]:px-10 min-[900px]:py-8 lg:px-14">
            <div className="my-auto mx-auto flex w-full max-w-[410px] flex-col rounded-xl border border-border bg-card p-6 shadow-xs sm:p-8 min-[900px]:max-w-[390px] min-[900px]:rounded-none min-[900px]:border-0 min-[900px]:bg-transparent min-[900px]:p-0 min-[900px]:shadow-none">
              {/* Editorial headline + value prop */}
              <div>
                <h1 className="font-serif text-[2.125rem] font-normal leading-[1.12] tracking-[-0.02em] text-foreground sm:text-[2.45rem]">
                  A quieter place to{" "}
                  <em className="relative inline-block italic">
                    <span className="relative z-10">read</span>
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -inset-x-0.5 bottom-[0.14em] z-0 h-[0.36em] rounded-[3px] bg-ann-yellow/55 dark:bg-ann-yellow/25"
                    />
                  </em>{" "}
                  research.
                </h1>
                <p className="mt-3 text-[0.9375rem] leading-relaxed text-muted-foreground">
                  Highlight PDFs, question them with page-cited AI and voice, and keep linked
                  private notes — all in one calm workspace.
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
                  ref={googleButtonRef}
                  type="button"
                  variant="outline"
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
                  <div ref={turnstileRef} className="flex justify-center pb-1" />
                )}

                {/* Option A: Demo button on the left + animated ink arrow & margin note right beside it (stacks on <640px phones) */}
                <div className="group/demo flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-2.5">
                  <Button
                    ref={demoButtonRef}
                    type="button"
                    variant="default"
                    size="lg"
                    disabled={busy !== null}
                    onClick={handleDemoLogin}
                    className={cn(
                      "group relative h-11 w-full shrink-0 justify-center overflow-hidden px-4 text-sm font-medium shadow-sm transition-all hover:-translate-y-px hover:shadow-md active:translate-y-0 motion-reduce:hover:translate-y-0 sm:w-[180px] min-[900px]:w-[188px]",
                      nudgeHovered &&
                        "-translate-y-px shadow-md ring-2 ring-primary/35 ring-offset-2 ring-offset-background",
                    )}
                  >
                    {/* Subtle periodic light sheen synced with the arrow beckon (pauses on hover) */}
                    <span
                      aria-hidden="true"
                      className="pp-demo-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/22 to-transparent group-hover/demo:[animation-play-state:paused] dark:via-black/15"
                    />
                    {busy === "demo" ? (
                      <Loader2 className="relative z-10 size-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Compass className="relative z-10 size-4 shrink-0 opacity-90" aria-hidden="true" />
                    )}
                    <span className="relative z-10">
                      {busy === "demo" ? "Starting demo…" : "Try the demo"}
                    </span>
                    {busy !== "demo" && (
                      <ArrowRight
                        className={cn(
                          "relative z-10 size-3.5 opacity-90 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none",
                          nudgeHovered && "translate-x-0.5",
                        )}
                        aria-hidden="true"
                      />
                    )}
                  </Button>

                  {/* Editorial margin-note callout sitting to the right on >=640px (and neatly below on phones) */}
                  <div
                    data-testid="demo-margin-nudge"
                    className="flex min-w-0 flex-1 justify-end sm:justify-start"
                  >
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={handleDemoLogin}
                      onMouseEnter={() => setNudgeHovered(true)}
                      onMouseLeave={() => setNudgeHovered(false)}
                      onFocus={() => setNudgeHovered(true)}
                      onBlur={() => setNudgeHovered(false)}
                      className="group/nudge inline-flex cursor-pointer items-center gap-1.5 rounded-lg py-0.5 pr-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {/* Desktop/tablet (>=640px): horizontal curved ink arrow pointing LEFT into the button */}
                      <span
                        aria-hidden="true"
                        className="pp-arrow-beckon-x hidden shrink-0 sm:inline-flex group-hover/demo:[animation-play-state:paused]"
                      >
                        <svg
                          viewBox="0 0 40 28"
                          fill="none"
                          className="h-6 w-9 text-primary/85 transition-transform duration-200 group-hover/nudge:-translate-x-1 group-hover/nudge:text-primary motion-reduce:transition-none"
                        >
                          <path
                            pathLength={1}
                            d="M37 19C26 22 15 18 5.5 13.5"
                            stroke="currentColor"
                            strokeWidth="1.75"
                            strokeLinecap="round"
                            className="pp-draw-stem"
                          />
                          <path
                            pathLength={1}
                            d="M11.6 8.6L4.6 13.2L10.4 19.2"
                            stroke="currentColor"
                            strokeWidth="1.75"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="pp-draw-head"
                          />
                        </svg>
                      </span>

                      {/* Phone (<640px): curved ink arrow pointing UP into the button */}
                      <span
                        aria-hidden="true"
                        className="pp-arrow-beckon-y inline-flex shrink-0 sm:hidden group-hover/demo:[animation-play-state:paused]"
                      >
                        <svg
                          viewBox="0 0 44 30"
                          fill="none"
                          className="h-7 w-10 text-primary/85"
                        >
                          <path
                            pathLength={1}
                            d="M40 23C26 25 14 19 10.5 5.5"
                            stroke="currentColor"
                            strokeWidth="1.75"
                            strokeLinecap="round"
                            className="pp-draw-stem"
                          />
                          <path
                            pathLength={1}
                            d="M5.4 10.2L10.3 4.6L16 9.2"
                            stroke="currentColor"
                            strokeWidth="1.75"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="pp-draw-head"
                          />
                        </svg>
                      </span>

                      <span className="inline-block min-w-0 -rotate-[1.2deg] font-serif text-[1.03rem] leading-[1.22] text-foreground/90 transition-colors group-hover/nudge:text-foreground animate-in fade-in-0 duration-500 delay-200 fill-mode-both motion-reduce:animate-none">
                        <span className="block italic text-muted-foreground transition-colors group-hover/nudge:text-foreground/80">
                          New here?
                        </span>
                        <span className="whitespace-nowrap">
                          <span className="italic">2-min </span>
                          <span className="relative inline-block not-italic font-medium text-foreground">
                            <span className="relative z-10">guided tour</span>
                            <span
                              aria-hidden="true"
                              className="pp-highlight-sweep pointer-events-none absolute -inset-x-0.5 bottom-0.5 z-0 h-[0.42em] rounded-[2px] bg-ann-yellow/55 transition-colors group-hover/nudge:bg-ann-yellow/80 dark:bg-ann-yellow/30 dark:group-hover/nudge:bg-ann-yellow/45"
                            />
                          </span>
                        </span>
                      </span>
                    </button>
                  </div>
                </div>

                <p className="text-center text-xs leading-relaxed text-muted-foreground sm:text-left">
                  No sign-up · 9 video game reads · resets nightly
                </p>
              </div>
            </div>

            {/* Subtle scroll cue at bottom of desktop hero */}
            <div className="mt-6 hidden justify-center min-[900px]:flex">
              <button
                type="button"
                onClick={() => scrollToSection("features")}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span>See what&apos;s inside</span>
                <ArrowDown className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Right pane (desktop >= 900px) / Preview below card (phone & narrow tablet) */}
          <aside
            aria-label="PaperPal viewer preview"
            className="flex min-w-0 flex-col items-center justify-center px-5 pt-2 pb-10 sm:px-8 min-[900px]:bg-canvas min-[900px]:bg-[radial-gradient(color-mix(in_oklch,var(--foreground)_6%,transparent)_1px,transparent_1px)] min-[900px]:[background-size:18px_18px] min-[900px]:p-8 lg:p-12"
          >
            <p className="mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase min-[900px]:hidden">
              Inside the viewer
            </p>
            <ViewerShowcase />
          </aside>
        </section>

        {/* Below the fold: Scrollable editorial story */}
        <LandingSections
          busy={busy}
          onDemoLogin={handleDemoLogin}
          onScrollToSignIn={() => scrollToTop(true)}
        />
      </main>

      {/* Top-level footer landmark */}
      <LandingFooter githubRepoUrl={GITHUB_REPO_URL} />

      {/* Floating bottom-right demo pill when scrolled past the hero and before the closing CTA */}
      {!heroDemoInView && !closingCtaInView && !scrollPillDismissed && (
        <div
          role="region"
          aria-label="Demo tour shortcut"
          data-testid="landing-scroll-demo-pill"
          className="fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 flex items-center gap-1 rounded-full border border-primary/25 bg-popover/95 py-1.5 pr-1.5 pl-3.5 text-popover-foreground shadow-lg ring-1 ring-black/5 backdrop-blur-sm animate-in fade-in-0 slide-in-from-bottom-2 duration-200 motion-reduce:animate-none dark:ring-white/10"
        >
          <button
            type="button"
            disabled={busy !== null}
            onClick={handleDemoLogin}
            className="group inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy === "demo" ? (
              <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden="true" />
            ) : (
              <Compass className="size-3.5 text-primary" aria-hidden="true" />
            )}
            <span>{busy === "demo" ? "Starting demo…" : "Take the interactive demo"}</span>
            {busy !== "demo" && (
              <ArrowRight
                className="size-3.5 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-primary motion-reduce:transition-none"
                aria-hidden="true"
              />
            )}
          </button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Dismiss demo shortcut"
            onClick={() => setScrollPillDismissed(true)}
            className="size-6 rounded-full text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  );
}
