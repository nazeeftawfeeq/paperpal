import { useEffect, useId, useRef, useState } from "react";
import { Loader2 } from "lucide-react";

import { apiErrorMessage } from "../../lib/errors";
import { Button } from "./button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./dialog";
import { Input } from "./input";

export interface InputDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  label?: string;
  placeholder?: string;
  initialValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** If false (default), submitting the trimmed initialValue closes without calling onConfirm. */
  allowUnchanged?: boolean;
  onConfirm: (value: string) => void | Promise<void>;
}

/** Shared single-field text input dialog (replaces native `window.prompt` and `RenameModal`). */
export function InputDialog({
  open,
  onOpenChange,
  title,
  description,
  label,
  placeholder = "Enter a name…",
  initialValue = "",
  confirmLabel = "Save",
  cancelLabel = "Cancel",
  allowUnchanged = false,
  onConfirm,
}: InputDialogProps) {
  const inputId = useId();
  const [value, setValue] = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setValue(initialValue);
      setError(null);
      setSaving(false);
      // Focus and select after Radix finishes mounting the portal content.
      const frame = requestAnimationFrame(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus();
        el.select();
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [open, initialValue]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    if (!allowUnchanged && trimmed === initialValue.trim()) {
      onOpenChange(false);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onConfirm(trimmed);
      onOpenChange(false);
    } catch (err) {
      setError(apiErrorMessage(err, "Couldn't save changes. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="tw:sm:max-w-sm">
        <form onSubmit={(e) => void handleSubmit(e)} className="tw:grid tw:gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>

          <div className="tw:grid tw:gap-1.5">
            {label && (
              <label htmlFor={inputId} className="tw:text-xs tw:font-medium tw:text-muted-foreground">
                {label}
              </label>
            )}
            <Input
              id={inputId}
              ref={inputRef}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                if (error) setError(null);
              }}
              placeholder={placeholder}
              disabled={saving}
              aria-invalid={error ? true : undefined}
            />
            {error && (
              <p role="alert" className="tw:text-xs tw:text-destructive">
                {error}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
              {cancelLabel}
            </Button>
            <Button type="submit" disabled={saving || !value.trim()}>
              {saving && <Loader2 className="tw:size-4 tw:animate-spin" aria-hidden />}
              {saving ? "Saving…" : confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
