import { useState, KeyboardEvent, useRef, useEffect } from 'react';
import { Send, Sparkles } from 'lucide-react';
import { Button, Form } from 'react-bootstrap';

interface ChatInputProps {
  onSendMessage: (message: string) => void;
  onAskAI: (query: string) => void;
  disabled?: boolean;
  placeholder?: string;
}

export function ChatInput({
  onSendMessage,
  onAskAI,
  disabled = false,
  placeholder = 'Type a message...',
}: ChatInputProps) {
  const [message, setMessage] = useState('');
  const [isAIMode, setIsAIMode] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
    }
  }, [message]);

  const handleSend = () => {
    const trimmed = message.trim();
    if (!trimmed) return;

    if (isAIMode) {
      onAskAI(trimmed);
    } else {
      onSendMessage(trimmed);
    }

    setMessage('');
    setIsAIMode(false);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Send on Enter (without Shift)
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const charCount = message.length;
  const maxChars = 5000;
  const isNearLimit = charCount > maxChars * 0.9;
  const isOverLimit = charCount > maxChars;

  return (
    <div className="border-top bg-white p-3">
      {/* Mode toggle */}
      <div className="d-flex gap-2 mb-2">
        <Button
          variant={!isAIMode ? 'primary' : 'outline-secondary'}
          size="sm"
          onClick={() => setIsAIMode(false)}
          disabled={disabled}
        >
          💬 Chat
        </Button>
        <Button
          variant={isAIMode ? 'primary' : 'outline-secondary'}
          size="sm"
          onClick={() => setIsAIMode(true)}
          disabled={disabled}
        >
          <Sparkles size={14} className="me-1" />
          Ask AI
        </Button>
      </div>

      {/* Input area */}
      <div className="d-flex gap-2 align-items-end">
        <div className="flex-grow-1">
          <Form.Control
            ref={textareaRef}
            as="textarea"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              isAIMode
                ? 'Ask AI about this document...'
                : placeholder
            }
            disabled={disabled}
            rows={1}
            style={{
              resize: 'none',
              maxHeight: '150px',
              overflow: 'auto',
            }}
          />
          {(isNearLimit || isOverLimit) && (
            <small className={isOverLimit ? 'text-danger' : 'text-warning'}>
              {charCount} / {maxChars}
            </small>
          )}
        </div>

        <Button
          variant={isAIMode ? 'primary' : 'primary'}
          onClick={handleSend}
          disabled={disabled || !message.trim() || isOverLimit}
          className="d-flex align-items-center"
        >
          {isAIMode ? (
            <Sparkles size={18} />
          ) : (
            <Send size={18} />
          )}
        </Button>
      </div>

      {/* Helper text */}
      {isAIMode && (
        <small className="text-muted d-block mt-2">
          AI will search the document and provide an answer based on its content.
        </small>
      )}
    </div>
  );
}
