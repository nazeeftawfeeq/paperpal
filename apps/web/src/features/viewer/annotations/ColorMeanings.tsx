/**
 * What each annotation colour means to the user, Zotero-style ("Important", "Disagree",
 * "Method", "Definition", "Follow up" until renamed): read once per viewer from
 * `color-labels/`, shown wherever a colour is picked or shown, and renamed in a small dialog
 * (the ⋯ menu, the palette, and the pencil next to the colours on an annotation's card).
 * Meanings are the user's own: other people's highlights show in the reader's meanings.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "../../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../../components/ui/dialog";
import { getColorLabels, setColorLabel, type ColorLabel } from "../../../lib/api";
import { ANNOTATION_COLORS } from "./palette";

const MAX_LABEL = 40;

/** The defaults, until the API answers (and if it can't). Kept in step with the backend's. */
const DEFAULT_LABELS: Record<string, string> = {
  "#FFD54F": "Important",
  "#FF6B6B": "Disagree",
  "#51CF66": "Method",
  "#4DABF7": "Definition",
  "#B197FC": "Follow up",
};

interface ColorMeaningsApi {
  /** The meaning of a palette colour, or null for a colour outside the palette (the pen's). */
  meaningOf: (color: string | null | undefined) => string | null;
  /** "Yellow · Important": a colour's name and meaning, for labels and tooltips. */
  describe: (color: string | null | undefined) => string;
  openEditor: () => void;
}

const ColorMeaningsContext = createContext<ColorMeaningsApi | null>(null);

// eslint-disable-next-line react-refresh/only-export-components
export function useColorMeanings(): ColorMeaningsApi {
  const ctx = useContext(ColorMeaningsContext);
  if (!ctx) throw new Error("useColorMeanings() outside <ColorMeanings>");
  return ctx;
}

const toMap = (labels: ColorLabel[]) => Object.fromEntries(labels.map((l) => [l.color.toUpperCase(), l.label]));

export function ColorMeanings({ children }: { children: ReactNode }) {
  const [labels, setLabels] = useState<Record<string, string>>(DEFAULT_LABELS);
  const [editorOpen, setEditorOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    getColorLabels()
      .then((l) => alive && setLabels(toMap(l)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const meaningOf = useCallback((color: string | null | undefined) => labels[(color ?? "").toUpperCase()] ?? null, [labels]);
  const describe = useCallback(
    (color: string | null | undefined) => {
      const name = ANNOTATION_COLORS.find((c) => c.value === (color ?? "").toUpperCase())?.name;
      const meaning = meaningOf(color);
      return [name, meaning].filter(Boolean).join(" · ");
    },
    [meaningOf],
  );
  const value = useMemo(() => ({ meaningOf, describe, openEditor: () => setEditorOpen(true) }), [meaningOf, describe]);

  return (
    <ColorMeaningsContext.Provider value={value}>
      {children}
      <ColorMeaningsDialog open={editorOpen} onOpenChange={setEditorOpen} labels={labels} onSaved={(l) => setLabels(toMap(l))} />
    </ColorMeaningsContext.Provider>
  );
}

function ColorMeaningsDialog({
  open,
  onOpenChange,
  labels,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  labels: Record<string, string>;
  onSaved: (labels: ColorLabel[]) => void;
}) {
  const [draft, setDraft] = useState<Record<string, string>>(labels);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open) setDraft(labels);
  }, [open, labels]);

  const save = async () => {
    setSaving(true);
    try {
      let latest: ColorLabel[] | null = null;
      for (const { value } of ANNOTATION_COLORS) {
        const next = (draft[value] ?? "").trim();
        if (next !== (labels[value] ?? "")) latest = await setColorLabel(value, next);
      }
      if (latest) onSaved(latest);
      onOpenChange(false);
    } catch {
      toast.error("Couldn't save the colour meanings", { description: "Check your connection and try again." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="tw:sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Colour meanings</DialogTitle>
          <DialogDescription>Name what each highlight colour means to you. Only you see these names.</DialogDescription>
        </DialogHeader>
        <form
          className="tw:space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {ANNOTATION_COLORS.map(({ name, value }) => (
            <label key={value} className="tw:flex tw:items-center tw:gap-3">
              <span aria-hidden className="tw:size-5 tw:shrink-0 tw:rounded-full tw:ring-1 tw:ring-black/15" style={{ background: value }} />
              <span className="tw:sr-only">{name}</span>
              <input
                aria-label={`${name} means`}
                value={draft[value] ?? ""}
                maxLength={MAX_LABEL}
                placeholder={DEFAULT_LABELS[value]}
                className="tw:h-9 tw:min-w-0 tw:flex-1 tw:rounded-md tw:border tw:border-input tw:bg-transparent tw:px-3 tw:text-sm tw:outline-none tw:focus-visible:outline-none tw:focus-visible:ring-2 tw:focus-visible:ring-ring"
                onChange={(e) => setDraft((d) => ({ ...d, [value]: e.target.value }))}
              />
            </label>
          ))}
          <p className="tw:text-xs tw:text-muted-foreground">Leave a name empty to go back to its default.</p>
          <DialogFooter className="tw:pt-2">
            <Button type="button" variant="ghost" onClick={() => setDraft(DEFAULT_LABELS)}>
              Reset all
            </Button>
            <Button type="submit" disabled={saving}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
