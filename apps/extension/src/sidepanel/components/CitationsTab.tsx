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
    <div style={{ padding: '16px', overflowY: 'auto', height: '100%', backgroundColor: 'white' }}>
      {/* Header with explanation */}
      <div style={{ marginBottom: '24px' }}>
        <h3 style={{ margin: '0 0 10px 0', fontSize: '18px', fontWeight: '600', color: '#1f2937' }}>
          📚 Generate Citation
        </h3>
        <p style={{ margin: '0 0 16px 0', fontSize: '13px', color: '#6b7280', lineHeight: '1.6' }}>
          Automatically create properly formatted citations for the current webpage.<br />
          Perfect for citing blog posts, articles, or online resources in your papers.
        </p>

        <div style={{
          backgroundColor: '#f9fafb',
          border: '1px solid #e5e7eb',
          borderRadius: '10px',
          padding: '14px',
          marginBottom: '16px'
        }}>
          <div style={{ fontSize: '11px', fontWeight: '600', color: '#4b5563', marginBottom: '10px' }}>
            💡 COMMON USE CASES
          </div>
          <div style={{ fontSize: '12px', color: '#6b7280', lineHeight: '1.7' }}>
            • Citing blog posts in your literature review<br />
            • Referencing online documentation<br />
            • Adding web sources to bibliography
          </div>
        </div>
      </div>

      <form onSubmit={handleGenerate}>
        {/* Title */}
        <div style={{ marginBottom: '14px' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', marginBottom: '6px', color: '#4b5563' }}>
            Title *
          </label>
          <input
            type="text"
            value={metadata.title}
            onChange={(e) => setMetadata({ ...metadata, title: e.target.value })}
            required
            style={{
              width: '100%',
              padding: '10px 12px',
              border: '1px solid #e5e7eb',
              borderRadius: '8px',
              fontSize: '14px',
              boxSizing: 'border-box',
              outline: 'none',
              transition: 'border-color 0.2s ease'
            }}
            onFocus={(e) => e.currentTarget.style.borderColor = '#2563eb'}
            onBlur={(e) => e.currentTarget.style.borderColor = '#e5e7eb'}
          />
        </div>

        {/* Author */}
        <div style={{ marginBottom: '14px' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', marginBottom: '6px', color: '#4b5563' }}>
            Author
          </label>
          <input
            type="text"
            value={metadata.author}
            onChange={(e) => setMetadata({ ...metadata, author: e.target.value })}
            placeholder="Last, First"
            style={{
              width: '100%',
              padding: '10px 12px',
              border: '1px solid #e5e7eb',
              borderRadius: '8px',
              fontSize: '14px',
              boxSizing: 'border-box',
              outline: 'none',
              transition: 'border-color 0.2s ease'
            }}
            onFocus={(e) => e.currentTarget.style.borderColor = '#2563eb'}
            onBlur={(e) => e.currentTarget.style.borderColor = '#e5e7eb'}
          />
        </div>

        {/* Publication Date */}
        <div style={{ marginBottom: '14px' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', marginBottom: '6px', color: '#4b5563' }}>
            Publication Date
          </label>
          <input
            type="date"
            value={metadata.publicationDate}
            onChange={(e) => setMetadata({ ...metadata, publicationDate: e.target.value })}
            style={{
              width: '100%',
              padding: '10px 12px',
              border: '1px solid #e5e7eb',
              borderRadius: '8px',
              fontSize: '14px',
              boxSizing: 'border-box',
              outline: 'none',
              transition: 'border-color 0.2s ease'
            }}
            onFocus={(e) => e.currentTarget.style.borderColor = '#2563eb'}
            onBlur={(e) => e.currentTarget.style.borderColor = '#e5e7eb'}
          />
        </div>

        {/* URL */}
        <div style={{ marginBottom: '14px' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', marginBottom: '6px', color: '#4b5563' }}>
            URL *
          </label>
          <input
            type="url"
            value={metadata.url}
            onChange={(e) => setMetadata({ ...metadata, url: e.target.value })}
            required
            style={{
              width: '100%',
              padding: '10px 12px',
              border: '1px solid #e5e7eb',
              borderRadius: '8px',
              fontSize: '14px',
              boxSizing: 'border-box',
              outline: 'none',
              transition: 'border-color 0.2s ease'
            }}
            onFocus={(e) => e.currentTarget.style.borderColor = '#2563eb'}
            onBlur={(e) => e.currentTarget.style.borderColor = '#e5e7eb'}
          />
        </div>

        {/* Access Date */}
        <div style={{ marginBottom: '14px' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', marginBottom: '6px', color: '#4b5563' }}>
            Access Date *
          </label>
          <input
            type="date"
            value={metadata.accessDate}
            onChange={(e) => setMetadata({ ...metadata, accessDate: e.target.value })}
            required
            style={{
              width: '100%',
              padding: '10px 12px',
              border: '1px solid #e5e7eb',
              borderRadius: '8px',
              fontSize: '14px',
              boxSizing: 'border-box',
              outline: 'none',
              transition: 'border-color 0.2s ease'
            }}
            onFocus={(e) => e.currentTarget.style.borderColor = '#2563eb'}
            onBlur={(e) => e.currentTarget.style.borderColor = '#e5e7eb'}
          />
        </div>

        {/* Citation Style */}
        <div style={{ marginBottom: '18px' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', marginBottom: '10px', color: '#4b5563' }}>
            Citation Style
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {styles.map((s) => (
              <button
                key={s.value}
                type="button"
                onClick={() => handleStyleChange(s.value)}
                style={{
                  padding: '8px 14px',
                  backgroundColor: style === s.value ? '#2563eb' : 'white',
                  color: style === s.value ? 'white' : '#6b7280',
                  border: '1px solid #e5e7eb',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  fontSize: '12px',
                  fontWeight: style === s.value ? '600' : '500',
                  transition: 'all 0.2s ease'
                }}
                onMouseEnter={(e) => {
                  if (style !== s.value) {
                    e.currentTarget.style.backgroundColor = '#f9fafb';
                  }
                }}
                onMouseLeave={(e) => {
                  if (style !== s.value) {
                    e.currentTarget.style.backgroundColor = 'white';
                  }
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
            padding: '12px',
            backgroundColor: loading || !metadata.title || !metadata.url ? '#e5e7eb' : '#059669',
            color: loading || !metadata.title || !metadata.url ? '#9ca3af' : 'white',
            border: 'none',
            borderRadius: '10px',
            cursor: loading || !metadata.title || !metadata.url ? 'not-allowed' : 'pointer',
            fontSize: '14px',
            fontWeight: '600',
            marginBottom: '20px',
            transition: 'all 0.2s ease'
          }}
          onMouseEnter={(e) => {
            if (!loading && metadata.title && metadata.url) {
              e.currentTarget.style.backgroundColor = '#047857';
            }
          }}
          onMouseLeave={(e) => {
            if (!loading && metadata.title && metadata.url) {
              e.currentTarget.style.backgroundColor = '#059669';
            }
          }}
        >
          {loading ? 'Generating...' : 'Generate Citation'}
        </button>
      </form>

      {/* Error */}
      {error && (
        <div style={{ padding: '14px', backgroundColor: '#fef2f2', color: '#991b1b', border: '1px solid #fecaca', borderRadius: '10px', fontSize: '13px', marginBottom: '16px' }}>
          {error}
        </div>
      )}

      {/* Citation preview */}
      {citation && (
        <div>
          <div style={{ fontSize: '12px', fontWeight: '600', marginBottom: '10px', color: '#4b5563' }}>
            PREVIEW
          </div>
          <div style={{
            padding: '16px',
            backgroundColor: '#f9fafb',
            border: '1px solid #e5e7eb',
            borderRadius: '10px',
            fontSize: '13px',
            lineHeight: '1.7',
            marginBottom: '16px',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            color: '#374151'
          }}>
            {citation}
          </div>

          {/* Action buttons */}
          <button
            onClick={handleCopyToClipboard}
            style={{
              width: '100%',
              padding: '12px',
              backgroundColor: copied ? '#059669' : '#2563eb',
              color: 'white',
              border: 'none',
              borderRadius: '10px',
              cursor: 'pointer',
              fontSize: '14px',
              fontWeight: '600',
              marginBottom: '10px',
              transition: 'all 0.2s ease'
            }}
            onMouseEnter={(e) => {
              if (!copied) e.currentTarget.style.backgroundColor = '#1d4ed8';
            }}
            onMouseLeave={(e) => {
              if (!copied) e.currentTarget.style.backgroundColor = '#2563eb';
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
                padding: '12px',
                backgroundColor: 'white',
                color: '#4b5563',
                border: '1px solid #e5e7eb',
                borderRadius: '10px',
                cursor: 'pointer',
                fontSize: '14px',
                fontWeight: '600',
                transition: 'all 0.2s ease'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = '#f9fafb';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'white';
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
