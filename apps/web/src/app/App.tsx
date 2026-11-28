// src/app/App.tsx
import { useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { CirclePause, Info, X } from "lucide-react";

import { Button } from "../components/ui/button";
import { Toaster } from "../components/ui/sonner";
import { TooltipProvider } from "../components/ui/tooltip";
import { useTheme } from "../contexts/ThemeContext";
import { UploadProgressProvider } from "../contexts/UploadProgressContext";
import { UsageProvider, useUsage } from "../contexts/UsageContext";
import { useUser } from "../contexts/useUser";
import { logout as apiLogout } from "../lib/api";

function ShellBanners() {
  const location = useLocation();
  const { currentUser, isDemo } = useUser();
  const { usage } = useUsage();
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
    <div className="tw:shrink-0">
      {showDemo && (
        <div
          role="status"
          data-testid="demo-banner"
          className="tw:flex tw:items-center tw:justify-between tw:gap-3 tw:border-b tw:border-border tw:bg-muted/60 tw:px-3.5 tw:py-1.5 tw:text-xs tw:text-foreground"
        >
          <div className="tw:flex tw:min-w-0 tw:items-center tw:gap-2">
            <Info className="tw:size-3.5 tw:shrink-0 tw:text-primary" aria-hidden />
            <p className="tw:truncate">
              <span className="tw:font-medium">Demo mode</span>
              <span className="tw:text-muted-foreground">
                {" "}
                — exploring pre-loaded papers (resets nightly). Uploads, deletes, and sharing are disabled.
              </span>
            </p>
          </div>
          <div className="tw:flex tw:shrink-0 tw:items-center tw:gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={switchingAccount}
              onClick={() => void handleSignInOwn()}
              className="pp-compact tw:h-6 tw:px-2 tw:text-xs"
            >
              Sign in
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setDemoDismissed(true)}
              aria-label="Dismiss demo notice"
              className="pp-compact-icon tw:size-6 tw:text-muted-foreground tw:hover:text-foreground"
            >
              <X className="tw:size-3.5" aria-hidden />
            </Button>
          </div>
        </div>
      )}

      {showAiPaused && (
        <div
          role="status"
          data-testid="ai-paused-banner"
          className="tw:flex tw:items-center tw:gap-2 tw:border-b tw:border-amber-500/25 tw:bg-amber-500/10 tw:px-3.5 tw:py-1.5 tw:text-xs tw:text-foreground"
        >
          <CirclePause className="tw:size-3.5 tw:shrink-0 tw:text-amber-600 tw:dark:text-amber-400" aria-hidden />
          <p className="tw:min-w-0 tw:flex-1 tw:leading-snug">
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
      <UploadProgressProvider>
        <TooltipProvider delayDuration={300}>
          <div className="pp-ui tw:flex tw:h-dvh tw:flex-col tw:overflow-hidden tw:bg-background tw:text-foreground">
            <ShellBanners />
            <div className="tw:min-h-0 tw:flex-1 tw:overflow-hidden">
              <Outlet />
            </div>
            <Toaster theme={effectiveTheme === "dark" ? "dark" : "light"} />
          </div>
        </TooltipProvider>
      </UploadProgressProvider>
    </UsageProvider>
  );
}
