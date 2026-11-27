/**
 * Options for an annotated-PDF export, used by the library and the viewer. The PDF gets
 * real, editable annotations (Acrobat, Zotero and browsers can show and change them).
 */
import { useState } from "react";
import { FileDown, Loader2 } from "lucide-react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/textarea";
import { Label, Switch } from "../../components/ui/switch";
import { Separator } from "../../components/ui/separator";
import { cn } from "../../lib/utils";
import type { AnnotationKind } from "../viewer/annotations/sync";
import type { ExportOptions } from "./useExports";

/** The kinds the export can include, in groups as people think of them. */
const KIND_GROUPS: { label: string; kinds: AnnotationKind[] }[] = [
  { label: "Highlights", kinds: ["highlight", "ink_highlight"] },
  { label: "Underlines", kinds: ["underline", "strikeout", "squiggly"] },
  { label: "Notes", kinds: ["note", "freetext"] },
  { label: "Drawings", kinds: ["ink"] },
  { label: "Areas", kinds: ["area"] },
];

/** "1-3, 7" → an error message, or null when every page exists. */
// eslint-disable-next-line react-refresh/only-export-components
export function checkPageRange(text: string, pageCount?: number): string | null {
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return "Enter pages, for example 1-3, 7.";
  for (const part of parts) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (!m) return `"${part}" isn't a page or a range.`;
    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : start;
    if (start < 1 || end < start) return `"${part}" isn't a valid range.`;
    if (pageCount && end > pageCount) return `This document has ${pageCount} pages.`;
  }
  return null;
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("tw:space-y-1.5", className)}>
      <div className="tw:text-xs tw:font-medium tw:text-muted-foreground">{label}</div>
      {children}
    </div>
  );
}

const selectClass =
  "tw:h-9 tw:w-full tw:rounded-md tw:border tw:border-input tw:bg-background tw:px-2 tw:text-sm tw:outline-none tw:focus-visible:ring-[3px] tw:focus-visible:ring-ring/40";

