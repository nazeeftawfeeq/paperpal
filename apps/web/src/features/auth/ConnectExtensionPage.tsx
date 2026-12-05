import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { Link, useNavigate } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  LogOut,
  Puzzle,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { PaperPalLogo } from "../../components/PaperPalLogo";
import { Button } from "../../components/ui/button";
import { useUser } from "../../contexts/useUser";
import { usePageTitle } from "../../hooks/usePageTitle";
import {
  API_BASE,
  listExtensionTokens,
  logout,
  mintExtensionToken,
  revokeAllExtensionTokens,
  revokeExtensionToken,
  type ExtensionTokenInfo,
} from "../../lib/api";
import { displayName, userInitials } from "../../lib/auth";
import { EXTENSION_RELEASES_URL } from "../../lib/links";

/** Deterministic Chrome Extension ID derived from apps/extension/manifest.json "key". */
const DEFAULT_EXTENSION_ID = "mmiklkblpnbgbfefbgdlojnmfmnbblip";
const EXTENSION_ID = (import.meta.env.VITE_EXTENSION_ID || DEFAULT_EXTENSION_ID).trim();

interface ChromeRuntime {
  sendMessage?: (
    extensionId: string,
    message: unknown,
    callback?: (response?: { ok?: boolean; error?: string }) => void,
  ) => void;
  lastError?: { message?: string };
}

function getChromeRuntime(): ChromeRuntime | null {
  const win = window as unknown as { chrome?: { runtime?: ChromeRuntime } };
  return win.chrome?.runtime?.sendMessage ? win.chrome.runtime : null;
}

function sendMessageToExtension(
  extensionId: string,
  payload: unknown,
): Promise<{ delivered: boolean; reason?: string }> {
  return new Promise((resolve) => {
    const runtime = getChromeRuntime();
    if (!runtime?.sendMessage || !extensionId) {
      resolve({ delivered: false, reason: "unavailable" });
      return;
    }
    try {
      runtime.sendMessage(extensionId, payload, (response) => {
        if (runtime.lastError) {
          resolve({
            delivered: false,
            reason: runtime.lastError.message || "not_reachable",
          });
          return;
        }
        if (response && response.ok === false) {
          resolve({ delivered: false, reason: response.error || "rejected" });
          return;
        }
        resolve({ delivered: true });
      });
    } catch {
      resolve({ delivered: false, reason: "exception" });
    }
  });
}

