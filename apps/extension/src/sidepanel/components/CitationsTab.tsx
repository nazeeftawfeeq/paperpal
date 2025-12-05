import React, { useState, useEffect } from 'react';
import { CitationMetadata, MessageResponse } from '../../shared/types/messages';
import { CitationResponse } from '../../shared/types/api';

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
    <div style={{ padding: '15px', overflowY: 'auto', height: '100%' }}>
      <h3 style={{ margin: '0 0 20px 0', fontSize: '16px' }}>Generate Citation</h3>

      <form onSubmit={handleGenerate}>
        {/* Title */}
        <div style={{ marginBottom: '15px' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px', color: '#666' }}>
            Title *
          </label>
          <input
            type="text"
            value={metadata.title}
            onChange={(e) => setMetadata({ ...metadata, title: e.target.value })}
            required
            style={{
              width: '100%',
              padding: '8px',
              border: '1px solid #ddd',
              borderRadius: '4px',
              fontSize: '14px',
              boxSizing: 'border-box'
            }}
          />
        </div>

        {/* Author */}
        <div style={{ marginBottom: '15px' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px', color: '#666' }}>
            Author
          </label>
          <input
            type="text"
            value={metadata.author}
            onChange={(e) => setMetadata({ ...metadata, author: e.target.value })}
            placeholder="Last, First"
            style={{
              width: '100%',
              padding: '8px',
              border: '1px solid #ddd',
              borderRadius: '4px',
              fontSize: '14px',
              boxSizing: 'border-box'
            }}
          />
        </div>

        {/* Publication Date */}
        <div style={{ marginBottom: '15px' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px', color: '#666' }}>
            Publication Date
          </label>
          <input
            type="date"
            value={metadata.publicationDate}
            onChange={(e) => setMetadata({ ...metadata, publicationDate: e.target.value })}
            style={{
              width: '100%',
              padding: '8px',
              border: '1px solid #ddd',
              borderRadius: '4px',
              fontSize: '14px',
              boxSizing: 'border-box'
            }}
          />
        </div>

        {/* URL */}
        <div style={{ marginBottom: '15px' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px', color: '#666' }}>
            URL *
          </label>
          <input
            type="url"
            value={metadata.url}
            onChange={(e) => setMetadata({ ...metadata, url: e.target.value })}
            required
            style={{
              width: '100%',
              padding: '8px',
              border: '1px solid #ddd',
              borderRadius: '4px',
              fontSize: '14px',
              boxSizing: 'border-box'
            }}
          />
        </div>

        {/* Access Date */}
        <div style={{ marginBottom: '15px' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px', color: '#666' }}>
            Access Date *
          </label>
          <input
            type="date"
            value={metadata.accessDate}
            onChange={(e) => setMetadata({ ...metadata, accessDate: e.target.value })}
            required
            style={{
              width: '100%',
              padding: '8px',
              border: '1px solid #ddd',
              borderRadius: '4px',
              fontSize: '14px',
              boxSizing: 'border-box'
            }}
          />
        </div>

        {/* Citation Style */}
        <div style={{ marginBottom: '20px' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '8px', color: '#666' }}>
            Citation Style
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {styles.map((s) => (
              <button
                key={s.value}
                type="button"
                onClick={() => handleStyleChange(s.value)}
                style={{
                  padding: '6px 12px',
                  backgroundColor: style === s.value ? '#0d6efd' : 'white',
                  color: style === s.value ? 'white' : '#333',
                  border: '1px solid #ddd',
                  borderRadius: '4px',
                  cursor: 'pointer',
                  fontSize: '12px',
                  fontWeight: style === s.value ? 'bold' : 'normal'
                }}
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
          style={{
            width: '100%',
            padding: '10px',
            backgroundColor: loading || !metadata.title || !metadata.url ? '#ccc' : '#198754',
            color: 'white',
            border: 'none',
            borderRadius: '4px',
            cursor: loading || !metadata.title || !metadata.url ? 'not-allowed' : 'pointer',
            fontSize: '14px',
            fontWeight: 'bold',
            marginBottom: '20px'
          }}
        >
          {loading ? 'Generating...' : 'Generate Citation'}
        </button>
      </form>

      {/* Error */}
      {error && (
        <div style={{ padding: '12px', backgroundColor: '#f8d7da', color: '#721c24', borderRadius: '4px', fontSize: '13px', marginBottom: '15px' }}>
          {error}
        </div>
      )}

      {/* Citation preview */}
      {citation && (
        <div>
          <div style={{ fontSize: '12px', fontWeight: 'bold', marginBottom: '8px', color: '#666' }}>
            Preview:
          </div>
          <div style={{
            padding: '15px',
            backgroundColor: '#f8f9fa',
            border: '1px solid #ddd',
            borderRadius: '4px',
            fontSize: '13px',
            lineHeight: '1.6',
            marginBottom: '15px',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word'
          }}>
            {citation}
          </div>

          {/* Action buttons */}
          <button
            onClick={handleCopyToClipboard}
            style={{
              width: '100%',
              padding: '10px',
              backgroundColor: copied ? '#198754' : '#0d6efd',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
              fontSize: '14px',
              fontWeight: 'bold',
              marginBottom: '10px'
            }}
          >
            {copied ? '✓ Copied!' : '📋 Copy to Clipboard'}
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
              style={{
                width: '100%',
                padding: '10px',
                backgroundColor: 'white',
                color: '#333',
                border: '1px solid #ddd',
                borderRadius: '4px',
                cursor: 'pointer',
                fontSize: '14px',
                fontWeight: 'bold'
              }}
            >
              💾 Download BibTeX
            </button>
          )}
        </div>
      )}
    </div>
  );
}
