import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowUp, BookOpen, ExternalLink, Loader2 } from "lucide-react";
import { Button } from "../../components/ui/button";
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

/**
 * Hairline-bordered architectural preview of the PaperPal PDF viewer (placeholder to be replaced
 * with a real high-DPI viewer screenshot in ui-revamp.md Phase 3).
 */
function ViewerShowcasePlaceholder() {
  return (
    <div
      className="tw:flex tw:w-full tw:max-w-[680px] tw:flex-col tw:gap-3"
      aria-hidden="true"
    >
      <div className="tw:overflow-hidden tw:rounded-xl tw:border tw:border-border tw:bg-background tw:shadow-sm">
        {/* Static 40px top bar matching the renovated viewer */}
        <div className="tw:flex tw:h-10 tw:items-center tw:justify-between tw:border-b tw:border-border tw:bg-background tw:px-3.5">
          <div className="tw:flex tw:items-center tw:gap-2 tw:min-w-0">
            <span className="tw:size-2 tw:rounded-full tw:bg-border" />
            <span className="tw:truncate tw:text-xs tw:font-medium tw:text-foreground">
              Attention Is All You Need
            </span>
            <span className="tw:text-[11px] tw:text-muted-foreground tw:tabular-nums">
              p. 2 / 15
            </span>
          </div>
          <div className="tw:flex tw:items-center tw:gap-1 tw:rounded-md tw:bg-muted tw:p-0.5 tw:text-[11px]">
            <span className="tw:rounded tw:bg-background tw:px-2 tw:py-0.5 tw:font-medium tw:text-foreground tw:shadow-2xs">
              AI
            </span>
            <span className="tw:px-2 tw:py-0.5 tw:text-muted-foreground">Notes</span>
            <span className="tw:px-2 tw:py-0.5 tw:text-muted-foreground">Log</span>
          </div>
        </div>

        {/* Workspace split: PDF page on --canvas + docked AI panel */}
        <div className="tw:grid tw:grid-cols-[1.18fr_0.82fr] tw:bg-canvas">
          {/* Paper canvas */}
          <div className="tw:p-5 tw:border-r tw:border-border">
            <div className="tw:rounded-md tw:border tw:border-border/80 tw:bg-card tw:p-5 tw:shadow-2xs">
              <p className="tw:font-serif tw:text-[15px] tw:font-medium tw:leading-snug tw:text-foreground">
                Attention Is All You Need
              </p>
              <p className="tw:mt-1 tw:text-[10.5px] tw:text-muted-foreground">
                Ashish Vaswani, Noam Shazeer, Niki Parmar, Jakob Uszkoreit et al. · 2017
              </p>

              <div className="tw:mt-4 tw:space-y-2.5 tw:text-[11px] tw:leading-[1.6] tw:text-foreground/85">
                <p className="tw:text-[10px] tw:font-semibold tw:uppercase tw:tracking-wider tw:text-muted-foreground">
                  1 Introduction
                </p>
                <p>
                  Recurrent neural networks, long short-term memory and gated recurrent neural
                  networks in particular, have been firmly established as state of the art
                  approaches in sequence modeling.
                </p>
                <p>
                  <mark className="tw:rounded-[2px] tw:bg-ann-yellow/55 tw:px-0.5 tw:text-foreground">
                    Attention mechanisms have become an integral part of compelling sequence
                    modeling, allowing modeling of dependencies without regard to their distance
                    in the input or output sequences.
                  </mark>
                </p>
                <p className="tw:text-foreground/70">
                  In this work we propose the Transformer, a model architecture eschewing
                  recurrence and instead relying entirely on an attention mechanism to draw
                  global dependencies between input and output.
                </p>
              </div>
            </div>
          </div>

          {/* Docked AI panel */}
          <div className="tw:flex tw:flex-col tw:justify-between tw:bg-background tw:p-4">
            <div className="tw:space-y-3">
              <div className="tw:ml-4 tw:rounded-lg tw:bg-muted tw:px-3 tw:py-2 tw:text-[11px] tw:leading-relaxed tw:text-foreground">
                Why does the Transformer drop recurrence completely?
              </div>

              <div className="tw:space-y-2 tw:text-[11px] tw:leading-relaxed tw:text-foreground/90">
                <p>
                  Recurrent models process tokens sequentially, which prevents parallelization
                  across training examples and makes learning long-range dependencies harder
                  <span className="tw:ml-1 tw:inline-flex tw:items-center tw:rounded tw:bg-primary/12 tw:px-1 tw:py-0.5 tw:text-[10px] tw:font-medium tw:text-primary tw:tabular-nums">
                    1
                  </span>
                  .
                </p>
                <p>
                  Self-attention connects any two positions in constant path length, letting the
                  model capture global dependencies in parallel
                  <span className="tw:ml-1 tw:inline-flex tw:items-center tw:rounded tw:bg-primary/12 tw:px-1 tw:py-0.5 tw:text-[10px] tw:font-medium tw:text-primary tw:tabular-nums">
                    2
                  </span>
                  .
                </p>
              </div>

              <div className="tw:rounded-md tw:border tw:border-border tw:bg-muted/40 tw:px-2.5 tw:py-2">
                <div className="tw:flex tw:items-center tw:justify-between tw:text-[10px] tw:text-muted-foreground">
                  <span className="tw:font-medium tw:text-foreground">[1] Excerpt</span>
                  <span className="tw:tabular-nums">Page 2</span>
                </div>
                <p className="tw:mt-1 tw:line-clamp-2 tw:text-[10.5px] tw:leading-snug tw:text-muted-foreground">
                  “...allowing modeling of dependencies without regard to their distance in the
                  input or output sequences.”
                </p>
              </div>
            </div>

            <div className="tw:mt-4 tw:flex tw:items-center tw:justify-between tw:rounded-md tw:border tw:border-border tw:bg-background tw:px-2.5 tw:py-1.5 tw:text-[11px] tw:text-muted-foreground">
              <span>Ask about this paper…</span>
              <span className="tw:inline-flex tw:size-4 tw:items-center tw:justify-center tw:rounded tw:bg-primary/15 tw:text-primary">
                <ArrowUp className="tw:size-2.5" />
              </span>
            </div>
          </div>
        </div>
      </div>

      <p className="tw:text-center tw:text-xs tw:text-muted-foreground">
        Highlights, private notes, comment threads, and grounded citations — all beside the page.
      </p>
    </div>
  );
}

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { currentUser, isLoading: userLoading, setCurrentUser } = useUser();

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

  return (
    <div className="pp-ui tw:h-full tw:w-full tw:overflow-y-auto tw:bg-canvas tw:min-[900px]:bg-background tw:text-foreground">
      <div className="tw:grid tw:min-h-full tw:grid-cols-1 tw:min-[900px]:grid-cols-[minmax(380px,44%)_1fr]">
        {/* Left pane (desktop) / Centered card (phone & narrow tablet) */}
        <main className="tw:flex tw:flex-col tw:justify-center tw:px-5 tw:py-8 tw:sm:px-8 tw:min-[900px]:border-r tw:min-[900px]:border-border tw:min-[900px]:bg-background tw:min-[900px]:px-12 tw:min-[900px]:py-10">
          <div className="tw:mx-auto tw:flex tw:w-full tw:max-w-[400px] tw:flex-col tw:rounded-xl tw:border tw:border-border tw:bg-card tw:p-6 tw:shadow-xs tw:sm:p-8 tw:min-[900px]:max-w-[380px] tw:min-[900px]:rounded-none tw:min-[900px]:border-0 tw:min-[900px]:bg-transparent tw:min-[900px]:p-0 tw:min-[900px]:shadow-none">
            {/* Minimal PaperPal mark */}
            <div className="tw:flex tw:items-center tw:gap-2">
              <span className="tw:inline-flex tw:size-7 tw:items-center tw:justify-center tw:rounded-md tw:bg-primary/10 tw:text-primary">
                <BookOpen className="tw:size-4" aria-hidden="true" />
              </span>
              <span className="tw:text-sm tw:font-semibold tw:tracking-tight tw:text-foreground">
                PaperPal
              </span>
            </div>

            {/* Editorial headline + 1-sentence pitch */}
            <div className="tw:mt-7">
              <h1 className="tw:font-serif tw:text-[2rem] tw:font-normal tw:leading-[1.14] tw:tracking-[-0.02em] tw:text-foreground tw:sm:text-[2.25rem]">
                A quieter place to read research.
              </h1>
              <p className="tw:mt-2.5 tw:text-[0.9375rem] tw:leading-relaxed tw:text-muted-foreground">
                Read, annotate, and question your research papers.
              </p>
            </div>

            {/* Error alert */}
            {error && (
              <div
                role="alert"
                className="tw:mt-5 tw:rounded-lg tw:border tw:border-destructive/30 tw:bg-destructive/5 tw:px-3.5 tw:py-2.5 tw:text-sm tw:leading-snug tw:text-destructive"
              >
                {error}
              </div>
            )}

            {/* Stacked auth actions */}
            <div className="tw:mt-6 tw:flex tw:flex-col tw:gap-2.5">
              <Button
                type="button"
                variant="default"
                size="lg"
                disabled={busy !== null}
                onClick={() => handleSocialLogin("google", "Google")}
                className="tw:h-11 tw:w-full tw:justify-center tw:text-sm tw:font-medium"
              >
                {busy === "google" ? (
                  <Loader2 className="tw:size-4 tw:animate-spin" aria-hidden="true" />
                ) : (
                  <GoogleIcon className="tw:size-4" />
                )}
                <span>Continue with Google</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="lg"
                disabled={busy !== null}
                onClick={() => handleSocialLogin("github", "GitHub")}
                className="tw:h-11 tw:w-full tw:justify-center tw:text-sm tw:font-medium"
              >
                {busy === "github" ? (
                  <Loader2 className="tw:size-4 tw:animate-spin" aria-hidden="true" />
                ) : (
                  <GitHubIcon className="tw:size-4" />
                )}
                <span>Continue with GitHub</span>
              </Button>

              {/* Hairline divider */}
              <div className="tw:my-2 tw:flex tw:items-center tw:gap-3" role="separator">
                <div className="tw:h-px tw:flex-1 tw:bg-border" />
                <span className="tw:text-xs tw:text-muted-foreground">or</span>
                <div className="tw:h-px tw:flex-1 tw:bg-border" />
              </div>

              {TURNSTILE_SITE_KEY && (
                <div
                  ref={turnstileRef}
                  className="tw:flex tw:justify-center tw:pb-1"
                />
              )}

              <Button
                type="button"
                variant="secondary"
                size="lg"
                disabled={busy !== null}
                onClick={handleDemoLogin}
                className="tw:h-11 tw:w-full tw:justify-center tw:border tw:border-border/70 tw:text-sm tw:font-medium"
              >
                {busy === "demo" && (
                  <Loader2 className="tw:size-4 tw:animate-spin" aria-hidden="true" />
                )}
                <span>{busy === "demo" ? "Starting demo…" : "Try the demo"}</span>
              </Button>

              <p className="tw:text-center tw:text-xs tw:text-muted-foreground">
                Explore pre-loaded papers · resets nightly
              </p>
            </div>

            {/* Quiet hairline footer */}
            <footer className="tw:mt-8 tw:border-t tw:border-border tw:pt-4 tw:text-xs tw:leading-relaxed tw:text-muted-foreground">
              <p>
                Uploads are private and processed by third-party AI providers — don&apos;t upload
                sensitive documents.
              </p>
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="tw:mt-2.5 tw:inline-flex tw:items-center tw:gap-1.5 tw:font-medium tw:text-foreground/80 tw:transition-colors tw:hover:text-foreground"
              >
                <GitHubIcon className="tw:size-3.5" />
                <span>View source on GitHub</span>
                <ExternalLink className="tw:size-3 tw:text-muted-foreground" aria-hidden="true" />
              </a>
            </footer>
          </div>
        </main>

        {/* Right pane: framed viewer showcase on desktop (>= 900px) */}
        <aside
          aria-label="PaperPal viewer preview"
          className="tw:hidden tw:min-[900px]:flex tw:items-center tw:justify-center tw:bg-canvas tw:p-8 tw:lg:p-12"
        >
          <ViewerShowcasePlaceholder />
        </aside>
      </div>
    </div>
  );
}
