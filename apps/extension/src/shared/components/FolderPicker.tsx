import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Folder, FolderPlus, Loader2, X } from 'lucide-react';
import type { FolderRecord } from '../types/api';
import type { MessageResponse } from '../types/messages';
import type { FolderOption } from '../../sidepanel/hooks/useLibraryIndex';

const NEW_FOLDER_SENTINEL = '__pp_new_folder__';

export interface FolderPickerProps {
  folderOptions: FolderOption[];
  value: number | null;
  onChange: (folderId: number | null) => void | Promise<void>;
  onFolderCreated?: (folder: FolderRecord) => void | Promise<void>;
  disabled?: boolean;
  busy?: boolean;
  ariaLabel?: string;
  className?: string;
}

/**
 * Reusable owned-folder selector with inline `+ New folder` creation.
 * Works both pre-save (choosing save target) and post-save (moving an owned item).
 */
export function FolderPicker({
  folderOptions,
  value,
  onChange,
  onFolderCreated,
  disabled = false,
  busy = false,
  ariaLabel = 'Save to folder',
  className = '',
}: FolderPickerProps) {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [optimisticFolders, setOptimisticFolders] = useState<FolderOption[]>([]);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const selectRef = useRef<HTMLSelectElement | null>(null);

  // Drop optimistic entries once the real library index catches up
  useEffect(() => {
    if (optimisticFolders.length === 0) return;
    const realIds = new Set(folderOptions.map((f) => f.id));
    setOptimisticFolders((prev) => {
      const next = prev.filter((f) => !realIds.has(f.id));
      return next.length === prev.length ? prev : next;
    });
  }, [folderOptions, optimisticFolders.length]);

  useEffect(() => {
    if (creating) {
      inputRef.current?.focus();
    }
  }, [creating]);

  const mergedOptions = useMemo(() => {
    if (optimisticFolders.length === 0) return folderOptions;
    const existingIds = new Set(folderOptions.map((f) => f.id));
    const extra = optimisticFolders.filter((f) => !existingIds.has(f.id));
    return [...folderOptions, ...extra];
  }, [folderOptions, optimisticFolders]);

  const openCreator = () => {
    if (disabled || busy) return;
    setError(null);
    setNewName('');
    setCreating(true);
  };

  const closeCreator = (restoreFocus = false) => {
    setCreating(false);
    setNewName('');
    setError(null);
    if (restoreFocus) {
      queueMicrotask(() => selectRef.current?.focus());
    }
  };

  const handleSelectChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const raw = e.target.value;
    if (raw === NEW_FOLDER_SENTINEL) {
      openCreator();
      return;
    }
    const nextId = raw ? Number.parseInt(raw, 10) : null;
    void onChange(Number.isFinite(nextId) ? nextId : null);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setError('Enter a folder name.');
      return;
    }
    if (submitting) return;

    setSubmitting(true);
    setError(null);
    try {
      const response = (await chrome.runtime.sendMessage({
        action: 'createFolder',
        name: trimmed,
        parent: null,
      })) as MessageResponse<FolderRecord> | undefined;

      if (!response?.success || !response.data) {
        setError(
          response && !response.success ? response.error : 'Could not create folder.'
        );
        return;
      }

      const created = response.data;
      setOptimisticFolders((prev) => [
        ...prev.filter((f) => f.id !== created.id),
        {
          id: created.id,
          name: created.name,
          depth: 0,
          label: created.name,
          pathLabel: created.name,
        },
      ]);
      closeCreator(true);
      await onFolderCreated?.(created);
      await onChange(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create folder.');
    } finally {
      setSubmitting(false);
    }
  };

  if (creating) {
    return (
      <div className={`min-w-0 flex-1 space-y-1 ${className}`}>
        <form onSubmit={(e) => void handleCreateSubmit(e)} className="flex items-center gap-1">
          <input
            ref={inputRef}
            type="text"
            value={newName}
            onChange={(e) => {
              setNewName(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                closeCreator(true);
              }
            }}
            placeholder="New folder name…"
            aria-label="New folder name"
            maxLength={100}
            disabled={submitting}
            className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-[11.5px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={submitting || !newName.trim()}
            aria-label="Create folder"
            title="Create folder"
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
            ) : (
              <Check className="size-3.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => closeCreator(true)}
            disabled={submitting}
            aria-label="Cancel new folder"
            title="Cancel"
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </form>
        {error && (
          <p role="alert" className="text-[11px] leading-snug text-destructive">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className={`flex min-w-0 flex-1 items-center gap-1 ${className}`}>
      <div className="relative flex min-w-0 flex-1 items-center">
        <Folder
          className="pointer-events-none absolute left-2 size-3 text-muted-foreground"
          aria-hidden="true"
        />
        <select
          ref={selectRef}
          aria-label={ariaLabel}
          value={value === null ? '' : String(value)}
          onChange={handleSelectChange}
          disabled={disabled || busy}
          className="h-7 w-full truncate rounded-md border border-input bg-background pr-2 pl-6 text-[11.5px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        >
          <option value="">My Library (Root)</option>
          {mergedOptions.map((folder) => (
            <option key={folder.id} value={String(folder.id)} title={folder.pathLabel}>
              {folder.label}
            </option>
          ))}
          <option value={NEW_FOLDER_SENTINEL}>+ New folder…</option>
        </select>
      </div>

      <button
        type="button"
        onClick={openCreator}
        disabled={disabled || busy}
        aria-label="New folder"
        title="Create new folder"
        className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-input bg-background text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
      >
        {busy ? (
          <Loader2 className="size-3 animate-spin" aria-hidden="true" />
        ) : (
          <FolderPlus className="size-3.5" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
