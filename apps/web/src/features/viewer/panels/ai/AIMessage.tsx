/**
 * One question and answer in the AI tab. The question is a quiet bubble; the answer has no
 * bubble: full width, Markdown (rendered live while streaming), with each `[n]` a numbered chip
 * (hover or focus shows the excerpt, a click shows the passage on its page). Under the answer:
 * Copy (as Markdown), Save to notebook (with linked citation cards), and Retry — shown on hover
 * and focus, and always on the latest answer and on touch screens.
 */
import { useState } from "react";
import { useLocation } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { Check, Copy, NotebookPen, RotateCcw, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { Button } from "../../../../components/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../../../../components/ui/hover-card";
import { Tip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/utils";
import { resolveViewerBackUrl } from "../../navigation/viewerRoute";
import { useViewer } from "../../store";
import { emitGuideEvent } from "../../../guide/GuideContext";
import { aiAnswerToNoteNodes } from "../notes/aiToNote";
import { PageChips, UserBubble, pageReferences } from "../shared";
import { answerAsMarkdown, citesSources, type Source } from "./citations";
import { MarkdownView } from "./Markdown";
import { RelatedLibraryCards } from "./RelatedLibraryCards";
import { useShowSource } from "./useShowSource";
import type { AIConversationData } from "./types";

/** The small PaperPal mark in front of an answer. */
export function PaperPalMark() {
  return (
    <span className="flex size-5 items-center justify-center rounded-full bg-primary/12 text-primary" aria-hidden>
      <Sparkles className="size-3" />
    </span>
  );
}

function CitationChip({ source }: { source: Source }) {
  const showSource = useShowSource();
  return (
    <HoverCard>
      <HoverCardTrigger asChild>
        <button
          type="button"
          data-citation={source.index}
          data-guide={source.index === 1 ? "ai-citation" : undefined}
          aria-label={source.page != null ? `Source ${source.index}, page ${source.page}` : `Source ${source.index}`}
          onClick={() => {
            emitGuideEvent("citation-clicked", { index: source.index, page: source.page ?? undefined });
            void showSource(source);
          }}
          className="pp-citation mx-px inline-flex h-[1.15rem] min-w-[1.15rem] translate-y-[-0.1em] items-center justify-center rounded-full bg-primary/12 px-1 align-middle text-[10.5px] leading-none font-semibold text-primary tabular-nums transition-colors hover:bg-primary hover:text-primary-foreground focus-visible:bg-primary focus-visible:text-primary-foreground"
        >
          {source.index}
        </button>
      </HoverCardTrigger>
      <HoverCardContent side="top" className="w-80 space-y-1.5" data-testid="citation-card">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>
            Source {source.index} · Page {source.page}
          </span>
          <span className="text-primary">Click to show →</span>
        </div>
        <p className="text-sm leading-relaxed" style={{ display: "-webkit-box", WebkitLineClamp: 8, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
          “{source.text}”
        </p>
      </HoverCardContent>
    </HoverCard>
  );
}

/** "Reading the paper…": a few shimmering lines where the answer will be. */
export function Thinking() {
  return (
    <div role="status" aria-label="Reading the paper…" className="space-y-2 pt-1">
      {["92%", "78%", "56%"].map((w) => (
        <div key={w} className="pp-shimmer h-3 rounded-full" style={{ width: w }} />
      ))}
    </div>
  );
}

export function AIMessage({
  conversation: c,
  pending,
  streaming,
  stopped,
  latest,
  onRetry,
  retryDisabled,
}: {
  conversation: AIConversationData;
  /** Waiting for the very first token. */
  pending?: boolean;
  /** Tokens are actively arriving. */
  streaming?: boolean;
  /** User stopped generation before completion. */
  stopped?: boolean;
  /** The newest answer keeps its actions in view. */
  latest?: boolean;
  onRetry: () => void;
  retryDisabled?: boolean;
}) {
  const { doc, addNoteNodes } = useViewer();
  const location = useLocation();
  const backUrl = resolveViewerBackUrl(doc, location.state);
  const [copied, setCopied] = useState(false);
  const sources = c.sources ?? [];
  const relatedDocuments = c.related_documents ?? [];
  const inline = citesSources(c.ai_response, sources.length);
  const byIndex = new Map(sources.map((s) => [s.index, s]));

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(answerAsMarkdown(c.ai_response, sources));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy the answer.");
    }
  };

  const saveToNotebook = () => {
    const nodes = aiAnswerToNoteNodes(c);
    if (!nodes.length) return;
    addNoteNodes(nodes);
    toast.success("Saved answer to notebook");
  };

  return (
    <article className="space-y-3" aria-label="Question and answer">
      <UserBubble quote={c.cited_text || undefined}>{c.user_question}</UserBubble>
      <div className="group/answer">
        <div className="mb-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          <PaperPalMark />
          <span className="font-medium text-foreground/80">PaperPal</span>
          {streaming ? (
            <span data-testid="ai-streaming-status">· Writing…</span>
          ) : stopped ? (
            <span data-testid="ai-stopped-status">· Stopped</span>
          ) : (
            !pending && <span>· {formatDistanceToNow(new Date(c.created_at), { addSuffix: true })}</span>
          )}
        </div>
        {pending ? (
          <Thinking />
        ) : (
          <>
            <div
              data-testid="ai-answer"
              data-streaming={streaming ? "true" : undefined}
              className="text-sm leading-relaxed text-foreground"
            >
              <MarkdownView
                text={c.ai_response}
                sourceCount={sources.length}
                renderCitation={(numbers) =>
                  numbers.map((n) => {
                    const source = byIndex.get(n);
                    return source ? <CitationChip key={n} source={source} /> : null;
                  })
                }
              />
              {streaming && <span className="pp-stream-cursor" aria-hidden />}
            </div>
            {/* The model didn't cite inline: offer its sources under the answer instead (once done). */}
            {!streaming &&
              !inline &&
              (sources.length ? (
                <div className="mt-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground" data-testid="answer-sources">
                  <span className="mr-0.5">Sources</span>
                  {sources.map((s) => (
                    <CitationChip key={s.index} source={s} />
                  ))}
                </div>
              ) : (
                <PageChips pages={pageReferences(c.ai_response, c.page_reference)} />
              ))}
            {relatedDocuments.length > 0 && (
              <RelatedLibraryCards documents={relatedDocuments} backUrl={backUrl} />
            )}
            {!streaming && (
              <div
                className={cn(
                  "mt-1 -ml-1.5 flex gap-0.5 transition-opacity duration-150",
                  !latest &&
                    "opacity-0 group-hover/answer:opacity-100 group-focus-within/answer:opacity-100 [@media(hover:none)]:opacity-100",
                )}
              >
                <Tip label={copied ? "Copied" : "Copy as Markdown"}>
                  <Button variant="ghost" size="icon-sm" className="size-7 text-muted-foreground" aria-label="Copy answer" onClick={() => void copy()}>
                    {copied ? <Check /> : <Copy />}
                  </Button>
                </Tip>
                <Tip label="Save to notebook">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-7 text-muted-foreground"
                    aria-label="Save to notebook"
                    onClick={saveToNotebook}
                  >
                    <NotebookPen />
                  </Button>
                </Tip>
                <Tip label="Ask again">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-7 text-muted-foreground"
                    aria-label="Retry"
                    disabled={retryDisabled}
                    onClick={onRetry}
                  >
                    <RotateCcw />
                  </Button>
                </Tip>
              </div>
            )}
          </>
        )}
      </div>
    </article>
  );
}
