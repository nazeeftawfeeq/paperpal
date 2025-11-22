import { Bot } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';

export interface ChatMessageData {
  id: number;
  user: {
    id: number;
    username: string;
    first_name: string;
    last_name: string;
  } | null;
  message: string;
  page_reference: number | null;
  cited_text: string;
  is_ai_response: boolean;
  created_at: string;
}

interface ChatMessageProps {
  message: ChatMessageData;
  onPageClick?: (pageNumber: number) => void;
  currentUserId?: number | null;
}

export function ChatMessage({ message, onPageClick, currentUserId }: ChatMessageProps) {
  const isAI = message.is_ai_response;
  const isCurrentUser = !isAI && message.user && message.user.id === currentUserId;
  const sender = isAI
    ? 'AI Assistant'
    : message.user
    ? `${message.user.first_name || message.user.username}`
    : 'Unknown';

  // Parse page references from message text (e.g., "page 5", "Page 7")
  const pageRegex = /\b[Pp]age (\d+)\b/g;
  const pageMatches = [...message.message.matchAll(pageRegex)];
  const referencedPages = Array.from(
    new Set(pageMatches.map((m) => parseInt(m[1])))
  );

  // Add explicit page reference if provided
  if (message.page_reference && !referencedPages.includes(message.page_reference)) {
    referencedPages.push(message.page_reference);
  }

  const timeAgo = formatDistanceToNow(new Date(message.created_at), {
    addSuffix: true,
  });

  return (
    <div
      className={`d-flex ${isCurrentUser ? 'justify-content-end' : 'justify-content-start'} mb-3`}
    >
      <div style={{ maxWidth: '75%' }}>
        {/* Sender info */}
        <div
          className={`d-flex align-items-center gap-2 mb-1 ${
            isCurrentUser ? 'justify-content-end' : ''
          }`}
        >
          {!isCurrentUser && (
            <div
              className={`rounded-circle ${isAI ? 'bg-light' : 'bg-secondary'} text-white d-flex align-items-center justify-content-center`}
              style={{ width: '24px', height: '24px', fontSize: '10px' }}
            >
              {isAI ? (
                <Bot size={14} className="text-primary" />
              ) : (
                message.user?.first_name?.[0] || message.user?.username[0] || '?'
              )}
            </div>
          )}
          <small className="text-muted">
            {sender} · {timeAgo}
          </small>
          {isCurrentUser && message.user && (
            <div
              className="rounded-circle bg-primary text-white d-flex align-items-center justify-content-center"
              style={{ width: '24px', height: '24px', fontSize: '10px' }}
            >
              {message.user.first_name?.[0] || message.user.username[0]}
            </div>
          )}
        </div>

        {/* Message bubble */}
        <div
          className={`p-3 rounded-3 ${
            isCurrentUser
              ? 'bg-primary text-white'
              : isAI
              ? 'bg-light border'
              : 'bg-secondary text-white'
          }`}
          style={{
            wordWrap: 'break-word',
            whiteSpace: 'pre-wrap',
          }}
        >
          {/* Cited text if present */}
          {message.cited_text && (
            <div
              className={`mb-2 pb-2 border-bottom ${
                (isCurrentUser || !isAI) ? 'border-white border-opacity-25' : 'border-secondary'
              }`}
            >
              <small className={(isCurrentUser || !isAI) ? 'text-white text-opacity-75' : 'text-muted'}>
                <em>"{message.cited_text}"</em>
              </small>
            </div>
          )}

          {/* Message text */}
          <div>{message.message}</div>

          {/* Page references */}
          {referencedPages.length > 0 && onPageClick && (
            <div className="mt-2 pt-2 border-top border-white border-opacity-25">
              <div className="d-flex flex-wrap gap-1">
                {referencedPages.map((page) => (
                  <button
                    key={page}
                    onClick={() => onPageClick(page)}
                    className="btn btn-sm btn-outline-light border-0"
                    style={{
                      fontSize: '0.75rem',
                      padding: '0.125rem 0.5rem',
                      backgroundColor: (isCurrentUser || !isAI) ? 'rgba(255,255,255,0.2)' : '#e9ecef',
                      color: (isCurrentUser || !isAI) ? 'white' : '#495057',
                    }}
                  >
                    Page {page} →
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
