import { useState } from 'react';
import { X, Download, FileText, AlertCircle, File, StickyNote, Droplet } from 'lucide-react';
import type { ExportOptions } from '../hooks/useExportDocument';
import { useMobile } from '../../../hooks/useMobile';
import { WatermarkPreview } from './WatermarkPreview';

interface ExportOptionsModalProps {
  documentTitle: string;
  annotationCount: number;
  totalPages?: number;
  onClose: () => void;
  onExport: (options: ExportOptions) => void;
  isExporting?: boolean;
}

export function ExportOptionsModal({
  documentTitle,
  annotationCount,
  totalPages,
  onClose,
  onExport,
  isExporting = false,
}: ExportOptionsModalProps) {
  const { isMobile } = useMobile();

  // Page range settings
  const [pageRangeMode, setPageRangeMode] = useState<'all' | 'custom'>('all');
  const [customPageRange, setCustomPageRange] = useState('');
  const [pageRangeError, setPageRangeError] = useState('');

  // Annotation filters
  const [includeHighlights, setIncludeHighlights] = useState(true);
  const [includeNotes, setIncludeNotes] = useState(true);
  const [includeDrawings, setIncludeDrawings] = useState(true);
  const [includeOwnAnnotations, setIncludeOwnAnnotations] = useState(true);
  const [includeOthersAnnotations, setIncludeOthersAnnotations] = useState(false);

  // Note rendering
  const [noteRenderMode, setNoteRenderMode] = useState<'popup' | 'textbox' | 'none'>('popup');
  const [noteTextboxStyle, setNoteTextboxStyle] = useState<'margin' | 'inline' | 'footnote'>('margin');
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

  // Validate page range
  const validatePageRange = (range: string): boolean => {
    if (!range.trim()) {
      setPageRangeError('Please enter a page range');
      return false;
    }

    // Parse page range (e.g., "1-5, 8, 11-15")
    const parts = range.split(',').map(p => p.trim());

    for (const part of parts) {
      if (part.includes('-')) {
        const [start, end] = part.split('-').map(n => parseInt(n.trim()));
        if (isNaN(start) || isNaN(end) || start < 1 || (totalPages && end > totalPages) || start > end) {
          setPageRangeError(`Invalid range: ${part}`);
          return false;
        }
      } else {
        const page = parseInt(part);
        if (isNaN(page) || page < 1 || (totalPages && page > totalPages)) {
          setPageRangeError(`Invalid page: ${part}`);
          return false;
        }
      }
    }

    setPageRangeError('');
    return true;
  };

  const handleExport = () => {
    // Validate page range if custom mode is selected
    if (pageRangeMode === 'custom' && !validatePageRange(customPageRange)) {
      return;
    }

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
      page_range: {
        mode: pageRangeMode,
        pages: pageRangeMode === 'custom' ? customPageRange : undefined,
      },
      note_render_mode: noteRenderMode,
      note_textbox_style: noteRenderMode === 'textbox' ? noteTextboxStyle : undefined,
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

  // Mobile: Full-screen modal with scrollable content
  if (isMobile) {
    return (
      <>
        {/* Backdrop */}
        <div
          className="position-fixed top-0 start-0 w-100 h-100"
          style={{
            backgroundColor: "rgba(0,0,0,0.5)",
            zIndex: 9999,
          }}
          onClick={onClose}
        />

        {/* Full-screen modal */}
        <div
          className="position-fixed top-0 start-0 w-100 h-100 bg-white d-flex flex-column"
          style={{
            zIndex: 10000,
            paddingTop: "env(safe-area-inset-top)",
            paddingBottom: "env(safe-area-inset-bottom)",
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div
            className="d-flex align-items-center justify-content-between px-3 py-3"
            style={{ borderBottom: "1px solid #e9ecef" }}
          >
            <button
              className="btn btn-sm p-0"
              onClick={onClose}
              disabled={isExporting}
              style={{
                background: "none",
                border: "none",
                color: "#6c757d",
                width: "32px",
                height: "32px",
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <X size={20} />
            </button>
            <h6 className="mb-0" style={{ fontSize: "1rem", fontWeight: 600 }}>
              Export Options
            </h6>
            <div style={{ width: "32px" }} />
          </div>

          {/* Scrollable Content */}
          <div className="flex-fill overflow-auto px-3 py-3">
            {/* Document Info */}
            <div className="mb-4 p-3 rounded" style={{ backgroundColor: "#f8f9fa", border: "1px solid #e9ecef" }}>
              <div className="d-flex align-items-center gap-2 text-muted" style={{ fontSize: "0.875rem" }}>
                <FileText size={16} />
                <div>
                  <div style={{ fontWeight: 600, color: "#212529" }}>{documentTitle}</div>
                  <div>{annotationCount} annotations{totalPages ? ` · ${totalPages} pages` : ''}</div>
                </div>
              </div>
            </div>

            {/* Page Range Section */}
            <div className="mb-4">
              <div className="d-flex align-items-center gap-2 mb-3">
                <File size={18} className="text-primary" />
                <h6 className="mb-0" style={{ fontSize: "0.95rem", fontWeight: 600 }}>
                  Pages
                </h6>
              </div>

              <div className="d-flex flex-column gap-2 mb-3">
                <div className="form-check">
                  <input
                    className="form-check-input"
                    type="radio"
                    id="pageRangeAll"
                    checked={pageRangeMode === 'all'}
                    onChange={() => {
                      setPageRangeMode('all');
                      setPageRangeError('');
                    }}
                    style={{ width: "20px", height: "20px" }}
                  />
                  <label className="form-check-label ms-2" htmlFor="pageRangeAll" style={{ fontSize: "0.9375rem" }}>
                    All Pages{totalPages ? ` (1-${totalPages})` : ''}
                  </label>
                </div>
                <div className="form-check">
                  <input
                    className="form-check-input"
                    type="radio"
                    id="pageRangeCustom"
                    checked={pageRangeMode === 'custom'}
                    onChange={() => setPageRangeMode('custom')}
                    style={{ width: "20px", height: "20px" }}
                  />
                  <label className="form-check-label ms-2" htmlFor="pageRangeCustom" style={{ fontSize: "0.9375rem" }}>
                    Custom Range
                  </label>
                </div>
              </div>

              {pageRangeMode === 'custom' && (
                <div>
                  <input
                    type="text"
                    className={`form-control ${pageRangeError ? 'is-invalid' : ''}`}
                    value={customPageRange}
                    onChange={(e) => {
                      setCustomPageRange(e.target.value);
                      setPageRangeError('');
                    }}
                    placeholder="e.g., 1-5, 8, 11-15"
                    style={{ fontSize: "0.9375rem", padding: "10px" }}
                  />
                  {pageRangeError ? (
                    <div className="invalid-feedback d-block" style={{ fontSize: "0.8125rem" }}>
                      {pageRangeError}
                    </div>
                  ) : (
                    <small className="text-muted d-block mt-1" style={{ fontSize: "0.8125rem" }}>
                      Enter page numbers and ranges separated by commas
                    </small>
                  )}
                </div>
              )}
            </div>

            {/* Annotations Section */}
            <div className="mb-4">
              <h6 className="mb-3" style={{ fontSize: "0.95rem", fontWeight: 600 }}>
                Annotations
              </h6>

              <div className="mb-3">
                <label className="form-label" style={{ fontSize: "0.875rem", fontWeight: 500 }}>
                  Types to include
                </label>
                <div className="d-flex flex-column gap-2">
                  <div className="form-check">
                    <input
                      className="form-check-input"
                      type="checkbox"
                      id="includeHighlights"
                      checked={includeHighlights}
                      onChange={(e) => setIncludeHighlights(e.target.checked)}
                      style={{ width: "20px", height: "20px" }}
                    />
                    <label className="form-check-label ms-2" htmlFor="includeHighlights" style={{ fontSize: "0.9375rem" }}>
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
                      style={{ width: "20px", height: "20px" }}
                    />
                    <label className="form-check-label ms-2" htmlFor="includeNotes" style={{ fontSize: "0.9375rem" }}>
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
                      style={{ width: "20px", height: "20px" }}
                    />
                    <label className="form-check-label ms-2" htmlFor="includeDrawings" style={{ fontSize: "0.9375rem" }}>
                      Drawings
                    </label>
                  </div>
                </div>
              </div>

              <div>
                <label className="form-label" style={{ fontSize: "0.875rem", fontWeight: 500 }}>
                  Authors
                </label>
                <div className="d-flex flex-column gap-2">
                  <div className="form-check">
                    <input
                      className="form-check-input"
                      type="checkbox"
                      id="includeOwn"
                      checked={includeOwnAnnotations}
                      onChange={(e) => setIncludeOwnAnnotations(e.target.checked)}
                      style={{ width: "20px", height: "20px" }}
                    />
                    <label className="form-check-label ms-2" htmlFor="includeOwn" style={{ fontSize: "0.9375rem" }}>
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
                      style={{ width: "20px", height: "20px" }}
                    />
                    <label className="form-check-label ms-2" htmlFor="includeOthers" style={{ fontSize: "0.9375rem" }}>
                      Others' annotations
                    </label>
                  </div>
                </div>
              </div>
            </div>

            {/* Note Display Section */}
            {includeNotes && (
              <div className="mb-4">
                <div className="d-flex align-items-center gap-2 mb-3">
                  <StickyNote size={18} className="text-primary" />
                  <h6 className="mb-0" style={{ fontSize: "0.95rem", fontWeight: 600 }}>
                    Notes Display
                  </h6>
                </div>

                <div className="mb-3 d-flex flex-column gap-2">
                  <div className="form-check">
                    <input
                      className="form-check-input"
                      type="radio"
                      name="noteRenderMode"
                      id="notePopup"
                      checked={noteRenderMode === 'popup'}
                      onChange={() => setNoteRenderMode('popup')}
                      style={{ width: "20px", height: "20px" }}
                    />
                    <label className="form-check-label ms-2" htmlFor="notePopup" style={{ fontSize: "0.9375rem" }}>
                      As popup annotations (clickable icons)
                    </label>
                  </div>
                  <div className="form-check">
                    <input
                      className="form-check-input"
                      type="radio"
                      name="noteRenderMode"
                      id="noteTextbox"
                      checked={noteRenderMode === 'textbox'}
                      onChange={() => setNoteRenderMode('textbox')}
                      style={{ width: "20px", height: "20px" }}
                    />
                    <label className="form-check-label ms-2" htmlFor="noteTextbox" style={{ fontSize: "0.9375rem" }}>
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
                      style={{ width: "20px", height: "20px" }}
                    />
                    <label className="form-check-label ms-2" htmlFor="noteNone" style={{ fontSize: "0.9375rem" }}>
                      Don't include notes
                    </label>
                  </div>
                </div>

                {/* Textbox Style Options */}
                {noteRenderMode === 'textbox' && (
                  <div className="mb-3 ps-3 border-start border-3 border-primary" style={{ borderColor: '#3b82f6 !important' }}>
                    <label className="form-label" style={{ fontSize: "0.875rem", fontWeight: 500, color: "#64748b" }}>
                      Text Box Placement
                    </label>
                    <div className="d-flex flex-column gap-2">
                      <div className="form-check">
                        <input
                          className="form-check-input"
                          type="radio"
                          name="noteTextboxStyle"
                          id="noteMargin"
                          checked={noteTextboxStyle === 'margin'}
                          onChange={() => setNoteTextboxStyle('margin')}
                          style={{ width: "18px", height: "18px" }}
                        />
                        <label className="form-check-label ms-2" htmlFor="noteMargin" style={{ fontSize: "0.875rem" }}>
                          <strong>Margin notes</strong> — Place in page margins with connector lines
                        </label>
                      </div>
                      <div className="form-check">
                        <input
                          className="form-check-input"
                          type="radio"
                          name="noteTextboxStyle"
                          id="noteInline"
                          checked={noteTextboxStyle === 'inline'}
                          onChange={() => setNoteTextboxStyle('inline')}
                          style={{ width: "18px", height: "18px" }}
                        />
                        <label className="form-check-label ms-2" htmlFor="noteInline" style={{ fontSize: "0.875rem" }}>
                          <strong>Inline boxes</strong> — Place near highlighted text
                        </label>
                      </div>
                      <div className="form-check">
                        <input
                          className="form-check-input"
                          type="radio"
                          name="noteTextboxStyle"
                          id="noteFootnote"
                          checked={noteTextboxStyle === 'footnote'}
                          onChange={() => setNoteTextboxStyle('footnote')}
                          style={{ width: "18px", height: "18px" }}
                        />
                        <label className="form-check-label ms-2" htmlFor="noteFootnote" style={{ fontSize: "0.875rem" }}>
                          <strong>Footnotes</strong> — Number highlights and list at bottom
                        </label>
                      </div>
                    </div>
                  </div>
                )}

                {noteRenderMode !== 'none' && (
                  <div className="d-flex flex-column gap-2">
                    <div className="form-check">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id="includeSelectedText"
                        checked={includeSelectedText}
                        onChange={(e) => setIncludeSelectedText(e.target.checked)}
                        style={{ width: "20px", height: "20px" }}
                      />
                      <label className="form-check-label ms-2" htmlFor="includeSelectedText" style={{ fontSize: "0.9375rem" }}>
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
                        style={{ width: "20px", height: "20px" }}
                      />
                      <label className="form-check-label ms-2" htmlFor="showAuthorNames" style={{ fontSize: "0.9375rem" }}>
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
                <div className="d-flex align-items-center gap-2">
                  <Droplet size={18} className="text-primary" />
                  <h6 className="mb-0" style={{ fontSize: "0.95rem", fontWeight: 600 }}>
                    Watermark
                  </h6>
                </div>
                <div className="form-check form-switch">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="watermarkEnabled"
                    checked={watermarkEnabled}
                    onChange={(e) => setWatermarkEnabled(e.target.checked)}
                    style={{ width: "48px", height: "24px" }}
                  />
                </div>
              </div>

              {watermarkEnabled && (
                <>
                  {/* Live Preview */}
                  <WatermarkPreview
                    position={watermarkPosition}
                    opacity={watermarkOpacity}
                    color={watermarkColor}
                    text={watermarkText}
                  />

                  <div className="mb-3">
                    <label className="form-label" style={{ fontSize: "0.875rem", fontWeight: 500 }}>
                      Text
                    </label>
                    <input
                      type="text"
                      className="form-control"
                      value={watermarkText}
                      onChange={(e) => setWatermarkText(e.target.value)}
                      placeholder="DRAFT - {user.name} - {date}"
                      style={{ fontSize: "0.9375rem", padding: "10px" }}
                    />
                    <small className="text-muted" style={{ fontSize: "0.8125rem" }}>
                      Use {'{user.name}'}, {'{date}'}, {'{time}'} for dynamic values
                    </small>
                  </div>

                  <div className="mb-3">
                    <label className="form-label" style={{ fontSize: "0.875rem", fontWeight: 500 }}>
                      Position
                    </label>
                    <select
                      className="form-select"
                      value={watermarkPosition}
                      onChange={(e) => setWatermarkPosition(e.target.value as any)}
                      style={{ fontSize: "0.9375rem", padding: "10px" }}
                    >
                      <option value="diagonal">Diagonal (45°)</option>
                      <option value="header">Header</option>
                      <option value="footer">Footer</option>
                      <option value="corner">Corner stamp</option>
                    </select>
                  </div>

                  <div className="mb-3">
                    <label className="form-label" style={{ fontSize: "0.875rem", fontWeight: 500 }}>
                      Opacity: {watermarkOpacity}%
                    </label>
                    <input
                      type="range"
                      className="form-range"
                      min="0"
                      max="100"
                      value={watermarkOpacity}
                      onChange={(e) => setWatermarkOpacity(Number(e.target.value))}
                      style={{ height: "32px" }}
                    />
                  </div>

                  <div>
                    <label className="form-label" style={{ fontSize: "0.875rem", fontWeight: 500 }}>
                      Color
                    </label>
                    <div className="d-flex gap-2 align-items-center">
                      <input
                        type="color"
                        className="form-control form-control-color"
                        value={watermarkColor}
                        onChange={(e) => setWatermarkColor(e.target.value)}
                        style={{ width: '80px', height: '44px' }}
                      />
                      <input
                        type="text"
                        className="form-control flex-fill"
                        value={watermarkColor}
                        onChange={(e) => setWatermarkColor(e.target.value)}
                        style={{ fontSize: "0.9375rem", padding: "10px" }}
                      />
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Warning if no annotations selected */}
            {!includeHighlights && !includeNotes && !includeDrawings && (
              <div className="alert alert-warning py-3 px-3" style={{ fontSize: "0.875rem" }}>
                <AlertCircle size={18} className="me-2" style={{ display: 'inline', verticalAlign: 'middle' }} />
                No annotation types selected. Only watermark will be applied.
              </div>
            )}
          </div>

          {/* Footer */}
          <div
            className="d-flex flex-column gap-2 px-3 py-3"
            style={{ borderTop: "1px solid #e9ecef" }}
          >
            <button
              className="btn btn-primary w-100 d-flex align-items-center justify-content-center gap-2"
              onClick={handleExport}
              disabled={isExporting}
              style={{
                fontSize: "0.9375rem",
                padding: "12px",
                borderRadius: "12px",
                fontWeight: 600,
              }}
            >
              {isExporting ? (
                <>
                  <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                  Exporting...
                </>
              ) : (
                <>
                  <Download size={18} />
                  Download PDF
                </>
              )}
            </button>
            <button
              className="btn btn-light w-100"
              onClick={onClose}
              disabled={isExporting}
              style={{
                fontSize: "0.9375rem",
                padding: "12px",
                borderRadius: "12px",
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      </>
    );
  }

  // Desktop: Centered modal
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
              {documentTitle} · {annotationCount} annotations{totalPages ? ` · ${totalPages} pages` : ''}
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
          {/* Page Range Section */}
          <div className="mb-4">
            <div className="d-flex align-items-center gap-2 mb-3">
              <File size={16} className="text-primary" />
              <h6 className="mb-0" style={{ fontSize: '0.95rem', fontWeight: 600 }}>
                Pages
              </h6>
            </div>

            <div className="d-flex gap-3 mb-2">
              <div className="form-check">
                <input
                  className="form-check-input"
                  type="radio"
                  id="pageRangeAllDesktop"
                  checked={pageRangeMode === 'all'}
                  onChange={() => {
                    setPageRangeMode('all');
                    setPageRangeError('');
                  }}
                />
                <label className="form-check-label" htmlFor="pageRangeAllDesktop" style={{ fontSize: '0.9rem' }}>
                  All Pages{totalPages ? ` (1-${totalPages})` : ''}
                </label>
              </div>
              <div className="form-check">
                <input
                  className="form-check-input"
                  type="radio"
                  id="pageRangeCustomDesktop"
                  checked={pageRangeMode === 'custom'}
                  onChange={() => setPageRangeMode('custom')}
                />
                <label className="form-check-label" htmlFor="pageRangeCustomDesktop" style={{ fontSize: '0.9rem' }}>
                  Custom Range
                </label>
              </div>
            </div>

            {pageRangeMode === 'custom' && (
              <div>
                <input
                  type="text"
                  className={`form-control form-control-sm ${pageRangeError ? 'is-invalid' : ''}`}
                  value={customPageRange}
                  onChange={(e) => {
                    setCustomPageRange(e.target.value);
                    setPageRangeError('');
                  }}
                  placeholder="e.g., 1-5, 8, 11-15"
                />
                {pageRangeError ? (
                  <div className="invalid-feedback d-block" style={{ fontSize: '0.8rem' }}>
                    {pageRangeError}
                  </div>
                ) : (
                  <small className="text-muted d-block mt-1" style={{ fontSize: '0.8rem' }}>
                    Enter page numbers and ranges separated by commas
                  </small>
                )}
              </div>
            )}
          </div>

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
              <div className="d-flex align-items-center gap-2 mb-3">
                <StickyNote size={16} className="text-primary" />
                <h6 className="mb-0" style={{ fontSize: '0.95rem', fontWeight: 600 }}>
                  Notes Display
                </h6>
              </div>

              <div className="mb-3">
                <div className="form-check mb-2">
                  <input
                    className="form-check-input"
                    type="radio"
                    name="noteRenderModeDesktop"
                    id="notePopupDesktop"
                    checked={noteRenderMode === 'popup'}
                    onChange={() => setNoteRenderMode('popup')}
                  />
                  <label className="form-check-label" htmlFor="notePopupDesktop" style={{ fontSize: '0.9rem' }}>
                    As popup annotations (clickable icons)
                  </label>
                </div>
                <div className="form-check mb-2">
                  <input
                    className="form-check-input"
                    type="radio"
                    name="noteRenderModeDesktop"
                    id="noteTextboxDesktop"
                    checked={noteRenderMode === 'textbox'}
                    onChange={() => setNoteRenderMode('textbox')}
                  />
                  <label className="form-check-label" htmlFor="noteTextboxDesktop" style={{ fontSize: '0.9rem' }}>
                    As text boxes (always visible)
                  </label>
                </div>
                <div className="form-check">
                  <input
                    className="form-check-input"
                    type="radio"
                    name="noteRenderModeDesktop"
                    id="noteNoneDesktop"
                    checked={noteRenderMode === 'none'}
                    onChange={() => setNoteRenderMode('none')}
                  />
                  <label className="form-check-label" htmlFor="noteNoneDesktop" style={{ fontSize: '0.9rem' }}>
                    Don't include notes
                  </label>
                </div>
              </div>

              {/* Textbox Style Options */}
              {noteRenderMode === 'textbox' && (
                <div className="mb-3 ps-3 border-start border-3" style={{ borderColor: '#3b82f6' }}>
                  <label className="form-label" style={{ fontSize: '0.85rem', fontWeight: 500, color: "#64748b" }}>
                    Text Box Placement
                  </label>
                  <div className="d-flex flex-column gap-2">
                    <div className="form-check">
                      <input
                        className="form-check-input"
                        type="radio"
                        name="noteTextboxStyleDesktop"
                        id="noteMarginDesktop"
                        checked={noteTextboxStyle === 'margin'}
                        onChange={() => setNoteTextboxStyle('margin')}
                      />
                      <label className="form-check-label" htmlFor="noteMarginDesktop" style={{ fontSize: '0.85rem' }}>
                        <strong>Margin notes</strong> — Place in page margins with connector lines
                      </label>
                    </div>
                    <div className="form-check">
                      <input
                        className="form-check-input"
                        type="radio"
                        name="noteTextboxStyleDesktop"
                        id="noteInlineDesktop"
                        checked={noteTextboxStyle === 'inline'}
                        onChange={() => setNoteTextboxStyle('inline')}
                      />
                      <label className="form-check-label" htmlFor="noteInlineDesktop" style={{ fontSize: '0.85rem' }}>
                        <strong>Inline boxes</strong> — Place near highlighted text
                      </label>
                    </div>
                    <div className="form-check">
                      <input
                        className="form-check-input"
                        type="radio"
                        name="noteTextboxStyleDesktop"
                        id="noteFootnoteDesktop"
                        checked={noteTextboxStyle === 'footnote'}
                        onChange={() => setNoteTextboxStyle('footnote')}
                      />
                      <label className="form-check-label" htmlFor="noteFootnoteDesktop" style={{ fontSize: '0.85rem' }}>
                        <strong>Footnotes</strong> — Number highlights and list at bottom
                      </label>
                    </div>
                  </div>
                </div>
              )}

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
              <div className="d-flex align-items-center gap-2">
                <Droplet size={16} className="text-primary" />
                <h6 className="mb-0" style={{ fontSize: '0.95rem', fontWeight: 600 }}>
                  Watermark
                </h6>
              </div>
              <div className="form-check form-switch">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="watermarkEnabledDesktop"
                  checked={watermarkEnabled}
                  onChange={(e) => setWatermarkEnabled(e.target.checked)}
                />
              </div>
            </div>

            {watermarkEnabled && (
              <>
                {/* Live Preview */}
                <WatermarkPreview
                  position={watermarkPosition}
                  opacity={watermarkOpacity}
                  color={watermarkColor}
                  text={watermarkText}
                />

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
