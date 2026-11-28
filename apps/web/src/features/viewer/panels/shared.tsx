/**
 * Pieces the AI and chat tabs share: page citation chips, the composer, the question bubble,
 * empty states, a confirm dialog, and `PanelActions`, which puts a panel's own buttons (its ⋯
 * menu) into the panel header that shell/RightPanel draws.
 */
import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, ArrowUp, Loader2, Quote, Square, X } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../../components/ui/dialog";
import { cn } from "../../../lib/utils";
import { useGoToPage } from "../navigation/useGoToPage";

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
    <div className={cn("tw:mt-2 tw:flex tw:flex-wrap tw:gap-1", className)}>
      {pages.map((page) => (
        <button
          key={page}
          type="button"
          onClick={() => goToPage(page)}
          className="tw:rounded-full tw:border tw:border-border tw:bg-background tw:px-2 tw:py-0.5 tw:text-xs tw:font-medium tw:text-foreground/80 tw:transition-colors tw:hover:border-primary tw:hover:text-primary"
        >
          p. {page} →
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="tw:flex tw:h-full tw:flex-col tw:items-center tw:justify-center tw:gap-2 tw:px-6 tw:py-10 tw:text-center">
      <div className="tw:flex tw:size-12 tw:items-center tw:justify-center tw:rounded-full tw:bg-muted tw:text-muted-foreground tw:[&_svg]:size-6">
        {icon}
      </div>
      <p className="tw:text-sm tw:font-medium">{title}</p>
      {children && <div className="tw:text-xs tw:text-muted-foreground">{children}</div>}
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
    <div role="alert" className="tw:flex tw:flex-1 tw:flex-col tw:items-center tw:justify-center tw:gap-2 tw:p-6 tw:text-center">
      <AlertCircle className="tw:size-6 tw:text-destructive" aria-hidden />
      <p className="tw:text-sm tw:font-medium">{title}</p>
      <p className="tw:max-w-xs tw:text-xs tw:text-muted-foreground">{description}</p>
      {onRetry && (
        <Button size="sm" variant="outline" className="tw:mt-1" onClick={onRetry}>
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
      className={cn("tw:border-l-2 tw:border-foreground/25 tw:pl-2 tw:text-muted-foreground tw:italic", className)}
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
        "tw:ml-auto tw:w-fit tw:max-w-[85%] tw:rounded-2xl tw:rounded-br-md tw:bg-muted tw:px-3.5 tw:py-2 tw:text-sm tw:whitespace-pre-wrap tw:text-foreground",
        className,
      )}
    >
      {quote && <QuoteBlock text={quote} className="tw:mb-1.5 tw:text-xs" />}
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

  return (
    <div className="tw:bg-background tw:px-3 tw:pt-2 tw:pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <div className="tw:rounded-3xl tw:border tw:border-input tw:bg-card tw:shadow-xs tw:transition-[border-color,box-shadow] tw:focus-within:border-ring tw:focus-within:ring-[3px] tw:focus-within:ring-ring/25">
        {quote && (
          <div className="tw:mx-2 tw:mt-2 tw:flex tw:items-start tw:gap-2 tw:rounded-2xl tw:bg-muted tw:py-1.5 tw:pr-1 tw:pl-2.5" data-testid="quote-chip">
            <Quote className="tw:mt-0.5 tw:size-3.5 tw:shrink-0 tw:text-muted-foreground" aria-hidden />
            <QuoteBlock text={quote} lines={2} className="tw:min-w-0 tw:flex-1 tw:border-0 tw:pl-0 tw:text-xs" />
            <Button variant="ghost" size="icon-sm" className="tw:size-6 tw:rounded-full" aria-label="Remove the quoted passage" onClick={onRemoveQuote}>
              <X className="tw:size-3.5" />
            </Button>
          </div>
        )}
        <div className="tw:flex tw:items-end tw:gap-1 tw:p-1.5 tw:pl-3">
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
            className="tw:max-h-40 tw:min-h-9 tw:flex-1 tw:resize-none tw:bg-transparent tw:py-2 tw:text-sm tw:outline-none tw:focus:outline-none tw:focus-visible:outline-none tw:placeholder:text-muted-foreground"
          />
          {extra}
          {busy && onStop ? (
            <Button
              type="button"
              variant="secondary"
              size="icon-sm"
              className="tw:rounded-full"
              aria-label="Stop generating"
              onClick={onStop}
            >
              <Square className="tw:size-3 tw:fill-current" />
            </Button>
          ) : (
            <Button size="icon-sm" className="tw:rounded-full" aria-label="Send" disabled={!canSend} onClick={onSend}>
              {busy ? <Loader2 className="tw:animate-spin" /> : <ArrowUp />}
            </Button>
          )}
        </div>
      </div>
      {hint && <p className="tw:mt-1.5 tw:px-2 tw:text-center tw:text-[11px] tw:leading-tight tw:text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** A yes/no dialog for something that can't be undone (instead of `window.confirm`). */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="tw:sm:max-w-sm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              onOpenChange(false);
              onConfirm();
            }}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
