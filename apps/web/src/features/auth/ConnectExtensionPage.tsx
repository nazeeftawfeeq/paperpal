import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { Link, useNavigate } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  LogOut,
  Puzzle,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Button } from "../../components/ui/button";
import { useUser } from "../../contexts/useUser";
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

function formatRelative(iso: string | null): string {
  if (!iso) return "Never used";
  try {
    return formatDistanceToNow(new Date(iso), { addSuffix: true });
  } catch {
    return iso;
  }
}

export default function ConnectExtensionPage() {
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
            text: "Your Chrome extension is connected. You can close this tab and return to the extension.",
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
    <div className="pp-ui tw:h-full tw:w-full tw:overflow-y-auto tw:bg-canvas tw:text-foreground">
      <div className="tw:mx-auto tw:flex tw:min-h-full tw:w-full tw:max-w-[500px] tw:flex-col tw:justify-center tw:px-5 tw:py-8">
        {/* Top mark + Back link */}
        <div className="tw:mb-5 tw:flex tw:items-center tw:justify-between">
          <Link
            to="/library"
            className="tw:inline-flex tw:items-center tw:gap-1.5 tw:text-xs tw:font-medium tw:text-muted-foreground tw:transition-colors tw:hover:text-foreground"
          >
            <ArrowLeft className="tw:size-3.5" aria-hidden="true" />
            <span>Back to library</span>
          </Link>
          <div className="tw:flex tw:items-center tw:gap-1.5">
            <span className="tw:inline-flex tw:size-6 tw:items-center tw:justify-center tw:rounded-md tw:bg-primary/10 tw:text-primary">
              <BookOpen className="tw:size-3.5" aria-hidden="true" />
            </span>
            <span className="tw:text-xs tw:font-semibold tw:tracking-tight">PaperPal</span>
          </div>
        </div>

        {/* Main card */}
        <main className="tw:rounded-xl tw:border tw:border-border tw:bg-card tw:p-6 tw:shadow-xs tw:sm:p-7">
          <div className="tw:flex tw:items-start tw:gap-3">
            <span className="tw:mt-0.5 tw:inline-flex tw:size-9 tw:shrink-0 tw:items-center tw:justify-center tw:rounded-lg tw:border tw:border-border tw:bg-muted tw:text-foreground">
              <Puzzle className="tw:size-4" aria-hidden="true" />
            </span>
            <div>
              <h1 className="tw:text-lg tw:font-semibold tw:tracking-tight tw:text-foreground">
                Connect Chrome extension
              </h1>
              <p className="tw:mt-1 tw:text-sm tw:leading-relaxed tw:text-muted-foreground">
                Clip web pages, search your library, and ask questions about articles from Chrome.
              </p>
            </div>
          </div>

          {/* Signed-in identity */}
          {currentUser && (
            <div className="tw:mt-5 tw:flex tw:items-center tw:gap-3 tw:rounded-lg tw:border tw:border-border tw:bg-muted/45 tw:px-3.5 tw:py-2.5">
              <div
                className="tw:flex tw:size-8 tw:shrink-0 tw:items-center tw:justify-center tw:rounded-full tw:bg-primary/12 tw:text-xs tw:font-semibold tw:text-primary"
                aria-hidden="true"
              >
                {userInitials(name)}
              </div>
              <div className="tw:min-w-0 tw:flex-1">
                <div className="tw:flex tw:items-center tw:gap-2">
                  <span className="tw:truncate tw:text-sm tw:font-medium tw:text-foreground">
                    {name}
                  </span>
                  {isDemo && (
                    <span className="tw:rounded tw:border tw:border-border tw:bg-background tw:px-1.5 tw:py-0.5 tw:text-[11px] tw:font-medium tw:text-muted-foreground">
                      Demo
                    </span>
                  )}
                </div>
                {currentUser.email && (
                  <p className="tw:truncate tw:text-xs tw:text-muted-foreground">
                    {currentUser.email}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Demo account restriction */}
          {isDemo ? (
            <div className="tw:mt-5 tw:space-y-4">
              <div
                role="alert"
                className="tw:flex tw:items-start tw:gap-2.5 tw:rounded-lg tw:border tw:border-border tw:bg-muted/40 tw:px-3.5 tw:py-3 tw:text-sm tw:leading-relaxed tw:text-muted-foreground"
              >
                <AlertCircle className="tw:mt-0.5 tw:size-4 tw:shrink-0 tw:text-foreground/70" />
                <p>
                  The shared demo account can&apos;t connect the browser extension. Sign in with
                  Google or GitHub to clip pages into your own library.
                </p>
              </div>
              <Button
                type="button"
                variant="default"
                className="tw:h-10 tw:w-full"
                onClick={handleSignOutForOAuth}
              >
                <LogOut className="tw:size-4" aria-hidden="true" />
                <span>Sign out and use Google or GitHub</span>
              </Button>
            </div>
          ) : (
            <>
              {/* Status banner */}
              {statusMessage && (
                <div
                  role={statusMessage.kind === "error" ? "alert" : "status"}
                  className={
                    statusMessage.kind === "success"
                      ? "tw:mt-5 tw:flex tw:items-start tw:gap-2.5 tw:rounded-lg tw:border tw:border-primary/25 tw:bg-primary/5 tw:px-3.5 tw:py-2.5 tw:text-sm tw:text-foreground"
                      : statusMessage.kind === "error"
                        ? "tw:mt-5 tw:flex tw:items-start tw:gap-2.5 tw:rounded-lg tw:border tw:border-destructive/30 tw:bg-destructive/5 tw:px-3.5 tw:py-2.5 tw:text-sm tw:text-destructive"
                        : "tw:mt-5 tw:flex tw:items-start tw:gap-2.5 tw:rounded-lg tw:border tw:border-border tw:bg-muted/50 tw:px-3.5 tw:py-2.5 tw:text-sm tw:text-foreground"
                  }
                >
                  {statusMessage.kind === "success" ? (
                    <CheckCircle2 className="tw:mt-0.5 tw:size-4 tw:shrink-0 tw:text-primary" />
                  ) : (
                    <AlertCircle className="tw:mt-0.5 tw:size-4 tw:shrink-0" />
                  )}
                  <span className="tw:leading-snug">{statusMessage.text}</span>
                </div>
              )}

              {/* One-time manual fallback token (only when extension wasn't directly reachable) */}
              {manualToken && (
                <div className="tw:mt-4 tw:rounded-lg tw:border tw:border-border tw:bg-muted/40 tw:p-3">
                  <div className="tw:flex tw:items-center tw:justify-between tw:gap-2">
                    <span className="tw:text-xs tw:font-medium tw:text-muted-foreground">
                      One-time extension token
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleCopyToken}
                      className="pp-compact tw:h-7 tw:px-2.5 tw:text-xs"
                    >
                      {copied ? (
                        <Check className="tw:size-3.5 tw:text-primary" />
                      ) : (
                        <Copy className="tw:size-3.5" />
                      )}
                      <span>{copied ? "Copied" : "Copy"}</span>
                    </Button>
                  </div>
                  <code className="tw:mt-2 tw:block tw:break-all tw:rounded tw:bg-background tw:px-2.5 tw:py-2 tw:font-mono tw:text-xs tw:text-foreground tw:border tw:border-border/80">
                    {manualToken}
                  </code>
                </div>
              )}

              {/* Primary connect action */}
              <div className="tw:mt-5 tw:flex tw:flex-col tw:gap-2.5">
                <Button
                  type="button"
                  variant="default"
                  size="lg"
                  disabled={connecting || revokingId !== null}
                  onClick={handleConnect}
                  className="tw:h-10 tw:w-full"
                >
                  {connecting ? (
                    <Loader2 className="tw:size-4 tw:animate-spin" aria-hidden="true" />
                  ) : (
                    <KeyRound className="tw:size-4" aria-hidden="true" />
                  )}
                  <span>{connecting ? "Connecting…" : "Connect extension"}</span>
                </Button>
              </div>

              {/* Active connections list */}
              <section className="tw:mt-6 tw:border-t tw:border-border tw:pt-5">
                <div className="tw:flex tw:items-center tw:justify-between tw:gap-2">
                  <h2 className="tw:text-xs tw:font-semibold tw:uppercase tw:tracking-wider tw:text-muted-foreground">
                    Active connections{" "}
                    {!loadingTokens && (
                      <span className="tw:tabular-nums">({tokens.length})</span>
                    )}
                  </h2>
                  {tokens.length > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={revokingId !== null || connecting}
                      onClick={handleRevokeAll}
                      className="pp-compact tw:h-7 tw:px-2 tw:text-xs tw:text-destructive tw:hover:bg-destructive/10 tw:hover:text-destructive"
                    >
                      {revokingId === "all" && (
                        <Loader2 className="tw:size-3 tw:animate-spin" aria-hidden="true" />
                      )}
                      <span>Disconnect all</span>
                    </Button>
                  )}
                </div>

                {loadingTokens ? (
                  <div className="tw:mt-3 tw:flex tw:items-center tw:gap-2 tw:text-xs tw:text-muted-foreground">
                    <Loader2 className="tw:size-3.5 tw:animate-spin" aria-hidden="true" />
                    <span>Loading connections…</span>
                  </div>
                ) : loadError ? (
                  <div className="tw:mt-3 tw:flex tw:items-center tw:justify-between tw:gap-2 tw:rounded-lg tw:border tw:border-border tw:bg-muted/40 tw:px-3 tw:py-2.5 tw:text-xs tw:text-muted-foreground">
                    <span>{loadError}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={loadTokens}
                      className="pp-compact tw:h-7 tw:px-2 tw:text-xs"
                    >
                      <RefreshCw className="tw:size-3" />
                      <span>Retry</span>
                    </Button>
                  </div>
                ) : tokens.length === 0 ? (
                  <p className="tw:mt-2.5 tw:text-xs tw:leading-relaxed tw:text-muted-foreground">
                    No active extension connections yet.
                  </p>
                ) : (
                  <ul className="tw:mt-3 tw:divide-y tw:divide-border tw:rounded-lg tw:border tw:border-border">
                    {tokens.map((t) => (
                      <li
                        key={t.id}
                        className="tw:flex tw:items-center tw:justify-between tw:gap-3 tw:px-3 tw:py-2.5"
                      >
                        <div className="tw:min-w-0">
                          <div className="tw:font-mono tw:text-xs tw:font-medium tw:text-foreground">
                            {t.token_prefix}…
                          </div>
                          <div className="tw:mt-0.5 tw:text-[11px] tw:text-muted-foreground tw:tabular-nums">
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
                          className="pp-compact tw:h-7 tw:shrink-0 tw:px-2 tw:text-xs tw:text-muted-foreground tw:hover:bg-destructive/10 tw:hover:text-destructive"
                        >
                          {revokingId === t.id ? (
                            <Loader2 className="tw:size-3.5 tw:animate-spin" aria-hidden="true" />
                          ) : (
                            <Trash2 className="tw:size-3.5" aria-hidden="true" />
                          )}
                          <span>Revoke</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
