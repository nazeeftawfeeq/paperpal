import { describe, expect, it } from 'vitest';
import { buildBibtexFilename, formatAllCitations, formatCitation } from './citations';

describe('client-side instant citations', () => {
  it('formats all 6 styles accurately for a multi-author academic paper', () => {
    const all = formatAllCitations({
      url: 'https://www.nature.com/articles/s41586-021-03819-2',
      title: 'Highly accurate protein structure prediction with AlphaFold',
      authors: ['Jumper, John', 'Evans, Richard', 'Pritzel, Alexander'],
      publishedDate: '2021-07-15',
      accessDate: '2026-12-05',
      journal: 'Nature',
      volume: '596',
      issue: '7873',
      pages: '583-589',
      doi: 'https://doi.org/10.1038/s41586-021-03819-2',
    });

    expect(all.apa).toBe(
      'Jumper, J., Evans, R., & Pritzel, A. (2021). Highly accurate protein structure prediction with AlphaFold. Nature, 596(7873), 583-589. https://doi.org/10.1038/s41586-021-03819-2'
    );
    expect(all.mla).toContain('Jumper, John, et al.');
    expect(all.mla).toContain('Nature, vol. 596, no. 7873, 2021-07-15, pp. 583-589');
    expect(all.chicago).toContain('Jumper, John, Richard Evans, and Alexander Pritzel.');
    expect(all.chicago).toContain('Nature 596, no. 7873 (2021): 583-589.');
    expect(all.ieee).toContain('J. Jumper, R. Evans, and A. Pritzel,');
    expect(all.ieee).toContain('doi: 10.1038/s41586-021-03819-2.');
    expect(all.harvard).toContain('Jumper, J. et al. (2021)');
    expect(all.harvard).toContain('doi:10.1038/s41586-021-03819-2.');
    expect(all.bibtex).toContain('@article{jumper2021,');
    expect(all.bibtex).toContain('author = {John Jumper and Richard Evans and Alexander Pritzel}');
    expect(all.bibtex).toContain('journal = {Nature}');
    expect(all.bibtex).toContain('doi = {10.1038/s41586-021-03819-2}');
  });

  it('formats all 6 styles accurately for a blog post / web article', () => {
    const all = formatAllCitations({
      url: 'https://lilianweng.github.io/posts/2023-06-23-agent/',
      title: 'LLM Powered Autonomous Agents',
      author: 'Lilian Weng',
      siteName: "Lil'Log",
      publishedDate: '2023-06-23',
      accessDate: '2026-12-05',
    });

    expect(all.apa).toBe(
      "Weng, L. (2023). LLM Powered Autonomous Agents. Lil'Log. https://lilianweng.github.io/posts/2023-06-23-agent/"
    );
    expect(all.mla).toContain('Weng, Lilian.');
    expect(all.mla).toContain("Lil'Log, 2023-06-23,");
    expect(all.ieee).toContain('(accessed: 2026-12-05).');
    expect(all.harvard).toContain('(Accessed: 2026-12-05).');
    expect(all.bibtex).toContain('@online{weng2023,');
    expect(all.bibtex).toContain("organization = {Lil'Log}");
    expect(all.bibtex).toContain('urldate = {2026-12-05}');
  });

  it('handles missing author and date gracefully and builds safe .bib filenames', () => {
    const apa = formatCitation(
      {
        url: 'https://docs.example.org/spec',
        title: 'API Spec',
        accessDate: '2026-12-05',
      },
      'apa'
    );
    expect(apa).toBe('(n.d.). API Spec. docs.example.org. https://docs.example.org/spec');
    expect(buildBibtexFilename('Café & Résumé: Part 1!')).toBe('caferesumepart1.bib');
  });
});
