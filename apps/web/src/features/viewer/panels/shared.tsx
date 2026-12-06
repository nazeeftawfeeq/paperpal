/**
 * Pieces the AI and chat tabs share: page citation chips, the composer, the question bubble,
 * empty states, a confirm dialog, and `PanelActions`, which puts a panel's own buttons (its ⋯
 * menu) into the panel header that shell/RightPanel draws.
 */
import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, ArrowUp, Loader2, Quote, Square, X } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/utils";
import { useGoToPage } from "../navigation/useGoToPage";

export { ConfirmDialog } from "../../../components/ui/confirm-dialog";

/** Pages a message cites: "page 5" / "Page 7" in its text, plus an explicit reference. */
// eslint-disable-next-line react-refresh/only-export-components
export function pageReferences(text: string, explicit?: number | null): number[] {
  const pages = new Set([...text.matchAll(/\b[Pp](?:age|\.)\s?(\d{1,5})\b/g)].map((m) => Number(m[1])));
  if (explicit) pages.add(explicit);
  return [...pages].filter((n) => n > 0).sort((a, b) => a - b);
}

/** Buttons that take the reader to the pages a message cites. */
export function PageChips({ pages, className }: { pages: number[]; className?: string }) {
  const goToPage = useGoToPage();
  if (!pages.length) return null;
  return (
    <div className={cn("mt-2 flex flex-wrap gap-1", className)}>
      {pages.map((page) => (
        <button
          key={page}
          type="button"
          onClick={() => goToPage(page)}
          className="rounded-full border border-border bg-background px-2 py-0.5 text-xs font-medium text-foreground/80 transition-colors hover:border-primary hover:text-primary"
        >
          p. {page} →
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:size-6">
        {icon}
      </div>
      <p className="text-sm font-medium">{title}</p>
      {children && <div className="text-xs text-muted-foreground">{children}</div>}
    </div>
  );
}

/** Standard centred error state for side panels when an initial fetch fails. */
export function PanelErrorState({
  title,
  description = "Check your connection and try again.",
  onRetry,
}: {
  title: string;
  description?: string;
  onRetry?: () => void;
}) {
  return (
    <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <AlertCircle className="size-6 text-destructive" aria-hidden />
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-xs text-xs text-muted-foreground">{description}</p>
      {onRetry && (
        <Button size="sm" variant="outline" className="mt-1" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

/** A quoted passage: in a question bubble, or as the removable chip above the composer. */
export function QuoteBlock({ text, className, lines = 3 }: { text: string; className?: string; lines?: number }) {
  return (
    <p
      className={cn("border-l-2 border-foreground/25 pl-2 text-muted-foreground italic", className)}
      style={{ display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical", overflow: "hidden" }}
    >
      {text}
    </p>
  );
}

/** Your own message: a quiet bubble on the right, with the passage it quotes above it. */
export function UserBubble({ children, quote, className }: { children: ReactNode; quote?: string; className?: string }) {
  return (
    <div
      className={cn(
        "ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-muted px-3.5 py-2 text-sm whitespace-pre-wrap text-foreground",
        className,
      )}
    >
      {quote && <QuoteBlock text={quote} className="mb-1.5 text-xs" />}
      {children}
    </div>
  );
}

/**
 * A rounded, growing text box with the send button (and `extra`, such as the mic) inside it.
 * Enter sends, Shift+Enter makes a new line. `quote` is a passage shown as a removable chip at
 * the top of the box; with one, the box may be sent empty.
 */
export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  busy,
  placeholder,
  autoFocusKey,
  toolbar,
  extra,
  hint,
  quote,
  onRemoveQuote,
  maxLength = 1000,
  disabled = false,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  /** When provided and `busy` is true, swaps the send button for a Stop button. */
  onStop?: () => void;
  busy?: boolean;
  placeholder: string;
  /** Focus the box whenever this changes (a passage handed over from a selection). */
  autoFocusKey?: unknown;
  /** Optional left-side controls tucked into the bottom action row of the composer card. */
  toolbar?: ReactNode;
  extra?: ReactNode;
  /** A line under the box (who sees the messages). */
  hint?: string;
  quote?: string | null;
  onRemoveQuote?: () => void;
  maxLength?: number;
  /** Nothing can be sent right now (e.g. AI is paused, or today's questions are used up). */
  disabled?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const canSend = !busy && !disabled && (!!value.trim() || !!quote);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [value]);
  useEffect(() => {
    if (autoFocusKey) ref.current?.focus();
  }, [autoFocusKey]);

  const actions = (
    <div className="flex shrink-0 items-center gap-1">
      {extra}
      {busy && onStop ? (
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          className="rounded-full"
          aria-label="Stop generating"
          onClick={onStop}
        >
          <Square className="size-3 fill-current" />
        </Button>
      ) : (
        <Button size="icon-sm" className="rounded-full" aria-label="Send" disabled={!canSend} onClick={onSend}>
          {busy ? <Loader2 className="animate-spin" /> : <ArrowUp />}
        </Button>
      )}
    </div>
  );

  return (
    <div className="bg-background px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <div
        className={cn(
          "border border-input bg-card shadow-xs transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/25",
          toolbar ? "rounded-2xl" : "rounded-3xl",
        )}
      >
        {quote && (
          <div className="mx-2 mt-2 flex items-start gap-2 rounded-xl bg-muted py-1.5 pr-1 pl-2.5" data-testid="quote-chip">
            <Quote className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <QuoteBlock text={quote} lines={2} className="min-w-0 flex-1 border-0 pl-0 text-xs" />
            <Button variant="ghost" size="icon-sm" className="size-6 rounded-full" aria-label="Remove the quoted passage" onClick={onRemoveQuote}>
              <X className="size-3.5" />
            </Button>
          </div>
        )}
        {toolbar ? (
          <>
            <div className="px-3.5 pt-2.5 pb-1">
              <textarea
                ref={ref}
                rows={1}
                value={value}
                maxLength={maxLength}
                aria-label={placeholder}
                placeholder={placeholder}
                disabled={busy || disabled}
                onChange={(e) => onChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (canSend) onSend();
                  }
                }}
                className="block max-h-40 min-h-7 w-full resize-none bg-transparent text-sm leading-relaxed outline-none focus:outline-none focus-visible:outline-none placeholder:text-muted-foreground"
              />
            </div>
            <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-1">
              <div className="flex min-w-0 items-center gap-1.5">{toolbar}</div>
              {actions}
            </div>
          </>
        ) : (
          <div className="flex items-end gap-1 p-1.5 pl-3">
            <textarea
              ref={ref}
              rows={1}
              value={value}
              maxLength={maxLength}
              aria-label={placeholder}
              placeholder={placeholder}
              disabled={busy || disabled}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (canSend) onSend();
                }
              }}
              className="max-h-40 min-h-9 flex-1 resize-none bg-transparent py-2 text-sm outline-none focus:outline-none focus-visible:outline-none placeholder:text-muted-foreground"
            />
            {actions}
          </div>
        )}
      </div>
      {hint && <p className="mt-1.5 px-2 text-center text-[11px] leading-tight text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Where the open panel's header keeps room for the panel's own buttons (shell/RightPanel). */
// eslint-disable-next-line react-refresh/only-export-components
export const PanelActionsSlot = createContext<HTMLElement | null>(null);

/** A panel's own buttons, drawn in the header of the panel (or the phone sheet) around it. */
export function PanelActions({ children }: { children: ReactNode }) {
  const slot = useContext(PanelActionsSlot);
  return slot ? createPortal(children, slot) : null;
}
