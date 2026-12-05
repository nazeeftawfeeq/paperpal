import { describe, expect, it } from "vitest";

import { fallbackTextToMarkdown, formatAllArticleCitations } from "./articleCitations";

describe("formatAllArticleCitations", () => {
  it("formats academic articles with DOI, journal, volume, issue, and pages across all 6 styles", () => {
    const out = formatAllArticleCitations({
      url: "https://www.nature.com/articles/s41586-021-03819-2",
      title: "Highly accurate protein structure prediction with AlphaFold",
      author: "John Jumper, Richard Evans, Demis Hassabis",
      published_date: "2021-07-15",
      journal: "Nature",
      volume: "596",
      issue: "7873",
      pages: "583-589",
      doi: "https://doi.org/10.1038/s41586-021-03819-2",
      access_date: "2026-12-05",
    });

    expect(out.apa).toContain("Jumper, J., Evans, R., & Hassabis, D.");
    expect(out.apa).toContain("(2021).");
    expect(out.apa).toContain("Nature, 596(7873), 583-589.");
    expect(out.apa).toContain("https://doi.org/10.1038/s41586-021-03819-2");

    expect(out.mla).toContain("Jumper, John, et al.");
    expect(out.mla).toContain("vol. 596, no. 7873");

    expect(out.chicago).toContain("Jumper, John, Richard Evans, and Demis Hassabis.");
    expect(out.chicago).toContain("Nature 596, no. 7873 (2021): 583-589.");

    expect(out.ieee).toContain("J. Jumper, R. Evans, and D. Hassabis,");
    expect(out.ieee).toContain("doi: 10.1038/s41586-021-03819-2.");

    expect(out.harvard).toContain("Jumper, J. et al. (2021)");
    expect(out.harvard).toContain("doi:10.1038/s41586-021-03819-2.");

    expect(out.bibtex).toContain("@article{jumper2021,");
    expect(out.bibtex).toContain("journal = {Nature},");
    expect(out.bibtex).toContain("doi = {10.1038/s41586-021-03819-2},");
  });

  it("formats web articles without DOI or author gracefully using site_name and access_date", () => {
    const out = formatAllArticleCitations({
      url: "https://www.distill.pub/2020/circuits/zoom-in/",
      title: "Zoom In: An Introduction to Circuits",
      site_name: "Distill",
      published_date: "",
      access_date: "2026-12-05",
    });

    expect(out.apa).toBe("(n.d.). Zoom In: An Introduction to Circuits. Distill. https://www.distill.pub/2020/circuits/zoom-in/");
    expect(out.ieee).toContain("(accessed: 2026-12-05).");
    expect(out.harvard).toContain("Available at: https://www.distill.pub/2020/circuits/zoom-in/ (Accessed: 2026-12-05).");
    expect(out.bibtex).toContain("@online{");
    expect(out.bibtex).toContain("organization = {Distill},");
    expect(out.bibtex).toContain("urldate = {2026-12-05}");
  });
});

describe("fallbackTextToMarkdown", () => {
  it("normalizes CRLF and collapses excess whitespace into clean Markdown paragraphs", () => {
    expect(fallbackTextToMarkdown("First   paragraph.\r\n\r\n\r\nSecond\t\tparagraph.")).toBe(
      "First paragraph.\n\nSecond paragraph.",
    );
    expect(fallbackTextToMarkdown("Line one\nLine two\nLine three")).toBe("Line one\n\nLine two\n\nLine three");
    expect(fallbackTextToMarkdown("   ")).toBe("");
  });
});
