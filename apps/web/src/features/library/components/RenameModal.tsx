import { useEffect, useRef, useState } from "react";

type Props = {
  open: boolean;
  title?: string; // Modal heading
  initialValue?: string; // Pre-fill with current name
  confirmLabel?: string; // Button text
  onClose: () => void; // Close without saving
  onConfirm: (nextName: string) => Promise<void> | void;
};

export default function RenameModal({
  open,
  title = "Rename",
  initialValue = "",
  confirmLabel = "Save",
  onClose,
  onConfirm,
}: Props) {
  const [name, setName] = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setName(initialValue);
      // autofocus after mount tick
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open, initialValue]);

  if (!open) return null;

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === initialValue.trim()) {
      onClose();
      return;
    }
    try {
      setSaving(true);
      await onConfirm(trimmed);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") submit();
    if (e.key === "Escape") onClose();
  };

  return (
    <div
      className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center"
      style={{ backgroundColor: "rgba(0,0,0,0.45)", zIndex: 1050 }}
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3 shadow p-3"
        style={{ width: 420, maxWidth: "92vw" }}
        onClick={(e) => e.stopPropagation()}
      >
        <h6 className="mb-3">{title}</h6>
        <input
          ref={inputRef}
          className="form-control mb-3"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={onKey}
          placeholder="Enter a name..."
        />

        <div className="d-flex justify-content-end gap-2">
          <button
            className="btn btn-sm btn-secondary"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            className="btn btn-sm btn-primary"
            onClick={submit}
            disabled={saving || !name.trim()}
          >
            {saving ? "Saving…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
