import React, { useState } from 'react';
import { WEB_URL } from '../../shared/config';
import { MessageResponse } from '../../shared/types/messages';
import { Search, FileText, Globe, Loader2, AlertCircle, ArrowRight } from 'lucide-react';

// New backend response format interfaces
interface MatchingChunk {
  text: string;
}

interface DocumentResult {
  id: number;
  title: string;
  extracted_title?: string;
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
          title: doc.extracted_title || doc.title,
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
      chrome.tabs.create({ url: `${WEB_URL}/doc/${result.id}` });
    } else if (result.type === 'web_clip' && result.url) {
      chrome.tabs.create({ url: result.url });
    }
  };

  return (
    <div className="flex flex-col h-full bg-gray-50">
      {/* Search form */}
      <form onSubmit={handleSearch} className="search-header">
        <div className="search-input-wrapper">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your library..."
            disabled={loading}
            className="search-input"
            autoFocus
          />
          <button
            type="submit"
            disabled={loading || !query.trim()}
            className="search-btn"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
          </button>
        </div>
      </form>

      {/* Results area */}
      <div className="flex-1 overflow-y-auto" style={{ padding: '16px' }}>
        {error && (
          <div className="error-message">
            <AlertCircle size={16} />
            {error}
          </div>
        )}

        {!searched && !loading && (
          <div className="flex flex-col items-center justify-center text-center" style={{ padding: '32px 16px' }}>
            <div style={{
              width: '64px',
              height: '64px',
              backgroundColor: '#eff6ff',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#2563eb',
              marginBottom: '16px'
            }}>
              <Search size={32} />
            </div>
            <h3 style={{ fontSize: '18px', fontWeight: '700', color: '#111827', marginBottom: '8px' }}>
              Semantic Library Search
            </h3>
            <p style={{ fontSize: '14px', color: '#6b7280', maxWidth: '280px', marginBottom: '24px', lineHeight: '1.5' }}>
              Search across your entire library using AI-powered semantic search.
              Unlike keyword search, this understands meaning and context.
            </p>

            {!statsLoaded ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 16px', backgroundColor: 'white', border: '1px solid #e5e7eb', borderRadius: '999px', fontSize: '12px', color: '#6b7280', marginBottom: '24px' }}>
                <Loader2 size={12} className="animate-spin" color="#2563eb" />
                Loading library stats...
              </div>
            ) : (totalDocs > 0 || totalWebClips > 0) ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '8px 16px', backgroundColor: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '999px', fontSize: '12px', color: '#1d4ed8', marginBottom: '24px' }}>
                <span style={{ fontWeight: '600', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <FileText size={12} /> {totalDocs} PDF{totalDocs !== 1 ? 's' : ''}
                </span>
                <span style={{ color: '#93c5fd' }}>•</span>
                <span style={{ fontWeight: '600', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <Globe size={12} /> {totalWebClips} Web Clip{totalWebClips !== 1 ? 's' : ''}
                </span>
              </div>
            ) : null}

            <div className="card" style={{ width: '100%', padding: '16px', textAlign: 'left' }}>
              <div style={{ fontSize: '12px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '12px' }}>
                Example Searches
              </div>
              <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '14px', color: '#4b5563' }}>
                <li style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                  <span style={{ color: '#2563eb', marginTop: '2px' }}>•</span>
                  <span>"neural network training"</span>
                </li>
                <li style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                  <span style={{ color: '#2563eb', marginTop: '2px' }}>•</span>
                  <span>"climate change impact"</span>
                </li>
                <li style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                  <span style={{ color: '#2563eb', marginTop: '2px' }}>•</span>
                  <span>"quantum computing algorithms"</span>
                </li>
              </ul>
            </div>
          </div>
        )}

        {searched && !loading && results.length === 0 && !error && (
          <div className="flex flex-col items-center justify-center text-center" style={{ padding: '48px 16px', color: '#6b7280' }}>
            <div style={{ fontSize: '48px', marginBottom: '12px' }}>📭</div>
            <div style={{ fontSize: '14px' }}>No documents found matching "{query}"</div>
          </div>
        )}

        {results.length > 0 && (
          <>
            <div style={{ fontSize: '12px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '16px', paddingLeft: '4px' }}>
              {results.length} result{results.length !== 1 ? 's' : ''} found
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {results.map((result) => (
                <div
                  key={`${result.type}-${result.id}`}
                  onClick={() => handleResultClick(result)}
                  className="result-item"
                >
                  {/* Title with icon and badge */}
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', marginBottom: '8px' }}>
                    <div className={`result-icon ${result.type === 'document' ? 'doc' : 'web'}`}>
                      {result.type === 'document' ? <FileText size={18} /> : <Globe size={18} />}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '2px' }}>
                        <h4 style={{ margin: 0, fontSize: '14px', fontWeight: '600', color: '#111827', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {result.title}
                        </h4>
                        {result.type === 'web_clip' && (
                          <span style={{ padding: '2px 6px', backgroundColor: '#eff6ff', color: '#2563eb', borderRadius: '4px', fontSize: '10px', fontWeight: '700', textTransform: 'uppercase', flexShrink: 0 }}>
                            Web Clip
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '12px', color: '#6b7280', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {result.author && <span>{result.author}</span>}
                        {result.author && <span style={{ color: '#d1d5db' }}>•</span>}
                        <span>{new Date(result.created_at).toLocaleDateString()}</span>
                      </div>
                    </div>
                  </div>

                  {/* Match percentage */}
                  <div style={{ marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      fontSize: '11px',
                      fontWeight: '700',
                      backgroundColor: result.similarity_score > 0.8 ? '#ecfdf5' : '#fffbeb',
                      color: result.similarity_score > 0.8 ? '#059669' : '#b45309'
                    }}>
                      {Math.round(result.similarity_score * 100)}% Match
                    </span>
                    {result.type === 'document' && result.best_page && (
                      <span style={{ fontSize: '11px', color: '#9ca3af' }}>
                        Page {result.best_page}
                      </span>
                    )}
                  </div>

                  {/* Matching chunks */}
                  {result.matching_chunks && result.matching_chunks.length > 0 && (
                    <div style={{ fontSize: '12px', color: '#4b5563', lineHeight: '1.5', backgroundColor: '#f9fafb', padding: '10px', borderRadius: '8px', border: '1px solid #f3f4f6' }}>
                      "{result.matching_chunks[0].text.slice(0, 150)}
                      {result.matching_chunks[0].text.length > 150 && '...'}"
                    </div>
                  )}

                  {/* Open link */}
                  <div style={{ marginTop: '12px', display: 'flex', alignItems: 'center', fontSize: '12px', fontWeight: '500', color: '#2563eb' }}>
                    {result.type === 'web_clip' ? 'Open in New Tab' : 'Open in PaperPal'} <ArrowRight size={12} style={{ marginLeft: '4px' }} />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
