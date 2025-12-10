import { useState } from 'react';
import { X, Download, FileText, AlertCircle } from 'lucide-react';
import type { ExportOptions } from '../hooks/useExportDocument';

interface ExportOptionsModalProps {
  documentTitle: string;
  annotationCount: number;
  onClose: () => void;
  onExport: (options: ExportOptions) => void;
  isExporting?: boolean;
}

export function ExportOptionsModal({
  documentTitle,
  annotationCount,
  onClose,
  onExport,
  isExporting = false,
}: ExportOptionsModalProps) {
  // Annotation filters
  const [includeHighlights, setIncludeHighlights] = useState(true);
  const [includeNotes, setIncludeNotes] = useState(true);
  const [includeDrawings, setIncludeDrawings] = useState(true);
  const [includeOwnAnnotations, setIncludeOwnAnnotations] = useState(true);
  const [includeOthersAnnotations, setIncludeOthersAnnotations] = useState(false);

  // Note rendering
  const [noteRenderMode, setNoteRenderMode] = useState<'popup' | 'textbox' | 'none'>('popup');
  const [includeSelectedText, setIncludeSelectedText] = useState(true);
  const [showAuthorNames, setShowAuthorNames] = useState(true);

  // Watermark settings
  const [watermarkEnabled, setWatermarkEnabled] = useState(true);
  const [watermarkText, setWatermarkText] = useState('DRAFT - {user.name} - {date}');
  const [watermarkPosition, setWatermarkPosition] = useState<'diagonal' | 'header' | 'footer' | 'corner'>('diagonal');
  const [watermarkOpacity, setWatermarkOpacity] = useState(30);
  const [watermarkColor, setWatermarkColor] = useState('#888888');

  // Advanced settings (reserved for future use)
  // const [showAdvanced, setShowAdvanced] = useState(false);

  const handleExport = () => {
    const types: ('highlight' | 'note' | 'draw')[] = [];
    if (includeHighlights) types.push('highlight');
    if (includeNotes) types.push('note');
    if (includeDrawings) types.push('draw');

    const options: ExportOptions = {
      include_annotations: types.length > 0,
      annotation_filters: {
        types,
        include_own: includeOwnAnnotations,
        include_others: includeOthersAnnotations,
      },
      note_render_mode: noteRenderMode,
      include_selected_text_in_popup: includeSelectedText,
      show_author_names: showAuthorNames,
      watermark: {
        enabled: watermarkEnabled,
        type: 'text',
        text: watermarkText,
        position: watermarkPosition,
        opacity: watermarkOpacity,
        color: watermarkColor,
        font_size: 60,
      },
    };

    onExport(options);
  };

  return (
    <div
      className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center"
      style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 9999 }}
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3 shadow"
        style={{ width: '600px', maxWidth: '95vw', maxHeight: '90vh', overflow: 'auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="d-flex justify-content-between align-items-center px-4 py-3"
          style={{ borderBottom: '1px solid #e9ecef', position: 'sticky', top: 0, backgroundColor: 'white', zIndex: 1 }}
        >
          <div>
            <h5 className="mb-1" style={{ fontSize: '1.1rem', fontWeight: 600 }}>
              Export PDF with Annotations
            </h5>
            <div className="text-muted" style={{ fontSize: '0.85rem' }}>
              <FileText size={14} className="me-1" style={{ display: 'inline', verticalAlign: 'middle' }} />
              {documentTitle} · {annotationCount} annotations
            </div>
          </div>
          <button
            className="btn btn-sm p-0"
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: '#6c757d' }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Content */}
        <div className="px-4 py-3">
          {/* Annotations Section */}
          <div className="mb-4">
            <h6 className="mb-3" style={{ fontSize: '0.95rem', fontWeight: 600 }}>
              Annotations
            </h6>

            <div className="mb-3">
              <label className="form-label" style={{ fontSize: '0.9rem', fontWeight: 500 }}>
                Types to include
              </label>
              <div className="d-flex gap-3">
                <div className="form-check">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="includeHighlights"
                    checked={includeHighlights}
                    onChange={(e) => setIncludeHighlights(e.target.checked)}
                  />
                  <label className="form-check-label" htmlFor="includeHighlights" style={{ fontSize: '0.9rem' }}>
                    Highlights
                  </label>
                </div>
                <div className="form-check">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="includeNotes"
                    checked={includeNotes}
                    onChange={(e) => setIncludeNotes(e.target.checked)}
                  />
                  <label className="form-check-label" htmlFor="includeNotes" style={{ fontSize: '0.9rem' }}>
                    Notes
                  </label>
                </div>
                <div className="form-check">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="includeDrawings"
                    checked={includeDrawings}
                    onChange={(e) => setIncludeDrawings(e.target.checked)}
                  />
                  <label className="form-check-label" htmlFor="includeDrawings" style={{ fontSize: '0.9rem' }}>
                    Drawings
                  </label>
                </div>
              </div>
            </div>

            <div>
              <label className="form-label" style={{ fontSize: '0.9rem', fontWeight: 500 }}>
                Authors
              </label>
              <div className="d-flex gap-3">
                <div className="form-check">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="includeOwn"
                    checked={includeOwnAnnotations}
                    onChange={(e) => setIncludeOwnAnnotations(e.target.checked)}
                  />
                  <label className="form-check-label" htmlFor="includeOwn" style={{ fontSize: '0.9rem' }}>
                    My annotations
                  </label>
                </div>
                <div className="form-check">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="includeOthers"
                    checked={includeOthersAnnotations}
                    onChange={(e) => setIncludeOthersAnnotations(e.target.checked)}
                  />
                  <label className="form-check-label" htmlFor="includeOthers" style={{ fontSize: '0.9rem' }}>
                    Others' annotations
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Note Display Section */}
          {includeNotes && (
            <div className="mb-4">
              <h6 className="mb-3" style={{ fontSize: '0.95rem', fontWeight: 600 }}>
                Notes Display
              </h6>

              <div className="mb-3">
                <div className="form-check mb-2">
                  <input
                    className="form-check-input"
                    type="radio"
                    name="noteRenderMode"
                    id="notePopup"
                    checked={noteRenderMode === 'popup'}
                    onChange={() => setNoteRenderMode('popup')}
                  />
                  <label className="form-check-label" htmlFor="notePopup" style={{ fontSize: '0.9rem' }}>
                    As popup annotations (clickable icons)
                  </label>
                </div>
                <div className="form-check mb-2">
                  <input
                    className="form-check-input"
                    type="radio"
                    name="noteRenderMode"
                    id="noteTextbox"
                    checked={noteRenderMode === 'textbox'}
                    onChange={() => setNoteRenderMode('textbox')}
                  />
                  <label className="form-check-label" htmlFor="noteTextbox" style={{ fontSize: '0.9rem' }}>
                    As text boxes (always visible)
                  </label>
                </div>
                <div className="form-check">
                  <input
                    className="form-check-input"
                    type="radio"
                    name="noteRenderMode"
                    id="noteNone"
                    checked={noteRenderMode === 'none'}
                    onChange={() => setNoteRenderMode('none')}
                  />
                  <label className="form-check-label" htmlFor="noteNone" style={{ fontSize: '0.9rem' }}>
                    Don't include notes
                  </label>
                </div>
              </div>

              {noteRenderMode !== 'none' && (
                <div>
                  <div className="form-check mb-2">
                    <input
                      className="form-check-input"
                      type="checkbox"
                      id="includeSelectedText"
                      checked={includeSelectedText}
                      onChange={(e) => setIncludeSelectedText(e.target.checked)}
                    />
                    <label className="form-check-label" htmlFor="includeSelectedText" style={{ fontSize: '0.9rem' }}>
                      Include selected text in {noteRenderMode === 'popup' ? 'popup' : 'text box'}
                    </label>
                  </div>
                  <div className="form-check">
                    <input
                      className="form-check-input"
                      type="checkbox"
                      id="showAuthorNames"
                      checked={showAuthorNames}
                      onChange={(e) => setShowAuthorNames(e.target.checked)}
                    />
                    <label className="form-check-label" htmlFor="showAuthorNames" style={{ fontSize: '0.9rem' }}>
                      Show author names
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Watermark Section */}
          <div className="mb-4">
            <div className="d-flex align-items-center justify-content-between mb-3">
              <h6 className="mb-0" style={{ fontSize: '0.95rem', fontWeight: 600 }}>
                Watermark
              </h6>
              <div className="form-check form-switch">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="watermarkEnabled"
                  checked={watermarkEnabled}
                  onChange={(e) => setWatermarkEnabled(e.target.checked)}
                />
              </div>
            </div>

            {watermarkEnabled && (
              <>
                <div className="mb-3">
                  <label className="form-label" style={{ fontSize: '0.9rem', fontWeight: 500 }}>
                    Text
                  </label>
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    value={watermarkText}
                    onChange={(e) => setWatermarkText(e.target.value)}
                    placeholder="DRAFT - {user.name} - {date}"
                  />
                  <small className="text-muted" style={{ fontSize: '0.8rem' }}>
                    Use {'{user.name}'}, {'{date}'}, {'{time}'} for dynamic values
                  </small>
                </div>

                <div className="mb-3">
                  <label className="form-label" style={{ fontSize: '0.9rem', fontWeight: 500 }}>
                    Position
                  </label>
                  <select
                    className="form-select form-select-sm"
                    value={watermarkPosition}
                    onChange={(e) => setWatermarkPosition(e.target.value as any)}
                  >
                    <option value="diagonal">Diagonal (45°)</option>
                    <option value="header">Header</option>
                    <option value="footer">Footer</option>
                    <option value="corner">Corner stamp</option>
                  </select>
                </div>

                <div className="mb-3">
                  <label className="form-label" style={{ fontSize: '0.9rem', fontWeight: 500 }}>
                    Opacity: {watermarkOpacity}%
                  </label>
                  <input
                    type="range"
                    className="form-range"
                    min="0"
                    max="100"
                    value={watermarkOpacity}
                    onChange={(e) => setWatermarkOpacity(Number(e.target.value))}
                  />
                </div>

                <div>
                  <label className="form-label" style={{ fontSize: '0.9rem', fontWeight: 500 }}>
                    Color
                  </label>
                  <div className="d-flex gap-2 align-items-center">
                    <input
                      type="color"
                      className="form-control form-control-color"
                      value={watermarkColor}
                      onChange={(e) => setWatermarkColor(e.target.value)}
                      style={{ width: '60px', height: '38px' }}
                    />
                    <input
                      type="text"
                      className="form-control form-control-sm"
                      value={watermarkColor}
                      onChange={(e) => setWatermarkColor(e.target.value)}
                      style={{ width: '100px' }}
                    />
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Warning if no annotations selected */}
          {!includeHighlights && !includeNotes && !includeDrawings && (
            <div className="alert alert-warning py-2 px-3" style={{ fontSize: '0.85rem' }}>
              <AlertCircle size={16} className="me-2" style={{ display: 'inline', verticalAlign: 'middle' }} />
              No annotation types selected. Only watermark will be applied.
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="d-flex justify-content-end gap-2 px-4 py-3"
          style={{ borderTop: '1px solid #e9ecef', position: 'sticky', bottom: 0, backgroundColor: 'white' }}
        >
          <button className="btn btn-secondary btn-sm" onClick={onClose} disabled={isExporting}>
            Cancel
          </button>
          <button
            className="btn btn-primary btn-sm d-flex align-items-center gap-2"
            onClick={handleExport}
            disabled={isExporting}
          >
            {isExporting ? (
              <>
                <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                Exporting...
              </>
            ) : (
              <>
                <Download size={16} />
                Download PDF
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