export function ExportDialog({
  open,
  onOpenChange,
  documentTitle,
  pageCount,
  canSeeOthers = true,
  onExport,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documentTitle: string;
  pageCount?: number;
  /** Whether "others' annotations" makes sense (a shared document). */
  canSeeOthers?: boolean;
  onExport: (options: ExportOptions) => Promise<void>;
}) {
  const [includeAnnotations, setIncludeAnnotations] = useState(true);
  const [kinds, setKinds] = useState<AnnotationKind[]>(() => KIND_GROUPS.flatMap((g) => g.kinds));
  const [includeOwn, setIncludeOwn] = useState(true);
  const [includeOthers, setIncludeOthers] = useState(false);
  const [authors, setAuthors] = useState(true);
  const [rangeMode, setRangeMode] = useState<"all" | "custom">("all");
  const [pages, setPages] = useState("");
  const [wm, setWm] = useState<ExportOptions["watermark"]>({
    enabled: false,
    text: "{user.name} · {date}",
    position: "diagonal",
    opacity: 25,
    color: "#888888",
    font_size: 48,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rangeError = rangeMode === "custom" ? checkPageRange(pages, pageCount) : null;
  const nothing = includeAnnotations && (!kinds.length || (!includeOwn && !includeOthers));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onExport({
        include_annotations: includeAnnotations,
        annotation_filters: { kinds, include_own: includeOwn, include_others: includeOthers },
        page_range: rangeMode === "all" ? { mode: "all" } : { mode: "custom", pages },
        show_author_names: authors,
        watermark: wm,
      });
      onOpenChange(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="tw:sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Export PDF</DialogTitle>
          <DialogDescription className="tw:truncate">{documentTitle}</DialogDescription>
        </DialogHeader>

        <div className="tw:space-y-4">
          <Label>
            <Switch checked={includeAnnotations} onCheckedChange={setIncludeAnnotations} />
            Include annotations
          </Label>
          {includeAnnotations && (
            <div className="tw:space-y-3 tw:rounded-lg tw:border tw:border-border tw:p-3">
              <Field label="Kinds">
                <div className="tw:flex tw:flex-wrap tw:gap-1.5">
                  {KIND_GROUPS.map(({ kinds: group, label }) => {
                    const on = group.every((kind) => kinds.includes(kind));
                    return (
                      <button
                        key={label}
                        type="button"
                        aria-pressed={on}
                        title={label === "Underlines" ? "Underlines, strike-throughs and squiggles" : label === "Notes" ? "Notes and text boxes" : undefined}
                        onClick={() => setKinds((k) => (on ? k.filter((x) => !group.includes(x)) : [...k, ...group.filter((x) => !k.includes(x))]))}
                        className={cn(
                          "tw:rounded-full tw:border tw:px-3 tw:py-1 tw:text-sm tw:transition-colors",
                          on ? "tw:border-primary tw:bg-primary/10 tw:text-primary" : "tw:border-border tw:text-muted-foreground tw:hover:bg-accent",
                        )}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </Field>
              <Field label="Whose">
                <div className="tw:flex tw:flex-wrap tw:gap-4">
                  <Label className="tw:font-normal">
                    <Switch checked={includeOwn} onCheckedChange={setIncludeOwn} /> Mine
                  </Label>
                  {canSeeOthers && (
                    <Label className="tw:font-normal">
                      <Switch checked={includeOthers} onCheckedChange={setIncludeOthers} /> Other people's
                    </Label>
                  )}
                </div>
              </Field>
              <Label className="tw:font-normal">
                <Switch checked={authors} onCheckedChange={setAuthors} /> Show author names
              </Label>
              {nothing && <p className="tw:text-xs tw:text-destructive">Pick at least one kind and one author, or turn annotations off.</p>}
            </div>
          )}

          <Field label="Pages">
            <div className="tw:flex tw:gap-2">
              <select className={cn(selectClass, "tw:w-32")} value={rangeMode} onChange={(e) => setRangeMode(e.target.value as "all" | "custom")}>
                <option value="all">All{pageCount ? ` (${pageCount})` : ""}</option>
                <option value="custom">Some</option>
              </select>
              {rangeMode === "custom" && (
                <Input
                  autoFocus
                  value={pages}
                  placeholder="1-3, 7"
                  aria-invalid={!!rangeError}
                  onChange={(e) => setPages(e.target.value)}
                />
              )}
            </div>
            {rangeMode === "custom" && pages && rangeError && <p className="tw:text-xs tw:text-destructive">{rangeError}</p>}
          </Field>

          <Separator />

          <Label>
            <Switch checked={wm.enabled} onCheckedChange={(enabled) => setWm((w) => ({ ...w, enabled }))} />
            Watermark
          </Label>
          {wm.enabled && (
            <div className="tw:grid tw:grid-cols-2 tw:gap-3">
              <Field label="Text" className="tw:col-span-2">
                <Input value={wm.text} maxLength={200} onChange={(e) => setWm((w) => ({ ...w, text: e.target.value }))} />
                <p className="tw:text-xs tw:text-muted-foreground">
                  Fills in {"{user.name}"}, {"{user.email}"}, {"{date}"}, {"{time}"}, {"{document.title}"}.
                </p>
              </Field>
              <Field label="Position">
                <select
                  className={selectClass}
                  value={wm.position}
                  onChange={(e) => setWm((w) => ({ ...w, position: e.target.value as ExportOptions["watermark"]["position"] }))}
                >
                  <option value="diagonal">Diagonal</option>
                  <option value="header">Header</option>
                  <option value="footer">Footer</option>
                  <option value="corner">Corner</option>
                </select>
              </Field>
              <Field label={`Opacity ${wm.opacity}%`}>
                <input
                  type="range"
                  min={5}
                  max={100}
                  value={wm.opacity}
                  onChange={(e) => setWm((w) => ({ ...w, opacity: Number(e.target.value) }))}
                  className="tw:h-9 tw:w-full tw:accent-[var(--primary)]"
                />
              </Field>
              <Field label="Colour">
                <input
                  type="color"
                  value={wm.color}
                  onChange={(e) => setWm((w) => ({ ...w, color: e.target.value.toUpperCase() }))}
                  className="tw:h-9 tw:w-full tw:cursor-pointer tw:rounded-md tw:border tw:border-input tw:bg-background tw:p-1"
                />
              </Field>
              <Field label="Size">
                <select className={selectClass} value={wm.font_size} onChange={(e) => setWm((w) => ({ ...w, font_size: Number(e.target.value) }))}>
                  <option value={24}>Small</option>
                  <option value={48}>Medium</option>
                  <option value={72}>Large</option>
                </select>
              </Field>
            </div>
          )}
          {error && <p className="tw:text-sm tw:text-destructive">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={busy || nothing || !!rangeError}>
            {busy ? <Loader2 className="tw:animate-spin" /> : <FileDown />} Export
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
