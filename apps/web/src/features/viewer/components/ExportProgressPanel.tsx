import { X, Minimize2, Maximize2 } from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import type { ExportItem } from '../types/export';
import { ExportProgressItem } from './ExportProgressItem';

interface ExportProgressPanelProps {
  exports: ExportItem[];
  onRemove: (id: string) => void;
  onCancel: (id: string) => void;
  onDownload: (url: string, filename: string) => void;
  onClose: () => void;
  anchorRef?: React.RefObject<HTMLButtonElement | null>;
}

export function ExportProgressPanel({
  exports,
  onRemove,
  onCancel,
  onDownload,
  onClose,
  anchorRef,
}: ExportProgressPanelProps) {
  const [isMinimized, setIsMinimized] = useState(false);
  const [position, setPosition] = useState({ top: 110, right: 16 });
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const updatePosition = () => {
      if (anchorRef?.current && panelRef.current) {
        const anchorRect = anchorRef.current.getBoundingClientRect();

        // Position panel below the anchor button, aligned to the right edge
        const top = anchorRect.bottom + 8;
        const right = window.innerWidth - anchorRect.right;

        setPosition({ top, right });
      }
    };

    // Update position on mount and when window resizes
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition);

    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition);
    };
  }, [anchorRef]);

  // Auto-expand when there are active exports
  useEffect(() => {
    const hasActive = exports.some(e => e.status !== 'completed' && e.status !== 'failed');
    if (hasActive) {
      setIsMinimized(false);
    }
  }, [exports]);

  if (exports.length === 0) {
    return null;
  }

  const activeExports = exports.filter(
    (e) => e.status !== 'completed' && e.status !== 'failed'
  );
  const completedExports = exports.filter((e) => e.status === 'completed');
  const failedExports = exports.filter((e) => e.status === 'failed');

  return (
    <div
      ref={panelRef}
      className="position-fixed bg-white rounded-3 shadow-lg"
      onClick={(e) => e.stopPropagation()}
      style={{
        top: position.top,
        right: position.right,
        width: 400,
        maxWidth: '90vw',
        maxHeight: 600,
        zIndex: 1050,
        overflow: 'hidden',
        border: '1px solid rgba(0,0,0,0.08)',
      }}
    >
      {/* Header */}
      <div
        className="px-3 py-2 d-flex justify-content-between align-items-center border-bottom"
        style={{
          background: '#f8f9fa',
        }}
      >
        <div className="d-flex align-items-center gap-2">
          <h6 className="mb-0 fw-semibold" style={{ fontSize: '0.875rem' }}>
            Exports
          </h6>
          <span style={{ fontSize: '0.75rem', color: '#6c757d' }}>
            ({activeExports.length} active, {completedExports.length} completed
            {failedExports.length > 0 && `, ${failedExports.length} failed`})
          </span>
        </div>
        <div className="d-flex align-items-center gap-1">
          <button
            onClick={() => setIsMinimized(!isMinimized)}
            className="btn btn-sm border-0 p-1"
            title={isMinimized ? 'Expand' : 'Collapse'}
            style={{
              width: 24,
              height: 24,
              background: 'transparent',
              color: '#6c757d',
              borderRadius: '6px',
              transition: 'all 0.2s',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = '#e9ecef';
              e.currentTarget.style.color = '#212529';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent';
              e.currentTarget.style.color = '#6c757d';
            }}
          >
            {isMinimized ? <Maximize2 size={14} /> : <Minimize2 size={14} />}
          </button>
          <button
            onClick={onClose}
            className="btn btn-sm border-0 p-1"
            title="Close"
            style={{
              width: 24,
              height: 24,
              background: 'transparent',
              color: '#6c757d',
              borderRadius: '6px',
              transition: 'all 0.2s',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = '#e9ecef';
              e.currentTarget.style.color = '#212529';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent';
              e.currentTarget.style.color = '#6c757d';
            }}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Export list - scrollable */}
      {!isMinimized && (
        <div className="overflow-auto" style={{ maxHeight: 520 }}>
          {exports.map((exportItem) => (
            <ExportProgressItem
              key={exportItem.id}
              export={exportItem}
              onRemove={onRemove}
              onCancel={onCancel}
              onDownload={onDownload}
            />
          ))}
        </div>
      )}
    </div>
  );
}
