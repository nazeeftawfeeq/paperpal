import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  LogOut,
  Monitor,
  Moon,
  RefreshCw,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { storage, STORAGE_KEYS } from '../../shared/api/client';
import {
  loadThemePreference,
  saveThemePreference,
  THEME_STORAGE_KEY,
  type ThemePreference,
} from '../../shared/theme';
import type { InPagePillMode, QuotaEntry, UsageSummary, User } from '../../shared/types/api';
import {
  formatBytes,
  formatQuotaPair,
  formatQuotaSummary,
  formatResetTime,
} from '../hooks/useUsage';

interface FooterBarProps {
  user: User | null;
  offline?: boolean;
  usage: UsageSummary | null;
  loadingUsage: boolean;
  onRefreshUsage: () => void;
  onDisconnect: () => Promise<void>;
}

const PILL_MODE_OPTIONS: ReadonlyArray<{
  value: InPagePillMode;
  label: string;
  description: string;
}> = [
  {
    value: 'academic_only',
    label: 'Academic papers only',
    description: 'Quiet default — research paper pages & Google Scholar',
  },
  {
    value: 'papers_and_articles',
    label: 'Papers & articles',
    description: 'Also show the floating button on blogs & long-form articles',
  },
  {
    value: 'off',
    label: 'Off',
    description: 'Use toolbar icon, shortcuts, or right-click menu',
  },
];

const NEXT_THEME: Record<ThemePreference, ThemePreference> = {
  system: 'light',
  light: 'dark',
  dark: 'system',
};

const THEME_LABEL: Record<ThemePreference, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
};

function userDisplayName(user: User | null): string {
  if (!user) return 'Connected';
  const full = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return full || user.username || user.email || 'Connected';
}

