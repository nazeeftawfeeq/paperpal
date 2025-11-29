import { useState, type KeyboardEvent, useRef, useEffect } from 'react';
import { Send } from 'lucide-react';
import { Button, Form, Spinner } from 'react-bootstrap';
import { useMobile } from '../../../hooks/useMobile';

interface ChatInputProps {
  onSendMessage: (message: string) => void;
  disabled?: boolean;
  placeholder?: string;
}

export function ChatInput({
  onSendMessage,
  disabled = false,
  placeholder = 'Type a message...',
}: ChatInputProps) {
  const { isMobile } = useMobile();
  const [message, setMessage] = useState('');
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

    onSendMessage(trimmed);
    setMessage('');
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
    <div
      className="bg-white p-4"
      style={{
        borderTop: '1px solid #e9ecef',
        boxShadow: '0 -2px 10px rgba(0, 0, 0, 0.05)',
        paddingBottom: isMobile ? 'calc(1rem + env(safe-area-inset-bottom))' : '1rem',
      }}
    >
      {/* Input area */}
      <div className="d-flex gap-3 align-items-end">
        <div className="flex-grow-1">
          <Form.Control
            ref={textareaRef}
            as="textarea"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            disabled={disabled}
            rows={1}
            style={{
              resize: 'none',
              maxHeight: '150px',
              overflow: 'auto',
              borderRadius: '12px',
              border: '2px solid #e9ecef',
              padding: '12px 16px',
              fontSize: '0.95rem',
              transition: 'all 0.2s',
            }}
            onFocus={(e) => {
              e.target.style.borderColor = '#0d6efd';
              e.target.style.boxShadow = '0 0 0 0.25rem rgba(13, 110, 253, 0.25)';
            }}
            onBlur={(e) => {
              e.target.style.borderColor = '#ced4da';
              e.target.style.boxShadow = 'none';
            }}
          />
          {(isNearLimit || isOverLimit) && (
            <small className={isOverLimit ? 'text-danger' : 'text-warning'} style={{ fontSize: '0.75rem' }}>
              {charCount} / {maxChars}
            </small>
          )}
        </div>

        <Button
          variant="primary"
          onClick={handleSend}
          disabled={disabled || !message.trim() || isOverLimit}
          className="d-flex align-items-center justify-content-center"
          style={{
            width: isMobile ? '44px' : '40px',
            height: isMobile ? '44px' : '40px',
            borderRadius: '8px',
            padding: 0,
          }}
        >
          {disabled ? (
            <Spinner animation="border" size="sm" />
          ) : (
            <Send size={18} />
          )}
        </Button>
      </div>
      <small className="text-muted d-block mt-2" style={{ fontSize: '0.75rem' }}>
        Press <kbd style={{ fontSize: '0.7rem', padding: '2px 6px' }}>Enter</kbd> to send · <kbd style={{ fontSize: '0.7rem', padding: '2px 6px' }}>Shift+Enter</kbd> for new line
      </small>
    </div>
  );
}
