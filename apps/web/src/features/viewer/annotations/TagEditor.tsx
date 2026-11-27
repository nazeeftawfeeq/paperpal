/**
 * Tags on an annotation: chips, and a box that adds one (Enter or a comma) with suggestions
 * from the user's own tags (`tags/`). Tags are private to their author; others see the names.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Tag, X } from "lucide-react";

import { listTags } from "../../../lib/api";
import { cn } from "../../../lib/utils";

const MAX_TAGS = 20;
const MAX_CHARS = 50;

// One list for every card in this tab; read again whenever a card with tags opens.
let known: string[] = [];
let loading: Promise<void> | null = null;
function loadTags(): Promise<void> {
  loading ??= listTags()
    .then((tags) => {
      known = tags.map((t) => t.name);
    })
    .catch(() => undefined)
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** Remember newly created tag names in the shared suggestion list (case-insensitive dedupe). */
// eslint-disable-next-line react-refresh/only-export-components
export function rememberTagNames(names: readonly string[]) {
  let changed = false;
  for (const name of names) {
    if (name && !known.some((t) => t.toLowerCase() === name.toLowerCase())) {
      known = [...known, name];
      changed = true;
    }
  }
  if (changed) known.sort((p, q) => p.localeCompare(q));
}

/** Read the user's known tag names (loaded from `tags/`), for suggestions in the log too. */
// eslint-disable-next-line react-refresh/only-export-components
export function useKnownTags(): readonly string[] {
  const [, setTick] = useState(0);
  useEffect(() => {
    void loadTags().then(() => setTick((n) => n + 1));
  }, []);
  return known;
}

const tidy = (name: string) => name.split(/\s+/).filter(Boolean).join(" ");
/** Tags in the order the API lists them: by name, ignoring case. */
const sorted = (tags: readonly string[]) => [...tags].sort((p, q) => p.toLowerCase().localeCompare(q.toLowerCase()));

export function TagList({ tags, className }: { tags: readonly string[]; className?: string }) {
  if (!tags.length) return null;
  return (
    <ul aria-label="Tags" className={cn("tw:flex tw:flex-wrap tw:gap-1", className)}>
      {tags.map((t) => (
        <li key={t} className="tw:flex tw:h-6 tw:items-center tw:gap-1 tw:rounded-full tw:bg-muted tw:px-2 tw:text-xs">
          <Tag className="tw:size-3 tw:text-muted-foreground" /> {t}
        </li>
      ))}
    </ul>
  );
}

export function TagEditor({ tags: saved, onChange }: { tags: readonly string[]; onChange: (tags: string[]) => Promise<void> }) {
  // Shown at once, before the API answers; quick edits build on each other, not on the last saved list.
  const [tags, setTags] = useState<string[]>(() => sorted(saved));
  const pending = useRef(0);
  const savedKey = saved.join("\u0000");
  useEffect(() => {
    if (!pending.current) setTags(sorted(saved));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);
  const change = (next: string[]) => {
    setTags(sorted(next));
    pending.current += 1;
    void onChange(next).finally(() => {
      pending.current -= 1;
    });
  };
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [, setLoaded] = useState(0);
  const listId = useId();

  useEffect(() => {
    void loadTags().then(() => setLoaded((n) => n + 1));
  }, []);

  const lower = new Set(tags.map((t) => t.toLowerCase()));
  const query = tidy(text).toLowerCase();
  const suggestions = useMemo(
    () => known.filter((t) => !lower.has(t.toLowerCase()) && (!query || t.toLowerCase().includes(query))).slice(0, 6),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, tags, known],
  );

  const add = (...raw: string[]) => {
    setText("");
    const next = [...tags];
    const have = new Set(lower);
    for (const r of raw) {
      const name = tidy(r).slice(0, MAX_CHARS);
      if (!name || have.has(name.toLowerCase()) || next.length >= MAX_TAGS) continue;
      // Use the user's spelling of a tag they already have.
      const existing = known.find((t) => t.toLowerCase() === name.toLowerCase());
      next.push(existing ?? name);
      have.add(name.toLowerCase());
      if (!existing) known = [...known, name].sort((p, q) => p.localeCompare(q));
    }
    if (next.length !== tags.length) change(next);
  };
  const remove = (name: string) => change(tags.filter((t) => t !== name));

  return (
    <div className="tw:space-y-1.5">
      <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-1 tw:rounded-md tw:border tw:border-input tw:px-1.5 tw:py-1 tw:focus-within:ring-2 tw:focus-within:ring-ring">
        <Tag aria-hidden className="tw:mx-0.5 tw:size-3.5 tw:text-muted-foreground" />
        <ul aria-label="Tags" className="tw:contents">
          {tags.map((t) => (
            <li key={t} className="tw:flex tw:h-6 tw:items-center tw:gap-0.5 tw:rounded-full tw:bg-muted tw:pr-0.5 tw:pl-2 tw:text-xs">
              {t}
              <button
                type="button"
                aria-label={`Remove tag ${t}`}
                className="tw:flex tw:size-5 tw:items-center tw:justify-center tw:rounded-full tw:text-muted-foreground tw:hover:bg-background tw:hover:text-foreground"
                onClick={() => remove(t)}
              >
                <X className="tw:size-3" />
              </button>
            </li>
          ))}
        </ul>
        {tags.length < MAX_TAGS && (
          <input
            aria-label="Add a tag"
            aria-autocomplete="list"
            aria-controls={listId}
            value={text}
            maxLength={MAX_CHARS}
            placeholder={tags.length ? "" : "Add tags…"}
            className="tw:h-6 tw:min-w-20 tw:flex-1 tw:bg-transparent tw:text-xs tw:outline-none tw:focus-visible:outline-none"
            onChange={(e) => {
              // A comma ends a tag, as Enter does (pasting "a, b" adds both).
              const parts = e.target.value.split(",");
              if (parts.length > 1) {
                add(...parts.slice(0, -1));
                setText(parts[parts.length - 1]);
              } else setText(e.target.value);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              if (tidy(text)) add(text);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add(text);
              } else if (e.key === "Backspace" && !text && tags.length) {
                remove(tags[tags.length - 1]);
              } else if (e.key === "Escape" && text) {
                e.preventDefault();
                setText("");
              }
            }}
          />
        )}
      </div>
      {focused && suggestions.length > 0 && (
        <ul id={listId} aria-label="Your tags" className="tw:flex tw:flex-wrap tw:gap-1">
          {suggestions.map((t) => (
            <li key={t}>
              <button
                type="button"
                className="tw:h-6 tw:rounded-full tw:border tw:border-dashed tw:border-border tw:px-2 tw:text-xs tw:text-muted-foreground tw:hover:border-solid tw:hover:text-foreground"
                // Keep the box focused, so the list stays open for another pick.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => add(t)}
              >
                + {t}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
