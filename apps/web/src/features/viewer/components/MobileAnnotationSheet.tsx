import { X, Highlighter, MessageSquare, Pencil, Eraser } from 'lucide-react';
import type { ToolType } from '../types/annotations';

interface MobileAnnotationSheetProps {
  isOpen: boolean;
  onClose: () => void;
  selectedTool: ToolType | null;
  onSelectTool: (tool: ToolType | null) => void;
  onOpenDrawingPicker: () => void;
}

const tools = [
  { id: 'highlight' as ToolType, icon: Highlighter, label: 'Highlight', color: '#fef08a' },
  { id: 'note' as ToolType, icon: MessageSquare, label: 'Note', color: '#bfdbfe' },
  { id: 'draw' as ToolType, icon: Pencil, label: 'Draw', color: '#fecaca' },
  { id: 'eraser' as ToolType, icon: Eraser, label: 'Eraser', color: '#e5e7eb' },
];

export function MobileAnnotationSheet({
  isOpen,
  onClose,
  selectedTool,
  onSelectTool,
  onOpenDrawingPicker,
}: MobileAnnotationSheetProps) {
  if (!isOpen) return null;

  return (
    <>
      {/* Backdrop */}
      <div
        className="position-fixed d-md-none"
        style={{
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.5)',
          zIndex: 1070,
        }}
        onClick={onClose}
      />

      {/* Bottom Sheet */}
      <div
        className="position-fixed d-md-none"
        style={{
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: '#ffffff',
          borderRadius: '16px 16px 0 0',
          boxShadow: '0 -4px 24px rgba(0, 0, 0, 0.15)',
          zIndex: 1071,
          paddingBottom: 'env(safe-area-inset-bottom)',
          transform: isOpen ? 'translateY(0)' : 'translateY(100%)',
          transition: 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
        }}
      >
        {/* Drag handle */}
        <div
          className="d-flex justify-content-center pt-2 pb-3"
          style={{ cursor: 'pointer' }}
          onClick={onClose}
        >
          <div
            style={{
              width: 36,
              height: 4,
              backgroundColor: '#d1d5db',
              borderRadius: 2,
            }}
          />
        </div>

        {/* Header */}
        <div className="px-4 pb-3 d-flex align-items-center justify-content-between">
          <h6 className="mb-0 fw-semibold" style={{ fontSize: '1.125rem' }}>
            Annotation Tools
          </h6>
          <button
            type="button"
            className="btn btn-light"
            onClick={onClose}
            style={{
              width: 32,
              height: 32,
              borderRadius: '50%',
              padding: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Tools Grid */}
        <div className="px-4 pb-4">
          <div className="row g-3">
            {tools.map(({ id, icon: Icon, label, color }) => {
              const isActive = selectedTool === id;

              return (
                <div key={id} className="col-6">
                  <button
                    type="button"
                    className={`btn w-100 d-flex flex-column align-items-center justify-content-center ${
                      isActive ? 'btn-primary' : 'btn-light'
                    }`}
                    onClick={() => {
                      if (id === 'draw') {
                        onSelectTool(id);
                        onOpenDrawingPicker();
                      } else {
                        onSelectTool(isActive ? null : id);
                        onClose();
                      }
                    }}
                    style={{
                      minHeight: '100px',
                      borderRadius: '12px',
                      border: isActive ? 'none' : '1px solid #e5e7eb',
                      position: 'relative',
                    }}
                  >
                    {/* Icon with background */}
                    <div
                      className="d-flex align-items-center justify-content-center mb-2"
                      style={{
                        width: 48,
                        height: 48,
                        borderRadius: '12px',
                        backgroundColor: isActive ? 'rgba(255, 255, 255, 0.2)' : color,
                      }}
                    >
                      <Icon
                        size={24}
                        strokeWidth={2}
                        color={isActive ? '#ffffff' : '#374151'}
                      />
                    </div>

                    {/* Label */}
                    <span
                      style={{
                        fontSize: '0.875rem',
                        fontWeight: '600',
                        color: isActive ? '#ffffff' : '#374151',
                      }}
                    >
                      {label}
                    </span>

                    {/* Active indicator */}
                    {isActive && (
                      <div
                        style={{
                          position: 'absolute',
                          top: 8,
                          right: 8,
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          backgroundColor: '#10b981',
                          border: '2px solid #ffffff',
                        }}
                      />
                    )}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Active tool indicator */}
          {selectedTool && (
            <div
              className="mt-3 p-3 rounded"
              style={{
                backgroundColor: '#eff6ff',
                border: '1px solid #dbeafe',
              }}
            >
              <small className="text-primary fw-medium">
                <span style={{ fontSize: '0.875rem' }}>
                  {tools.find(t => t.id === selectedTool)?.label} tool is active
                </span>
              </small>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
