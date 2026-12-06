import { describe, expect, it } from 'vitest';
import {
  answerAsMarkdown,
  citationNumbers,
  citesSources,
  splitCitations,
} from './citations';

describe('extension inline citations helpers', () => {
  it('parses single, comma-separated, and range citation numbers', () => {
    expect(citationNumbers('1')).toEqual([1]);
    expect(citationNumbers('2, 4, 2')).toEqual([2, 4]);
    expect(citationNumbers('1-3')).toEqual([1, 2, 3]);
    expect(citationNumbers('2–4')).toEqual([2, 3, 4]);
  });

  it('splits valid citations and drops out-of-range marks cleanly', () => {
    const parts = splitCitations('Alpha [1] and beta [2, 9] and gamma [8].', (n) => n >= 1 && n <= 3);
    expect(parts).toEqual([
      'Alpha',
      { cite: [1] },
      ' and beta',
      { cite: [2] },
      ' and gamma.',
    ]);
  });

  it('detects citations outside code blocks and spans', () => {
    expect(citesSources('Supported by evidence [1].', 2)).toBe(true);
    expect(citesSources('Indexed as `arr[1]` only.', 2)).toBe(false);
    expect(citesSources('```\narr[1]\n```', 2)).toBe(false);
  });

  it('formats answerAsMarkdown with cited PDF pages and article excerpts', () => {
    const md = answerAsMarkdown('Claim one [1] and claim two [2].', [
      { index: 1, page: 4, text: 'Neural game engine runs at 20 FPS.' },
      { index: 2, page: null, text: 'Long-form article passage.' },
      { index: 3, page: 9, text: 'Uncited source.' },
    ]);
    expect(md).toContain('[1] p. 4: “Neural game engine runs at 20 FPS.”');
    expect(md).toContain('[2]: “Long-form article passage.”');
    expect(md).not.toContain('[3]');
  });
});
