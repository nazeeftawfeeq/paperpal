/** Pieces the AI and chat tabs share: page citation chips, the composer, empty states. */
import { useEffect, useRef, type ReactNode } from "react";
import { ArrowUp, Loader2 } from "lucide-react";

import { Button } from "../../../components/ui/button";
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

/** A growing textarea with a send button. Enter sends, Shift+Enter makes a new line. */
export function Composer({
  value,
  onChange,
  onSend,
  busy,
  placeholder,
  autoFocusKey,
  extra,
  maxLength = 1000,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  busy?: boolean;
  placeholder: string;
  /** Focus the box whenever this changes (a question handed over from a selection). */
  autoFocusKey?: unknown;
  extra?: ReactNode;
  maxLength?: number;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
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
    <div className="tw:border-t tw:border-border tw:bg-background tw:p-3 tw:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="tw:flex tw:items-end tw:gap-2 tw:rounded-xl tw:border tw:border-input tw:bg-background tw:p-1.5 tw:shadow-xs tw:focus-within:border-ring tw:focus-within:ring-[3px] tw:focus-within:ring-ring/30">
        <textarea
          ref={ref}
          rows={1}
          value={value}
          maxLength={maxLength}
          placeholder={placeholder}
          disabled={busy}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (value.trim() && !busy) onSend();
            }
          }}
          className="tw:max-h-40 tw:min-h-9 tw:flex-1 tw:resize-none tw:bg-transparent tw:px-2 tw:py-1.5 tw:text-sm tw:outline-none tw:placeholder:text-muted-foreground"
        />
        {extra}
        <Button size="icon-sm" className="tw:rounded-lg" aria-label="Send" disabled={busy || !value.trim()} onClick={onSend}>
          {busy ? <Loader2 className="tw:animate-spin" /> : <ArrowUp />}
        </Button>
      </div>
    </div>
  );
}
