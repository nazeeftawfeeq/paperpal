import { describe, expect, it } from 'vitest';

import {
  findSemanticHighlightRanges,
  semanticHighlightTokens,
  semanticMatchTier,
} from './semanticDisplay';

describe('semanticMatchTier', () => {
  it('maps calibrated similarity scores to qualitative relevance tiers', () => {
    expect(semanticMatchTier(0.92)).toEqual({ tier: 'strong', label: 'Strong match' });
    expect(semanticMatchTier(0.8)).toEqual({ tier: 'strong', label: 'Strong match' });
    expect(semanticMatchTier(0.72)).toEqual({ tier: 'good', label: 'Good match' });
    expect(semanticMatchTier(0.62)).toEqual({ tier: 'good', label: 'Good match' });
    expect(semanticMatchTier(0.5)).toEqual({ tier: 'related', label: 'Related' });
  });
});

describe('semanticHighlightTokens & findSemanticHighlightRanges', () => {
  it('filters stopwords and highlights whole acronyms without false substring hits', () => {
    const tokens = semanticHighlightTokens('How does DMCA affect AI in Zendle?');
    expect(tokens).toEqual(['dmca', 'affect', 'ai', 'zendle']);

    const text = 'David Zendle studied AI-driven games against main brain DMCA rules.';
    const ranges = findSemanticHighlightRanges(text, tokens);
    expect(ranges.map(([s, e]) => text.slice(s, e))).toEqual(['Zendle', 'AI', 'DMCA']);
  });

  it('accent-folds names with accurate original offsets', () => {
    const text = 'Martin-Niedecken & Schättin (2020)';
    const ranges = findSemanticHighlightRanges(text, semanticHighlightTokens('schattin'));
    expect(ranges.map(([s, e]) => text.slice(s, e))).toEqual(['Schättin']);
  });
});