function absoluteApiBase(): string {
  if (/^https?:\/\//i.test(API_BASE)) return API_BASE;
  return `${window.location.origin}${API_BASE}`;
}

const INSTALL_STEPS = [
  "Unzip the download.",
  "Open chrome://extensions and turn on Developer mode.",
  "Click Load unpacked and pick the unzipped folder.",
] as const;

/** Where to get the extension: a zip on GitHub Releases, loaded unpacked (no Chrome Web Store). */
function InstallExtensionCard({ afterInstall }: { afterInstall: string }) {
  return (
    <section
      aria-labelledby="install-extension-heading"
      data-testid="install-extension-card"
      className="rounded-lg border border-border bg-muted/35 px-3.5 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2
          id="install-extension-heading"
          className="text-sm font-medium tracking-tight text-foreground"
        >
          Install the Chrome extension
        </h2>
        <a
          href={EXTENSION_RELEASES_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="install-extension-download"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground underline-offset-4 transition-colors hover:text-primary hover:underline"
        >
          <Download className="size-3.5" aria-hidden="true" />
          <span>Download latest release zip</span>
          <ExternalLink className="size-3 opacity-70" aria-hidden="true" />
          <span className="sr-only"> (opens GitHub Releases in a new tab)</span>
        </a>
      </div>
      <ol className="mt-2.5 space-y-1 text-xs leading-relaxed text-muted-foreground">
        {INSTALL_STEPS.map((step, i) => (
          <li key={step} className="flex gap-2">
            <span
              aria-hidden="true"
              className="mt-px inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-background text-[10px] font-semibold tabular-nums text-foreground ring-1 ring-border"
            >
              {i + 1}
            </span>
            <span>
              <span className="sr-only">{`Step ${i + 1}: `}</span>
              {step}
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{afterInstall}</p>
    </section>
  );
}

function formatRelative(iso: string | null): string {
  if (!iso) return "Never used";
  try {
    return formatDistanceToNow(new Date(iso), { addSuffix: true });
  } catch {
    return iso;
  }
}

export default function ConnectExtensionPage() {
  usePageTitle("Connect Extension");
  const navigate = useNavigate();
  const { currentUser, isDemo, setCurrentUser } = useUser();

  const [tokens, setTokens] = useState<ExtensionTokenInfo[]>([]);
  const [loadingTokens, setLoadingTokens] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [connecting, setConnecting] = useState(false);
  const [revokingId, setRevokingId] = useState<number | "all" | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    kind: "success" | "info" | "error";
    text: string;
  } | null>(null);
  const [manualToken, setManualToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadTokens = useCallback(async () => {
    setLoadingTokens(true);
    setLoadError(null);
    try {
      const list = await listExtensionTokens();
      setTokens(list);
    } catch {
      setLoadError("Couldn't load your active extension connections.");
    } finally {
      setLoadingTokens(false);
    }
  }, []);

  useEffect(() => {
    if (!isDemo) {
      void loadTokens();
    } else {
      setLoadingTokens(false);
    }
  }, [isDemo, loadTokens]);

  const handleConnect = async () => {
    setStatusMessage(null);
    setManualToken(null);
    setCopied(false);
    setConnecting(true);
    try {
      const minted = await mintExtensionToken();
      await loadTokens();

      if (EXTENSION_ID && getChromeRuntime()) {
        const result = await sendMessageToExtension(EXTENSION_ID, {
          type: "PAPERPAL_EXTENSION_TOKEN",
          token: minted.token,
          apiBase: absoluteApiBase(),
          user: currentUser,
        });
        if (result.delivered) {
          setStatusMessage({
            kind: "success",
            text: "Your Chrome extension is connected. Click the PaperPal toolbar icon or press Alt+Shift+P to open the side panel.",
          });
          return;
        }
      }

      // Extension wasn't reachable via chrome.runtime.sendMessage (e.g. opened before install or
      // outside Chrome): show the one-time token so the user can still finish setup or revoke it.
      setManualToken(minted.token);
      setStatusMessage({
        kind: "info",
        text: EXTENSION_ID
          ? "We couldn't reach the PaperPal extension in this browser. Make sure it's installed and enabled, or copy the one-time token below."
          : "Connection token created. Copy the one-time token below — it won't be shown again.",
      });
    } catch (err: unknown) {
      if (axios.isAxiosError<{ detail?: string }>(err)) {
        const status = err.response?.status;
        if (status === 429) {
          setStatusMessage({
            kind: "error",
            text: "You've created too many connection tokens recently. Please wait an hour and try again.",
          });
        } else {
          setStatusMessage({
            kind: "error",
            text: err.response?.data?.detail || "Couldn't connect the extension. Please try again.",
          });
        }
      } else {
        setStatusMessage({
          kind: "error",
          text: "Couldn't reach the server. Please try again.",
        });
      }
    } finally {
      setConnecting(false);
    }
  };

  const handleRevokeOne = async (id: number) => {
    setStatusMessage(null);
    setRevokingId(id);
    const target = tokens.find((t) => t.id === id);
    try {
      await revokeExtensionToken(id);
      setTokens((prev) => prev.filter((t) => t.id !== id));
      setManualToken(null);
      if (EXTENSION_ID && getChromeRuntime()) {
        void sendMessageToExtension(EXTENSION_ID, {
          type: "PAPERPAL_EXTENSION_DISCONNECT",
          tokenPrefix: target?.token_prefix,
        });
      }
      setStatusMessage({
        kind: "info",
        text: "Connection revoked.",
      });
    } catch {
      setStatusMessage({
        kind: "error",
        text: "Couldn't revoke that connection. Please try again.",
      });
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeAll = async () => {
    setStatusMessage(null);
    setRevokingId("all");
    try {
      const { revoked } = await revokeAllExtensionTokens();
      setTokens([]);
      setManualToken(null);
      if (EXTENSION_ID && getChromeRuntime()) {
        void sendMessageToExtension(EXTENSION_ID, {
          type: "PAPERPAL_EXTENSION_DISCONNECT",
        });
      }
      setStatusMessage({
        kind: "info",
        text:
          revoked === 1
            ? "Disconnected 1 extension session."
            : `Disconnected ${revoked} extension sessions.`,
      });
    } catch {
      setStatusMessage({
        kind: "error",
        text: "Couldn't disconnect the extension. Please try again.",
      });
    } finally {
      setRevokingId(null);
    }
  };

  const handleCopyToken = async () => {
    if (!manualToken) return;
    try {
      await navigator.clipboard.writeText(manualToken);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard permission denied */
    }
  };

  const handleSignOutForOAuth = async () => {
    try {
      await logout();
    } catch {
      /* ignore */
    }
    setCurrentUser(null);
    navigate("/login?next=%2Fconnect-extension", { replace: true });
  };

  const name = displayName(currentUser);

  return (
    <div className="h-full w-full overflow-y-auto bg-canvas text-foreground">
      <div className="mx-auto flex min-h-full w-full max-w-[500px] flex-col justify-center px-5 py-8">
        {/* Top mark + Back link */}
        <div className="mb-5 flex items-center justify-between">
          <Link
            to="/library"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>Back to library</span>
          </Link>
          <div className="flex items-center gap-1.5">
            <PaperPalLogo className="size-6" />
            <span className="text-xs font-semibold tracking-tight">PaperPal</span>
          </div>
        </div>

        {/* Main card */}
        <main className="rounded-xl border border-border bg-card p-6 shadow-xs sm:p-7">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-foreground">
              <Puzzle className="size-4" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-foreground">
                Connect Chrome extension
              </h1>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                Save papers and articles, search your library, and ask AI questions right from
                Chrome&apos;s side panel.
              </p>
            </div>
          </div>

          {/* Signed-in identity */}
          {currentUser && (
            <div className="mt-5 flex items-center gap-3 rounded-lg border border-border bg-muted/45 px-3.5 py-2.5">
              <div
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/12 text-xs font-semibold text-primary"
                aria-hidden="true"
              >
                {userInitials(name)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium text-foreground">
                    {name}
                  </span>
                  {isDemo && (
                    <span className="rounded border border-border bg-background px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                      Demo
                    </span>
                  )}
                </div>
                {currentUser.email && (
                  <p className="truncate text-xs text-muted-foreground">
                    {currentUser.email}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Demo account restriction */}
          {isDemo ? (
            <div className="mt-5 space-y-4">
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 px-3.5 py-3 text-sm leading-relaxed text-muted-foreground"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-foreground/70" />
                <p>
                  The shared demo account can&apos;t connect the browser extension. Sign in with
                  Google or GitHub to save papers and articles into your own library.
                </p>
              </div>
              <Button
                type="button"
                variant="default"
                className="h-10 w-full"
                onClick={handleSignOutForOAuth}
              >
                <LogOut className="size-4" aria-hidden="true" />
                <span>Sign out and use Google or GitHub</span>
              </Button>
              <InstallExtensionCard afterInstall="Then sign in with Google or GitHub and come back here to connect it in one click." />
            </div>
          ) : (
            <>
              {/* Status banner */}
              {statusMessage && (
                <div
                  role={statusMessage.kind === "error" ? "alert" : "status"}
                  className={
                    statusMessage.kind === "success"
                      ? "mt-5 flex items-start gap-2.5 rounded-lg border border-primary/25 bg-primary/5 px-3.5 py-2.5 text-sm text-foreground"
                      : statusMessage.kind === "error"
                        ? "mt-5 flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-sm text-destructive"
                        : "mt-5 flex items-start gap-2.5 rounded-lg border border-border bg-muted/50 px-3.5 py-2.5 text-sm text-foreground"
                  }
                >
                  {statusMessage.kind === "success" ? (
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                  ) : (
                    <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  )}
                  <span className="leading-snug">{statusMessage.text}</span>
                </div>
              )}

              {/* One-time manual fallback token (only when extension wasn't directly reachable) */}
              {manualToken && (
                <div className="mt-4 rounded-lg border border-border bg-muted/40 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      One-time extension token
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleCopyToken}
                      className="h-7 px-2.5 text-xs"
                    >
                      {copied ? (
                        <Check className="size-3.5 text-primary" />
                      ) : (
                        <Copy className="size-3.5" />
                      )}
                      <span>{copied ? "Copied" : "Copy"}</span>
                    </Button>
                  </div>
                  <code className="mt-2 block break-all rounded bg-background px-2.5 py-2 font-mono text-xs text-foreground border border-border/80">
                    {manualToken}
                  </code>
                </div>
              )}

              {/* Primary connect action */}
              <div className="mt-5 flex flex-col gap-2.5">
                <Button
                  type="button"
                  variant="default"
                  size="lg"
                  disabled={connecting || revokingId !== null}
                  onClick={handleConnect}
                  className="h-10 w-full"
                >
                  {connecting ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <KeyRound className="size-4" aria-hidden="true" />
                  )}
                  <span>{connecting ? "Connecting…" : "Connect extension"}</span>
                </Button>
                <p className="text-center text-xs leading-relaxed text-muted-foreground">
                  Once connected, click the PaperPal toolbar icon or press{" "}
                  <kbd className="rounded border border-border bg-muted px-1 py-0.5 font-sans text-[11px] font-medium text-foreground">
                    Alt+Shift+P
                  </kbd>{" "}
                  to open the side panel, or{" "}
                  <kbd className="rounded border border-border bg-muted px-1 py-0.5 font-sans text-[11px] font-medium text-foreground">
                    Alt+Shift+S
                  </kbd>{" "}
                  to quick-save a paper or article.
                </p>
              </div>

              <div className="mt-5">
                <InstallExtensionCard afterInstall="Then come back here and press Connect extension." />
              </div>

              {/* Active connections list */}
              <section className="mt-6 border-t border-border pt-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Active connections{" "}
                    {!loadingTokens && (
                      <span className="tabular-nums">({tokens.length})</span>
                    )}
                  </h2>
                  {tokens.length > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={revokingId !== null || connecting}
                      onClick={handleRevokeAll}
                      className="h-7 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      {revokingId === "all" && (
                        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                      )}
                      <span>Disconnect all</span>
                    </Button>
                  )}
                </div>

                {loadingTokens ? (
                  <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    <span>Loading connections…</span>
                  </div>
                ) : loadError ? (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
                    <span>{loadError}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={loadTokens}
                      className="h-7 px-2 text-xs"
                    >
                      <RefreshCw className="size-3" />
                      <span>Retry</span>
                    </Button>
                  </div>
                ) : tokens.length === 0 ? (
                  <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground">
                    No active extension connections yet.
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-border rounded-lg border border-border">
                    {tokens.map((t) => (
                      <li
                        key={t.id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-medium text-foreground">
                            {t.token_prefix}…
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                            Created {formatRelative(t.created_at)} ·{" "}
                            {t.last_used_at
                              ? `Last used ${formatRelative(t.last_used_at)}`
                              : "Never used"}
                          </div>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={revokingId !== null || connecting}
                          onClick={() => handleRevokeOne(t.id)}
                          aria-label={`Revoke connection ${t.token_prefix}`}
                          className="h-7 shrink-0 px-2 text-xs text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        >
                          {revokingId === t.id ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          )}
                          <span>Revoke</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
                  What the extension sends: see{" "}
                  <Link
                    to="/privacy#chrome-extension"
                    className="font-medium text-foreground/80 underline-offset-4 transition-colors hover:text-foreground hover:underline"
                  >
                    Privacy
                  </Link>
                  .
                </p>
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
