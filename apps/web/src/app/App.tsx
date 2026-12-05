// src/app/App.tsx
import { lazy, Suspense, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { CirclePause, Compass, Info, X } from "lucide-react";

import { Button } from "../components/ui/button";
import { Toaster } from "../components/ui/sonner";
import { TooltipProvider } from "../components/ui/tooltip";
import { useTheme } from "../contexts/ThemeContext";
import { UploadQueueProvider } from "../contexts/UploadQueueContext";
import { UsageProvider, useUsage } from "../contexts/UsageContext";
import { useUser } from "../contexts/useUser";
import { GuideProvider, useGuide } from "../features/guide/GuideContext";
import { logout as apiLogout } from "../lib/api";

// Lazy-loaded only when a guide is running or offered (0 kB loaded for returning users).
const GuideOverlay = lazy(() => import("../features/guide/GuideOverlay"));

function GuideHost() {
  const { overlayVisible, offer } = useGuide();
  if (!overlayVisible && !offer) return null;
  return (
    <Suspense fallback={null}>
      <GuideOverlay />
    </Suspense>
  );
}

function ShellBanners() {
  const location = useLocation();
  const { currentUser, isDemo } = useUser();
  const { usage } = useUsage();
  const { activeTrack, startGuide } = useGuide();
  const [demoDismissed, setDemoDismissed] = useState(false);
  const [switchingAccount, setSwitchingAccount] = useState(false);

  const isViewerRoute = location.pathname.startsWith("/doc");
  const isAuthRoute =
    location.pathname.startsWith("/login") ||
    location.pathname.startsWith("/connect-extension");

  if (!currentUser || isViewerRoute || isAuthRoute) return null;

  const showDemo = isDemo && !demoDismissed;
  const showAiPaused = Boolean(usage && !usage.ai.enabled);

  if (!showDemo && !showAiPaused) return null;

  const handleSignInOwn = async () => {
    setSwitchingAccount(true);
    try {
      await apiLogout();
    } catch {
      /* session may already be gone */
    } finally {
      window.location.replace("/login");
    }
  };

  return (
    <div className="shrink-0">
      {showDemo && (
        <div
          role="status"
          data-testid="demo-banner"
          className="flex items-center justify-between gap-3 border-b border-border bg-muted/60 px-3.5 py-1.5 text-xs text-foreground"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Info className="size-3.5 shrink-0 text-primary" aria-hidden />
            <p className="truncate">
              <span className="font-medium">Demo mode</span>
              <span className="text-muted-foreground">
                {" "}
                — 9 papers &amp; 3 articles on the history, craft &amp; future of video games (resets nightly; uploads &amp; sharing disabled).
              </span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {activeTrack === null && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => startGuide("library")}
                className="h-6 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
              >
                <Compass className="size-3" aria-hidden />
                Replay tour
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={switchingAccount}
              onClick={() => void handleSignInOwn()}
              className="h-6 px-2 text-xs"
            >
              Sign in
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setDemoDismissed(true)}
              aria-label="Dismiss demo notice"
              className="size-6 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden />
            </Button>
          </div>
        </div>
      )}

      {showAiPaused && (
        <div
          role="status"
          data-testid="ai-paused-banner"
          className="flex items-center gap-2 border-b border-amber-500/25 bg-amber-500/10 px-3.5 py-1.5 text-xs text-foreground"
        >
          <CirclePause className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
          <p className="min-w-0 flex-1 leading-snug">
            {usage?.ai.message ||
              "PaperPal's AI is currently paused. Reading, annotating, and browsing your library still work."}
          </p>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const { effectiveTheme } = useTheme();

  return (
    <UsageProvider>
      <UploadQueueProvider>
        <GuideProvider>
          <TooltipProvider delayDuration={300}>
            <div className="relative flex h-dvh flex-col overflow-hidden bg-background text-foreground">
              <ShellBanners />
              <div className="relative min-h-0 flex-1 overflow-hidden">
                <Outlet />
              </div>
              <GuideHost />
              <Toaster theme={effectiveTheme === "dark" ? "dark" : "light"} />
            </div>
          </TooltipProvider>
        </GuideProvider>
      </UploadQueueProvider>
    </UsageProvider>
  );
}
