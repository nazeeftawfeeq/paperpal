/**
 * Editorial pill toggle for "Cross-check with My Library", shared by the PDF Viewer (`AIPanel`)
 * and the Editorial Article Reader (`ArticleRightRail`).
 */
import { Check, Library } from "lucide-react";

import { Tip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/utils";

export function LibraryToggle({
  checked,
  onChange,
  disabled = false,
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Tip
      label={
        checked
          ? "Cross-checking answers against your library"
          : "Cross-check answers with related papers in your library"
      }
    >
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label="Cross-check with My Library"
        data-testid="include-library-toggle"
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium select-none transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
          checked
            ? "border-primary/35 bg-primary/10 text-primary shadow-2xs hover:bg-primary/15"
            : "border-border/80 bg-transparent text-muted-foreground hover:border-border hover:bg-muted/70 hover:text-foreground",
          className,
        )}
      >
        <Library className="size-3.5 shrink-0" aria-hidden />
        <span>My library</span>
        {checked && <Check className="size-3 shrink-0" aria-hidden />}
      </button>
    </Tip>
  );
}
