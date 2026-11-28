/**
 * Quiet formatting toolbar for the Tiptap notebook (specs/viewer.md Phase 5):
 * headings (H1–H3), bold, italic, underline, strike, inline code, bullet & ordered lists,
 * blockquote, code block, divider, links (with URL popover), and note-level undo/redo.
 * Uses `useEditorState` so only the toolbar re-renders when selection/marks change.
 */
import { useState } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  Bold,
  Code,
  Code2,
  ExternalLink,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
  Unlink,
  type LucideIcon,
} from "lucide-react";

import { Button } from "../../../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../../components/ui/popover";
import { Tip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/utils";

const SAFE_URL_RE = /^(https?:\/\/|mailto:)/i;

function normalizeLinkUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (SAFE_URL_RE.test(trimmed)) return trimmed;
  // Bare domain or path: prepend https:// unless it has another scheme like javascript:.
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null;
  return `https://${trimmed}`;
}

function ToolbarButton({
  icon: Icon,
  label,
  active,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        disabled={disabled}
        className={cn(
          " flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35",
          active && "bg-accent text-primary",
        )}
        onMouseDown={(e) => {
          // Keep the editor focused and its selection intact when clicking toolbar buttons.
          e.preventDefault();
        }}
        onClick={onClick}
      >
        <Icon className="size-3.5" />
      </button>
    </Tip>
  );
}

function Divider() {
  return <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border" />;
}

export function NotesToolbar({ editor }: { editor: Editor }) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);

  const state = useEditorState({
    editor,
    selector: ({ editor: ed }) => {
      if (!ed || ed.isDestroyed || !ed.schema) {
        return {
          h1: false,
          h2: false,
          h3: false,
          bold: false,
          italic: false,
          underline: false,
          strike: false,
          code: false,
          bulletList: false,
          orderedList: false,
          blockquote: false,
          codeBlock: false,
          link: false,
          linkHref: "",
          canUndo: false,
          canRedo: false,
        };
      }
      return {
        h1: ed.isActive("heading", { level: 1 }),
        h2: ed.isActive("heading", { level: 2 }),
        h3: ed.isActive("heading", { level: 3 }),
        bold: ed.isActive("bold"),
        italic: ed.isActive("italic"),
        underline: ed.isActive("underline"),
        strike: ed.isActive("strike"),
        code: ed.isActive("code"),
        bulletList: ed.isActive("bulletList"),
        orderedList: ed.isActive("orderedList"),
        blockquote: ed.isActive("blockquote"),
        codeBlock: ed.isActive("codeBlock"),
        link: ed.isActive("link"),
        linkHref: (ed.getAttributes("link").href as string | undefined) ?? "",
        canUndo: ed.can().undo(),
        canRedo: ed.can().redo(),
      };
    },
  });

  const openLinkPopover = (open: boolean) => {
    if (open) {
      setLinkUrl(state.linkHref || "");
      setLinkError(null);
    }
    setLinkOpen(open);
  };

  const applyLink = () => {
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      setLinkOpen(false);
      return;
    }
    const normalized = normalizeLinkUrl(trimmed);
    if (!normalized) {
      setLinkError("Use an http://, https:// or mailto: link.");
      return;
    }
    const { empty } = editor.state.selection;
    if (empty && !state.link) {
      editor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text: trimmed,
          marks: [{ type: "link", attrs: { href: normalized } }],
        })
        .run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href: normalized }).run();
    }
    setLinkOpen(false);
  };

  return (
    <div
      role="toolbar"
      aria-label="Formatting"
      className="flex shrink-0 flex-wrap items-center gap-0.5 border-b border-border bg-background px-2 py-1.5"
    >
      <ToolbarButton icon={Heading1} label="Heading 1" active={state.h1} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()} />
      <ToolbarButton icon={Heading2} label="Heading 2" active={state.h2} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} />
      <ToolbarButton icon={Heading3} label="Heading 3" active={state.h3} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()} />
      <Divider />
      <ToolbarButton icon={Bold} label="Bold" active={state.bold} onClick={() => editor.chain().focus().toggleBold().run()} />
      <ToolbarButton icon={Italic} label="Italic" active={state.italic} onClick={() => editor.chain().focus().toggleItalic().run()} />
      <ToolbarButton icon={Underline} label="Underline" active={state.underline} onClick={() => editor.chain().focus().toggleUnderline().run()} />
      <ToolbarButton icon={Strikethrough} label="Strike-through" active={state.strike} onClick={() => editor.chain().focus().toggleStrike().run()} />
      <ToolbarButton icon={Code} label="Inline code" active={state.code} onClick={() => editor.chain().focus().toggleCode().run()} />
      <Divider />
      <ToolbarButton icon={List} label="Bullet list" active={state.bulletList} onClick={() => editor.chain().focus().toggleBulletList().run()} />
      <ToolbarButton icon={ListOrdered} label="Numbered list" active={state.orderedList} onClick={() => editor.chain().focus().toggleOrderedList().run()} />
      <ToolbarButton icon={Quote} label="Blockquote" active={state.blockquote} onClick={() => editor.chain().focus().toggleBlockquote().run()} />
      <ToolbarButton icon={Code2} label="Code block" active={state.codeBlock} onClick={() => editor.chain().focus().toggleCodeBlock().run()} />
      <ToolbarButton icon={Minus} label="Divider" onClick={() => editor.chain().focus().setHorizontalRule().run()} />

      <Popover open={linkOpen} onOpenChange={openLinkPopover}>
        <Tip label={state.link ? "Edit link" : "Insert link"}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={state.link ? "Edit link" : "Insert link"}
              aria-pressed={state.link}
              className={cn(
                " flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                state.link && "bg-accent text-primary",
              )}
            >
              <Link2 className="size-3.5" />
            </button>
          </PopoverTrigger>
        </Tip>
        <PopoverContent align="start" className="w-72 space-y-2 p-3" aria-label="Link URL">
          <p className="text-xs font-medium">{state.link ? "Edit link" : "Add link"}</p>
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              applyLink();
            }}
          >
            <input
              type="text"
              autoFocus
              aria-label="Link URL"
              placeholder="https://example.org"
              value={linkUrl}
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(e) => {
                setLinkUrl(e.target.value);
                if (linkError) setLinkError(null);
              }}
            />
            {linkError && <p className="text-[11px] text-destructive">{linkError}</p>}
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1">
                {state.link && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1 px-2 text-xs text-destructive hover:text-destructive"
                      onClick={() => {
                        editor.chain().focus().extendMarkRange("link").unsetLink().run();
                        setLinkOpen(false);
                      }}
                    >
                      <Unlink className="size-3" /> Remove
                    </Button>
                    {SAFE_URL_RE.test(state.linkHref) && (
                      <a
                        href={state.linkHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Open link in new tab"
                        className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <ExternalLink className="size-3.5" />
                      </a>
                    )}
                  </>
                )}
              </div>
              <Button type="submit" size="sm" className="h-7 px-2.5 text-xs">
                Apply
              </Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>

      <div className="ml-auto flex items-center gap-0.5">
        <ToolbarButton icon={Undo2} label="Undo note edit" disabled={!state.canUndo} onClick={() => editor.chain().focus().undo().run()} />
        <ToolbarButton icon={Redo2} label="Redo note edit" disabled={!state.canRedo} onClick={() => editor.chain().focus().redo().run()} />
      </div>
    </div>
  );
}
