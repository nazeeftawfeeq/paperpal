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
import { useViewer } from "../store";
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

/** Per-session cache scoped by userId so colour labels don't re-fetch on every opened paper. */
let cachedColorLabels: { userId: number; labels: Record<string, string> } | null = null;

export function ColorMeanings({ children }: { children: ReactNode }) {
  const { me } = useViewer();
  const [labels, setLabels] = useState<Record<string, string>>(() =>
    cachedColorLabels?.userId === me.id ? cachedColorLabels.labels : DEFAULT_LABELS,
  );
  const [editorOpen, setEditorOpen] = useState(false);

  useEffect(() => {
    if (cachedColorLabels?.userId === me.id) {
      setLabels(cachedColorLabels.labels);
      return;
    }
    let alive = true;
    getColorLabels()
      .then((l) => {
        const next = toMap(l);
        cachedColorLabels = { userId: me.id, labels: next };
        if (alive) setLabels(next);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [me.id]);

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
      <ColorMeaningsDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        labels={labels}
        onSaved={(l) => {
          const next = toMap(l);
          cachedColorLabels = { userId: me.id, labels: next };
          setLabels(next);
        }}
      />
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
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Colour meanings</DialogTitle>
          <DialogDescription>Name what each highlight colour means to you. Only you see these names.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {ANNOTATION_COLORS.map(({ name, value }) => (
            <label key={value} className="flex items-center gap-3">
              <span aria-hidden className="size-5 shrink-0 rounded-full ring-1 ring-black/15" style={{ background: value }} />
              <span className="sr-only">{name}</span>
              <input
                aria-label={`${name} means`}
                value={draft[value] ?? ""}
                maxLength={MAX_LABEL}
                placeholder={DEFAULT_LABELS[value]}
                className="h-9 min-w-0 flex-1 rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onChange={(e) => setDraft((d) => ({ ...d, [value]: e.target.value }))}
              />
            </label>
          ))}
          <p className="text-xs text-muted-foreground">Leave a name empty to go back to its default.</p>
          <DialogFooter className="pt-2">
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
