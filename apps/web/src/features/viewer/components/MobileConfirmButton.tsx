import { Check } from 'lucide-react';

interface MobileConfirmButtonProps {
  onConfirm: () => void;
  toolType: 'highlight' | 'note';
}

/**
 * Modern floating confirm button for mobile text selection
 * Appears at top-right when text is selected with highlight/note tool active
 */
export function MobileConfirmButton({ onConfirm, toolType }: MobileConfirmButtonProps) {
  return (
    <button
      type="button"
      className="btn btn-success rounded-circle shadow-lg d-md-none"
      onClick={onConfirm}
      style={{
        position: 'fixed',
        top: 'calc(70px + env(safe-area-inset-top))',
        right: '16px',
        width: '56px',
        height: '56px',
        zIndex: 1050,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: '3px solid #ffffff',
        boxShadow: '0 8px 24px rgba(34, 197, 94, 0.35)',
        animation: 'pulse-scale 1.5s ease-in-out infinite',
      }}
      title={toolType === 'highlight' ? 'Confirm highlight' : 'Add note'}
    >
      <Check size={28} strokeWidth={3} />

      <style>{`
        @keyframes pulse-scale {
          0%, 100% {
            transform: scale(1);
            box-shadow: 0 8px 24px rgba(34, 197, 94, 0.35);
          }
          50% {
            transform: scale(1.05);
            box-shadow: 0 12px 32px rgba(34, 197, 94, 0.45);
          }
        }
      `}</style>
    </button>
  );
}
