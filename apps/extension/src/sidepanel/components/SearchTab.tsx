import React, { useState } from 'react';
import { MessageResponse } from '../../shared/types/messages';

// New backend response format interfaces
interface MatchingChunk {
  text: string;
}

interface DocumentResult {
  id: number;
  title: string;
  author?: string;
  created_at: string;
  similarity_score: number;
  matching_chunks?: MatchingChunk[];
  best_page?: number;
}

interface WebClipResult {
  web_clip: {
    id: number;
    title: string;
    url: string;
    created_at: string;
  };
  similarity_score: number;
  matching_chunks?: MatchingChunk[];
}

interface SearchResponse {
  count: number;
  documents: DocumentResult[];
  web_clips: WebClipResult[];
}

// Combined result type for display
interface CombinedSearchResult {
  type: 'document' | 'web_clip';
  id: number;
  title: string;
  url?: string;
  author?: string;
  created_at: string;
  similarity_score: number;
  matching_chunks?: MatchingChunk[];
  best_page?: number;
}

interface SearchTabProps {
  totalDocs: number;
  totalWebClips: number;
  statsLoaded: boolean;
}

export default function SearchTab({ totalDocs, totalWebClips, statsLoaded }: SearchTabProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CombinedSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || loading) return;

    setLoading(true);
    setError('');
    setSearched(true);

    try {
      const response = await chrome.runtime.sendMessage({
        action: 'searchLibrary',
        query: query.trim()
      }) as MessageResponse<SearchResponse>;

      console.log('Search response:', response);

      if (response.success && response.data) {
        const searchData = response.data;

        // Transform documents
        const documentResults: CombinedSearchResult[] = searchData.documents.map(doc => ({
          type: 'document',
          id: doc.id,
          title: doc.title,
          author: doc.author,
          created_at: doc.created_at,
          similarity_score: doc.similarity_score,
          matching_chunks: doc.matching_chunks,
          best_page: doc.best_page
        }));

        // Transform web clips
        const webClipResults: CombinedSearchResult[] = searchData.web_clips.map(clip => ({
          type: 'web_clip',
          id: clip.web_clip.id,
          title: clip.web_clip.title,
          url: clip.web_clip.url,
          created_at: clip.web_clip.created_at,
          similarity_score: clip.similarity_score,
          matching_chunks: clip.matching_chunks
        }));

        // Combine and sort by similarity score
        const combinedResults = [...documentResults, ...webClipResults]
          .sort((a, b) => b.similarity_score - a.similarity_score);

        setResults(combinedResults);
      } else {
        setError('error' in response ? response.error : 'Search failed');
      }
    } catch (err: any) {
      setError(err.message || 'An error occurred');
    } finally {
      setLoading(false);
    }
  };

  const handleResultClick = (result: CombinedSearchResult) => {
    if (result.type === 'document') {
      chrome.tabs.create({ url: `http://localhost:5173/doc/${result.id}` });
    } else if (result.type === 'web_clip' && result.url) {
      chrome.tabs.create({ url: result.url });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: 'white' }}>
      {/* Search form */}
      <form onSubmit={handleSearch} style={{ padding: '16px', borderBottom: '1px solid #f3f4f6' }}>
        <div style={{ display: 'flex', gap: '8px' }}>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your library..."
            disabled={loading}
            style={{
              flex: 1,
              padding: '12px 16px',
              border: '1px solid #e5e7eb',
              borderRadius: '10px',
              fontSize: '14px',
              backgroundColor: 'white',
              color: '#1f2937',
              outline: 'none',
              transition: 'border-color 0.2s ease'
            }}
            onFocus={(e) => e.currentTarget.style.borderColor = '#2563eb'}
            onBlur={(e) => e.currentTarget.style.borderColor = '#e5e7eb'}
            autoFocus
          />
          <button
            type="submit"
            disabled={loading || !query.trim()}
            style={{
              padding: '12px 20px',
              backgroundColor: loading || !query.trim() ? '#e5e7eb' : '#2563eb',
              color: loading || !query.trim() ? '#9ca3af' : 'white',
              border: 'none',
              borderRadius: '10px',
              cursor: loading || !query.trim() ? 'not-allowed' : 'pointer',
              fontSize: '14px',
              fontWeight: '600',
              transition: 'all 0.2s ease'
            }}
            onMouseEnter={(e) => {
              if (!loading && query.trim()) e.currentTarget.style.backgroundColor = '#1d4ed8';
            }}
            onMouseLeave={(e) => {
              if (!loading && query.trim()) e.currentTarget.style.backgroundColor = '#2563eb';
            }}
          >
            {loading ? 'Searching...' : 'Search'}
          </button>
        </div>
      </form>

      {/* Results area */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '16px' }}>
        {error && (
          <div style={{ padding: '14px', backgroundColor: '#fef2f2', color: '#991b1b', border: '1px solid #fecaca', borderRadius: '10px', fontSize: '13px', marginBottom: '16px' }}>
            {error}
          </div>
        )}

        {!searched && !loading && (
          <div style={{ padding: '32px 20px', textAlign: 'center' }}>
            <div style={{ fontSize: '48px', marginBottom: '16px' }}>🔍</div>
            <h3 style={{ margin: '0 0 12px 0', fontSize: '18px', fontWeight: '600', color: '#1f2937' }}>
              Semantic Library Search
            </h3>
            <p style={{ margin: '0 0 20px 0', fontSize: '14px', color: '#6b7280', lineHeight: '1.6' }}>
              Search across your entire library using AI-powered semantic search.<br />
              Unlike keyword search, this understands meaning and context.
            </p>

            {!statsLoaded ? (
              <div style={{
                display: 'inline-flex',
                gap: '8px',
                padding: '8px 16px',
                backgroundColor: '#f9fafb',
                border: '1px solid #e5e7eb',
                borderRadius: '8px',
                fontSize: '12px',
                color: '#6b7280',
                marginBottom: '20px',
                alignItems: 'center'
              }}>
                <div style={{
                  width: '14px',
                  height: '14px',
                  border: '2px solid #e5e7eb',
                  borderTop: '2px solid #2563eb',
                  borderRadius: '50%',
                  animation: 'spin 0.8s linear infinite'
                }} />
                <style>{`
                  @keyframes spin {
                    0% { transform: rotate(0deg); }
                    100% { transform: rotate(360deg); }
                  }
                `}</style>
                Loading library stats...
              </div>
            ) : (totalDocs > 0 || totalWebClips > 0) ? (
              <div style={{
                display: 'inline-flex',
                gap: '12px',
                padding: '8px 16px',
                backgroundColor: '#f0f9ff',
                border: '1px solid #bae6fd',
                borderRadius: '8px',
                fontSize: '12px',
                color: '#0369a1',
                marginBottom: '20px'
              }}>
                <span style={{ fontWeight: '600' }}>
                  📄 {totalDocs} PDF{totalDocs !== 1 ? 's' : ''}
                </span>
                <span style={{ color: '#bae6fd' }}>•</span>
                <span style={{ fontWeight: '600' }}>
                  🌐 {totalWebClips} Web Clip{totalWebClips !== 1 ? 's' : ''}
                </span>
              </div>
            ) : null}

            <div style={{
              backgroundColor: '#f9fafb',
              border: '1px solid #e5e7eb',
              borderRadius: '10px',
              padding: '16px',
              textAlign: 'left',
              marginTop: '24px'
            }}>
              <div style={{ fontSize: '12px', fontWeight: '600', color: '#4b5563', marginBottom: '12px' }}>
                💡 EXAMPLE SEARCHES
              </div>
              <div style={{ fontSize: '13px', color: '#6b7280', lineHeight: '1.8' }}>
                • "neural network training" → finds papers about backpropagation, SGD<br />
                • "climate change impact" → finds studies about global warming effects<br />
                • "quantum computing algorithms" → finds papers on Shor's, Grover's algorithms
              </div>
            </div>
          </div>
        )}

        {searched && !loading && results.length === 0 && !error && (
          <div style={{ textAlign: 'center', color: '#666', padding: '40px 20px' }}>
            <div style={{ fontSize: '48px', marginBottom: '10px' }}>📭</div>
            <div style={{ fontSize: '14px' }}>No documents found matching "{query}"</div>
          </div>
        )}

        {results.length > 0 && (
          <>
            <div style={{ fontSize: '13px', color: '#666', marginBottom: '15px', fontWeight: 'bold' }}>
              {results.length} result{results.length !== 1 ? 's' : ''} for "{query}"
            </div>

            {results.map((result) => (
              <div
                key={`${result.type}-${result.id}`}
                style={{
                  padding: '15px',
                  backgroundColor: 'white',
                  border: '1px solid #ddd',
                  borderRadius: '8px',
                  marginBottom: '12px',
                  cursor: 'pointer',
                  transition: 'box-shadow 0.2s'
                }}
                onClick={() => handleResultClick(result)}
                onMouseEnter={(e) => {
                  e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.1)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.boxShadow = 'none';
                }}
              >
                {/* Title with icon and badge */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                  <div style={{ fontSize: '16px' }}>
                    {result.type === 'document' ? '📄' : '🌐'}
                  </div>
                  <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#333', flex: 1 }}>
                    {result.title}
                  </div>
                  {result.type === 'web_clip' && (
                    <span style={{
                      display: 'inline-block',
                      padding: '2px 8px',
                      backgroundColor: '#e7f3ff',
                      color: '#0d6efd',
                      borderRadius: '4px',
                      fontSize: '10px',
                      fontWeight: 'bold',
                      whiteSpace: 'nowrap'
                    }}>
                      Web Clip
                    </span>
                  )}
                </div>

                {/* Author and date */}
                <div style={{ fontSize: '12px', color: '#666', marginBottom: '8px' }}>
                  {result.author && <span>{result.author} • </span>}
                  {new Date(result.created_at).toLocaleDateString()}
                </div>

                {/* Match percentage */}
                <div style={{ marginBottom: '8px' }}>
                  <span style={{
                    display: 'inline-block',
                    padding: '2px 8px',
                    backgroundColor: result.similarity_score > 0.8 ? '#d4edda' : '#fff3cd',
                    color: result.similarity_score > 0.8 ? '#155724' : '#856404',
                    borderRadius: '12px',
                    fontSize: '11px',
                    fontWeight: 'bold'
                  }}>
                    {Math.round(result.similarity_score * 100)}% match
                  </span>
                </div>

                {/* Matching chunks */}
                {result.matching_chunks && result.matching_chunks.length > 0 && (
                  <div style={{ fontSize: '13px', color: '#666', lineHeight: '1.5', marginBottom: '8px' }}>
                    {result.matching_chunks[0].text.slice(0, 200)}
                    {result.matching_chunks[0].text.length > 200 && '...'}
                  </div>
                )}

                {/* Best page reference (only for documents) */}
                {result.type === 'document' && result.best_page && (
                  <div style={{ fontSize: '11px', color: '#0d6efd', marginTop: '6px' }}>
                    Page {result.best_page}
                  </div>
                )}

                {/* Open link */}
                <div style={{ fontSize: '12px', color: '#0d6efd', marginTop: '10px', fontWeight: 'bold' }}>
                  Click to open in PaperPal →
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
