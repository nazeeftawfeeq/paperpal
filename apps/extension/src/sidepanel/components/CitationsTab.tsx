import React, { useState, useEffect } from 'react';
import { CitationMetadata, MessageResponse } from '../../shared/types/messages';
import { CitationResponse } from '../../shared/types/api';
import { BookOpen, Copy, Check, Download, Loader2, AlertCircle, RefreshCw } from 'lucide-react';

type CitationStyle = 'apa' | 'mla' | 'chicago' | 'ieee' | 'harvard' | 'bibtex';

export default function CitationsTab() {
  const [metadata, setMetadata] = useState<CitationMetadata>({
    title: '',
    author: '',
    publicationDate: '',
    url: '',
    accessDate: new Date().toISOString().split('T')[0],
    style: 'apa'
  });
  const [style, setStyle] = useState<CitationStyle>('apa');
  const [citation, setCitation] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    extractPageMetadata();
  }, []);

  const extractPageMetadata = async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab.id) return;

      let response;
      try {
        response = await chrome.tabs.sendMessage(tab.id, { action: 'extractPageData' });
      } catch (err) {
        // Content script not loaded - inject it
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['src/content/index.ts']
        });
        // Wait a bit for script to load
        await new Promise(resolve => setTimeout(resolve, 100));
        // Try again
        response = await chrome.tabs.sendMessage(tab.id, { action: 'extractPageData' });
      }

      if (response.success) {
        const pageData = response.data;
        setMetadata({
          title: pageData.title || '',
          author: pageData.metadata?.author || '',
          publicationDate: '',
          url: pageData.url || '',
          accessDate: new Date().toISOString().split('T')[0],
          style: 'apa'
        });
        // Auto-generate citation with extracted data
        generateCitationWithData({
          title: pageData.title,
          author: pageData.metadata?.author || '',
          publicationDate: '',
          url: pageData.url,
          accessDate: new Date().toISOString().split('T')[0],
          style: 'apa'
        });
      }
    } catch (err) {
      console.error('Failed to extract metadata:', err);
      setError('Failed to extract page metadata. Try reloading the page.');
    }
  };

  const generateCitationWithData = async (data: CitationMetadata) => {
    setLoading(true);
    setError('');

    try {
      const response = await chrome.runtime.sendMessage({
        action: 'generateCitation',
        data: { ...data, style }
      }) as MessageResponse<CitationResponse>;

      if (response.success) {
        setCitation(response.data.citation);
      } else {
        setError(response.error || 'Failed to generate citation');
      }
    } catch (err: any) {
      setError(err.message || 'An error occurred');
    } finally {
      setLoading(false);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    await generateCitationWithData(metadata);
  };

  const handleStyleChange = (newStyle: CitationStyle) => {
    setStyle(newStyle);
    if (citation) {
      generateCitationWithData(metadata);
    }
  };

  const handleCopyToClipboard = async () => {
    try {
      await navigator.clipboard.writeText(citation);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  };

  const styles: { value: CitationStyle; label: string }[] = [
    { value: 'apa', label: 'APA' },
    { value: 'mla', label: 'MLA' },
    { value: 'chicago', label: 'Chicago' },
    { value: 'ieee', label: 'IEEE' },
    { value: 'harvard', label: 'Harvard' },
    { value: 'bibtex', label: 'BibTeX' }
  ];

  return (
    <div className="citation-container">
      {/* Header with explanation */}
      <div className="citation-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
          <div style={{ width: '32px', height: '32px', backgroundColor: '#f3e8ff', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#9333ea' }}>
            <BookOpen size={16} />
          </div>
          <h3 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: '#111827' }}>
            Generate Citation
          </h3>
        </div>
        
        <div className="card" style={{ padding: '16px', marginBottom: '16px' }}>
          <div style={{ fontSize: '12px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '8px' }}>
            Common Use Cases
          </div>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '14px', color: '#4b5563' }}>
            <li style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
              <span style={{ color: '#9333ea', marginTop: '2px' }}>•</span>
              <span>Citing blog posts in your literature review</span>
            </li>
            <li style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
              <span style={{ color: '#9333ea', marginTop: '2px' }}>•</span>
              <span>Referencing online documentation</span>
            </li>
            <li style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
              <span style={{ color: '#9333ea', marginTop: '2px' }}>•</span>
              <span>Adding web sources to bibliography</span>
            </li>
          </ul>
        </div>
      </div>

      <form onSubmit={handleGenerate} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {/* Title */}
        <div className="form-group">
          <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
            Title <span style={{ color: '#dc2626' }}>*</span>
          </label>
          <input
            type="text"
            value={metadata.title}
            onChange={(e) => setMetadata({ ...metadata, title: e.target.value })}
            required
            className="input"
          />
        </div>

        {/* Author */}
        <div className="form-group">
          <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
            Author
          </label>
          <input
            type="text"
            value={metadata.author}
            onChange={(e) => setMetadata({ ...metadata, author: e.target.value })}
            placeholder="Last, First"
            className="input"
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
          {/* Publication Date */}
          <div className="form-group">
            <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
              Publication Date
            </label>
            <input
              type="date"
              value={metadata.publicationDate}
              onChange={(e) => setMetadata({ ...metadata, publicationDate: e.target.value })}
              className="input"
            />
          </div>

          {/* Access Date */}
          <div className="form-group">
            <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
              Access Date <span style={{ color: '#dc2626' }}>*</span>
            </label>
            <input
              type="date"
              value={metadata.accessDate}
              onChange={(e) => setMetadata({ ...metadata, accessDate: e.target.value })}
              required
              className="input"
            />
          </div>
        </div>

        {/* URL */}
        <div className="form-group">
          <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
            URL <span style={{ color: '#dc2626' }}>*</span>
          </label>
          <input
            type="url"
            value={metadata.url}
            onChange={(e) => setMetadata({ ...metadata, url: e.target.value })}
            required
            className="input"
          />
        </div>

        {/* Citation Style */}
        <div className="form-group">
          <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: '#374151', marginBottom: '8px' }}>
            Citation Style
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {styles.map((s) => (
              <button
                key={s.value}
                type="button"
                onClick={() => handleStyleChange(s.value)}
                className={`style-chip ${style === s.value ? 'active' : ''}`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Generate button */}
        <button
          type="submit"
          disabled={loading || !metadata.title || !metadata.url}
          className="btn btn-success w-full"
          style={{ padding: '10px' }}
        >
          {loading ? (
            <>
              <Loader2 size={16} className="animate-spin" style={{ marginRight: '8px' }} />
              Generating...
            </>
          ) : (
            <>
              <RefreshCw size={16} style={{ marginRight: '8px' }} />
              Generate Citation
            </>
          )}
        </button>
      </form>

      {/* Error */}
      {error && (
        <div className="error-message" style={{ marginTop: '16px' }}>
          <AlertCircle size={16} />
          {error}
        </div>
      )}

      {/* Citation preview */}
      {citation && (
        <div style={{ marginTop: '24px', animation: 'fadeIn 0.3s ease-in-out' }}>
          <div style={{ fontSize: '12px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '8px' }}>
            Preview
          </div>
          <div className="citation-preview">
            {citation}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '12px' }}>
            <button
              onClick={handleCopyToClipboard}
              className={`btn w-full ${copied ? 'btn-success' : 'btn-primary'}`}
              style={{ padding: '10px' }}
            >
              {copied ? (
                <>
                  <Check size={16} style={{ marginRight: '8px' }} />
                  Copied!
                </>
              ) : (
                <>
                  <Copy size={16} style={{ marginRight: '8px' }} />
                  Copy to Clipboard
                </>
              )}
            </button>

            {style === 'bibtex' && (
              <button
                onClick={() => {
                  const blob = new Blob([citation], { type: 'text/plain' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `citation.bib`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="btn btn-secondary w-full"
                style={{ padding: '10px' }}
              >
                <Download size={16} style={{ marginRight: '8px' }} />
                Download BibTeX
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