function QuotaRow({ label, entry }: { label: string; entry: QuotaEntry }) {
  const isBytes = entry.unit === 'bytes';
  const usedLabel = isBytes ? formatBytes(entry.used) : String(entry.used);
  const limitLabel =
    entry.limit === null || entry.limit === undefined
      ? '∞'
      : isBytes
        ? formatBytes(entry.limit)
        : String(entry.limit);

  const pct =
    entry.limit && entry.limit > 0
      ? Math.min(100, Math.round((entry.used / entry.limit) * 100))
      : 0;
  const nearLimit = entry.limit !== null && entry.limit > 0 && pct >= 85;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-muted-foreground">{label}</span>
        <span className={`font-medium tabular-nums ${nearLimit ? 'text-warning' : 'text-foreground'}`}>
          {usedLabel} / {limitLabel}
        </span>
      </div>
      {entry.limit !== null && entry.limit > 0 && (
        <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
          <div
            className={`h-full rounded-full transition-all ${
              pct >= 100 ? 'bg-destructive' : nearLimit ? 'bg-warning' : 'bg-primary'
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  );
}

export function FooterBar({
  user,
  offline = false,
  usage,
  loadingUsage,
  onRefreshUsage,
  onDisconnect,
}: FooterBarProps) {
  const [openPopover, setOpenPopover] = useState<'none' | 'quota' | 'settings'>('none');
  const [themePref, setThemePref] = useState<ThemePreference>('system');
  const [pillMode, setPillMode] = useState<InPagePillMode>('academic_only');
  const [mutedOrigins, setMutedOrigins] = useState<string[]>([]);
  const [disconnecting, setDisconnecting] = useState(false);

  const footerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    void Promise.all([
      loadThemePreference(),
      storage.getPillMode(),
      storage.getMutedOrigins(),
    ]).then(([theme, mode, muted]) => {
      setThemePref(theme);
      setPillMode(mode);
      setMutedOrigins(muted);
    });

    const handleStorageChange = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      if (changes[THEME_STORAGE_KEY]) {
        const val = changes[THEME_STORAGE_KEY].newValue;
        if (val === 'system' || val === 'light' || val === 'dark') {
          setThemePref(val);
        }
      }
      if (changes[STORAGE_KEYS.PILL_MODE]) {
        const val = changes[STORAGE_KEYS.PILL_MODE].newValue;
        if (val === 'papers_and_articles' || val === 'academic_only' || val === 'off') {
          setPillMode(val);
        }
      }
      if (changes[STORAGE_KEYS.MUTED_ORIGINS]) {
        const val = changes[STORAGE_KEYS.MUTED_ORIGINS].newValue;
        setMutedOrigins(Array.isArray(val) ? (val as string[]) : []);
      }
    };

    chrome.storage?.onChanged?.addListener(handleStorageChange);
    return () => {
      chrome.storage?.onChanged?.removeListener(handleStorageChange);
    };
  }, []);

  // Close popovers on outside click or Escape
  useEffect(() => {
    if (openPopover === 'none') return;

    const handleMouseDown = (e: MouseEvent) => {
      if (footerRef.current && !footerRef.current.contains(e.target as Node)) {
        setOpenPopover('none');
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenPopover('none');
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openPopover]);

  const handleCycleTheme = async () => {
    const next = NEXT_THEME[themePref];
    setThemePref(next);
    await saveThemePreference(next);
  };

  const handlePillModeChange = async (next: InPagePillMode) => {
    setPillMode(next);
    await storage.setPillMode(next);
  };

  const handleUnmuteOrigin = async (origin: string) => {
    const updated = await storage.removeMutedOrigin(origin);
    setMutedOrigins(updated);
  };

  const handleDisconnectClick = async () => {
    if (disconnecting) return;
    setDisconnecting(true);
    try {
      await onDisconnect();
    } finally {
      setDisconnecting(false);
      setOpenPopover('none');
    }
  };

  const quotaPillText = formatQuotaSummary(usage);
  const resetText = formatResetTime(usage?.resets_at);
  const displayName = userDisplayName(user);

  const ThemeIcon = themePref === 'dark' ? Moon : themePref === 'light' ? Sun : Monitor;

  return (
    <footer
      ref={footerRef}
      className="relative shrink-0 border-t border-border bg-card/60 px-3 py-1.5"
    >
      {/* Quota breakdown popover */}
      {openPopover === 'quota' && usage && (
        <div
          role="dialog"
          aria-label="Usage and quotas"
          className="absolute right-2.5 bottom-full left-2.5 z-30 mb-1.5 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-lg"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-foreground">Usage &amp; Quotas</h3>
              {resetText && (
                <p className="text-[10.5px] text-muted-foreground">{resetText}</p>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onRefreshUsage}
                aria-label="Refresh usage"
                title="Refresh usage"
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <RefreshCw
                  className={`size-3 ${loadingUsage ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                onClick={() => setOpenPopover('none')}
                aria-label="Close usage popover"
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>

          {usage.exempt && (
            <p className="mb-2 rounded bg-primary/10 px-2 py-1 text-[11px] font-medium text-primary">
              Staff account · unlimited quotas
            </p>
          )}
          {usage.shared_pool && (
            <p className="mb-2 rounded bg-muted px-2 py-1 text-[11px] text-muted-foreground">
              Demo account · shared daily pool
            </p>
          )}
          {!usage.ai.enabled && (
            <p className="mb-2 flex items-start gap-1.5 rounded border border-warning/35 bg-warning/10 px-2 py-1.5 text-[11px] text-foreground">
              <AlertCircle className="mt-0.5 size-3 shrink-0 text-warning" aria-hidden="true" />
              <span>{usage.ai.message || 'AI features are temporarily paused.'}</span>
            </p>
          )}

          <div className="space-y-2">
            <QuotaRow label="AI questions (today)" entry={usage.quotas.ai_questions} />
            <QuotaRow label="Articles saved (today)" entry={usage.quotas.clips} />
            <QuotaRow label="Library papers" entry={usage.quotas.documents} />
            <QuotaRow label="Storage" entry={usage.quotas.storage} />
            <QuotaRow label="OCR pages" entry={usage.quotas.ocr_pages} />
          </div>

          <p className="mt-2.5 border-t border-border pt-2 text-[10.5px] text-muted-foreground">
            Max PDF upload: {usage.limits.max_upload_mb} MB · {formatQuotaPair(usage.quotas.voice)}{' '}
            voice today
          </p>
        </div>
      )}

      {/* Settings popover */}
      {openPopover === 'settings' && (
        <div
          role="dialog"
          aria-label="Extension settings"
          className="absolute right-2.5 bottom-full left-2.5 z-30 mb-1.5 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-lg"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-foreground">Extension Settings</h3>
            <button
              type="button"
              onClick={() => setOpenPopover('none')}
              aria-label="Close settings"
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>

          {/* 3-way In-page button mode */}
          <fieldset className="space-y-1.5">
            <legend className="text-[11px] font-medium text-muted-foreground">
              In-page save button
            </legend>
            <div className="space-y-1">
              {PILL_MODE_OPTIONS.map((opt) => {
                const selected = pillMode === opt.value;
                return (
                  <label
                    key={opt.value}
                    className={`flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-1.5 transition-colors ${
                      selected
                        ? 'border-primary/40 bg-primary/8'
                        : 'border-border bg-background/60 hover:bg-accent/50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="inPagePillMode"
                      value={opt.value}
                      checked={selected}
                      onChange={() => void handlePillModeChange(opt.value)}
                      className="mt-0.5 size-3.5 accent-primary"
                    />
                    <span className="min-w-0">
                      <span className="block text-[11.5px] font-medium text-foreground">
                        {opt.label}
                      </span>
                      <span className="block text-[10.5px] text-muted-foreground">
                        {opt.description}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {/* Muted sites */}
          <div className="mt-3 border-t border-border pt-2.5">
            <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">
              Hidden on sites
            </p>
            {mutedOrigins.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">No muted sites</p>
            ) : (
              <ul className="max-h-24 space-y-1 overflow-y-auto">
                {mutedOrigins.map((origin) => (
                  <li
                    key={origin}
                    className="flex items-center justify-between gap-2 rounded bg-muted/60 px-2 py-1 text-[11px] text-foreground"
                  >
                    <span className="truncate font-mono text-[10.5px]">{origin}</span>
                    <button
                      type="button"
                      onClick={() => void handleUnmuteOrigin(origin)}
                      aria-label={`Unmute ${origin}`}
                      title="Show button on this site again"
                      className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                    >
                      <X className="size-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Disconnect */}
          <div className="mt-3 border-t border-border pt-2.5">
            <button
              type="button"
              onClick={() => void handleDisconnectClick()}
              disabled={disconnecting}
              className="inline-flex h-7 w-full items-center justify-center gap-1.5 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
            >
              {disconnecting ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <LogOut className="size-3.5" aria-hidden="true" />
              )}
              <span>Disconnect account</span>
            </button>
          </div>
        </div>
      )}

      {/* Footer row */}
      <div className="flex items-center justify-between gap-2">
        {/* Left: connection dot + user display name */}
        <div
          className="flex min-w-0 items-center gap-1.5"
          title={offline ? `${displayName} (offline)` : displayName}
        >
          <span
            className={`size-2 shrink-0 rounded-full ${offline ? 'bg-warning' : 'bg-success'}`}
            aria-hidden="true"
          />
          <span className="truncate text-[11px] font-medium text-muted-foreground">
            {displayName}
          </span>
        </div>

        {/* Right: quota pill, theme toggle, settings */}
        <div className="flex shrink-0 items-center gap-1">
          {quotaPillText && (
            <button
              type="button"
              onClick={() => setOpenPopover((prev) => (prev === 'quota' ? 'none' : 'quota'))}
              aria-expanded={openPopover === 'quota'}
              title="View usage and daily quotas"
              className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums transition-colors ${
                openPopover === 'quota'
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground'
              }`}
            >
              {quotaPillText}
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleCycleTheme()}
            aria-label={`Theme: ${THEME_LABEL[themePref]}`}
            title={`Theme: ${THEME_LABEL[themePref]} (click to switch)`}
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ThemeIcon className="size-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setOpenPopover((prev) => (prev === 'settings' ? 'none' : 'settings'))}
            aria-expanded={openPopover === 'settings'}
            aria-label="Extension settings"
            title="Extension settings"
            className={`inline-flex size-6 items-center justify-center rounded-md transition-colors ${
              openPopover === 'settings'
                ? 'bg-accent text-foreground'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground'
            }`}
          >
            <Settings className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </footer>
  );
}
