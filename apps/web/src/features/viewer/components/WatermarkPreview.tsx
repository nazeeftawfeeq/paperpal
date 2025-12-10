import { useMemo } from 'react';

interface WatermarkPreviewProps {
  position: 'diagonal' | 'header' | 'footer' | 'corner';
  opacity: number;
  color: string;
  text: string;
}

export function WatermarkPreview({ position, opacity, color, text }: WatermarkPreviewProps) {
  const displayText = useMemo(() => {
    return text
      .replace('{user.name}', 'John Doe')
      .replace('{date}', new Date().toLocaleDateString())
      .replace('{time}', new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  }, [text]);

  const getWatermarkStyle = (): React.CSSProperties => {
    const baseStyle: React.CSSProperties = {
      color: color,
      opacity: opacity / 100,
      fontFamily: 'Arial, sans-serif',
      fontWeight: 'bold',
      fontSize: '11px',
      pointerEvents: 'none',
      userSelect: 'none',
      whiteSpace: 'nowrap',
    };

    switch (position) {
      case 'diagonal':
        return {
          ...baseStyle,
          position: 'absolute',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%) rotate(-45deg)',
          fontSize: '13px',
        };
      case 'header':
        return {
          ...baseStyle,
          position: 'absolute',
          top: '8px',
          left: '50%',
          transform: 'translateX(-50%)',
        };
      case 'footer':
        return {
          ...baseStyle,
          position: 'absolute',
          bottom: '8px',
          left: '50%',
          transform: 'translateX(-50%)',
        };
      case 'corner':
        return {
          ...baseStyle,
          position: 'absolute',
          top: '8px',
          right: '8px',
          fontSize: '9px',
        };
      default:
        return baseStyle;
    }
  };

  return (
    <div
      className="border rounded mb-3"
      style={{
        position: 'relative',
        height: '160px',
        backgroundColor: '#f8f9fa',
        overflow: 'hidden'
      }}
    >
      <div
        className="text-muted mb-1 px-2 pt-2"
        style={{ fontSize: '0.75rem', fontWeight: 500 }}
      >
        Preview:
      </div>
      <div
        style={{
          position: 'relative',
          height: 'calc(100% - 28px)',
          margin: '0 8px 8px 8px',
          backgroundColor: 'white',
          border: '1px solid #dee2e6',
          borderRadius: '4px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.05)'
        }}
      >
        {/* Simulated page content */}
        <div style={{ padding: '10px', fontSize: '7px', color: '#adb5bd', lineHeight: '1.4' }}>
          <div style={{ marginBottom: '4px', fontWeight: 600 }}>Sample Document Title</div>
          <div style={{ marginBottom: '2px' }}>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</div>
          <div style={{ marginBottom: '2px' }}>Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.</div>
          <div style={{ marginBottom: '2px' }}>Ut enim ad minim veniam, quis nostrud exercitation ullamco.</div>
          <div>Laboris nisi ut aliquip ex ea commodo consequat.</div>
        </div>

        {/* Watermark overlay */}
        <div style={getWatermarkStyle()}>
          {displayText}
        </div>
      </div>
    </div>
  );
}
