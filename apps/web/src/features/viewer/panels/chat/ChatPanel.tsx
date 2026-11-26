/**
 * The Chat tab: messages between the people a document is shared with, polled every
 * 5 s while open. Kept at parity for now; comments on annotations replace it in
 * Phase 7 (specs/viewer.md), when this tab and the chat-messages API go.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { AlertCircle, Loader2, MessagesSquare, Trash2 } from "lucide-react";

import { Button } from "../../../../components/ui/button";
import { Tip } from "../../../../components/ui/tooltip";
import { api } from "../../../../lib/api";
import { cn } from "../../../../lib/utils";
import { useViewer } from "../../store";
import { Composer, EmptyState, PageChips, pageReferences } from "../shared";

interface ChatMessageData {
  id: number;
  user: { id: number; username: string; first_name: string; last_name: string };
  message: string;
  page_reference: number | null;
  cited_text: string;
  created_at: string;
}

const POLL_MS = 5000;
const byDate = (a: ChatMessageData, b: ChatMessageData) =>
  new Date(a.created_at).getTime() - new Date(b.created_at).getTime();

function initials(u: ChatMessageData["user"]) {
  return (u.first_name?.[0] || u.username[0] || "?").toUpperCase();
}

export function ChatPanel() {
  const { doc, me, role } = useViewer();
  const [messages, setMessages] = useState<ChatMessageData[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const since = useRef<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const fetchMessages = useCallback(
    async (poll: boolean) => {
      try {
        const params: Record<string, string | number> = { document: doc.id };
        if (poll && since.current) params.since = since.current;
        const r = await api.get<ChatMessageData[]>("/library/chat-messages/", { params });
        since.current = new Date().toISOString();
        setMessages((prev) => {
          if (!poll) return [...r.data].sort(byDate);
          const known = new Set(prev.map((m) => m.id));
          const fresh = r.data.filter((m) => !known.has(m.id));
          return fresh.length ? [...prev, ...fresh].sort(byDate) : prev;
        });
        setError(null);
      } catch (e) {
        if (!poll) {
          const err = e as { response?: { data?: { detail?: string } } };
          setError(err.response?.data?.detail || "Couldn't load the chat.");
        }
      } finally {
        if (!poll) setLoading(false);
      }
    },
    [doc.id],
  );

  useEffect(() => {
    void fetchMessages(false);
    const t = window.setInterval(() => void fetchMessages(true), POLL_MS);
    return () => window.clearInterval(t);
  }, [fetchMessages]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    try {
      const r = await api.post<ChatMessageData>("/library/chat-messages/", { document: doc.id, message: text });
      setMessages((prev) => (prev.some((m) => m.id === r.data.id) ? prev : [...prev, r.data]));
      setDraft("");
      setError(null);
    } catch (e) {
      const err = e as { response?: { data?: { detail?: string } } };
      setError(err.response?.data?.detail || "Couldn't send the message.");
    } finally {
      setSending(false);
    }
  };

  const clear = async () => {
    if (!window.confirm("Clear the chat for everyone? This can't be undone.")) return;
    try {
      await Promise.all(messages.map((m) => api.delete(`/library/chat-messages/${m.id}/`)));
      setMessages([]);
    } catch {
      setError("Couldn't clear the chat.");
    }
  };

  return (
    <div className="tw:flex tw:h-full tw:min-h-0 tw:flex-col">
      <div className="tw:flex tw:items-center tw:justify-between tw:px-4 tw:py-2 tw:text-xs tw:text-muted-foreground">
        <span>Everyone this document is shared with sees this chat.</span>
        {role === "owner" && messages.length > 0 && (
          <Tip label="Clear chat for everyone">
            <Button variant="ghost" size="icon-sm" aria-label="Clear chat" onClick={() => void clear()}>
              <Trash2 />
            </Button>
          </Tip>
        )}
      </div>
      <div className="tw:min-h-0 tw:flex-1 tw:space-y-4 tw:overflow-y-auto tw:px-4 tw:pb-4" aria-live="polite">
        {error && (
          <div className="tw:flex tw:items-start tw:gap-2 tw:rounded-lg tw:border tw:border-destructive/30 tw:bg-destructive/10 tw:p-3 tw:text-sm tw:text-destructive">
            <AlertCircle className="tw:mt-0.5 tw:size-4 tw:shrink-0" />
            {error}
          </div>
        )}
        {loading && (
          <div className="tw:flex tw:justify-center tw:py-10 tw:text-muted-foreground">
            <Loader2 className="tw:size-6 tw:animate-spin" />
          </div>
        )}
        {!loading && messages.length === 0 && (
          <EmptyState icon={<MessagesSquare />} title="No messages yet">
            Talk about this paper with the people you share it with.
          </EmptyState>
        )}
        {messages.map((m) => {
          const mine = m.user.id === me.id;
          return (
            <div key={m.id} className={cn("tw:flex tw:gap-2", mine && "tw:flex-row-reverse")}>
              <div
                className={cn(
                  "tw:flex tw:size-7 tw:shrink-0 tw:items-center tw:justify-center tw:rounded-full tw:text-[11px] tw:font-semibold",
                  mine ? "tw:bg-primary tw:text-primary-foreground" : "tw:bg-muted tw:text-foreground",
                )}
              >
                {initials(m.user)}
              </div>
              <div className={cn("tw:max-w-[80%]", mine && "tw:text-right")}>
                <div className="tw:mb-1 tw:text-xs tw:text-muted-foreground">
                  {mine ? "You" : m.user.first_name || m.user.username} · {formatDistanceToNow(new Date(m.created_at), { addSuffix: true })}
                </div>
                <div
                  className={cn(
                    "tw:inline-block tw:rounded-2xl tw:px-3.5 tw:py-2 tw:text-left tw:text-sm tw:whitespace-pre-wrap",
                    mine ? "tw:rounded-tr-md tw:bg-primary tw:text-primary-foreground" : "tw:rounded-tl-md tw:bg-muted",
                  )}
                >
                  {m.cited_text && <div className="tw:mb-1.5 tw:border-l-2 tw:border-current/40 tw:pl-2 tw:italic tw:opacity-80">“{m.cited_text}”</div>}
                  {m.message}
                </div>
                <PageChips pages={pageReferences(m.message, m.page_reference)} className={cn(mine && "tw:justify-end")} />
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      <Composer value={draft} onChange={setDraft} onSend={() => void send()} busy={sending} placeholder="Message collaborators…" maxLength={5000} />
    </div>
  );
}
