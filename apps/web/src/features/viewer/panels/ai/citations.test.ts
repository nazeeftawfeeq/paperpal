import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  answerAsMarkdown,
  boundsOfRects,
  citationNumbers,
  citesSources,
  cleanExcerptForSearch,
  isSamePassageColumn,
  mergeLineRects,
  passageBridgePatterns,
  passageEnd,
  passageQueries,
  passageSentences,
  safeUrl,
  splitCitations,
} from "./citations";
import { MarkdownView } from "./Markdown";

const upTo = (n: number) => (k: number) => k <= n;

describe("citationNumbers", () => {
  it("reads lists and short ranges, without repeats", () => {
    expect(citationNumbers("2")).toEqual([2]);
    expect(citationNumbers("2, 4")).toEqual([2, 4]);
    expect(citationNumbers("1-3")).toEqual([1, 2, 3]);
    expect(citationNumbers("1–3, 3")).toEqual([1, 2, 3]);
  });

  it("reads a very long range as its two ends", () => {
    expect(citationNumbers("1-40")).toEqual([1, 40]);
  });
});

describe("splitCitations", () => {
  it("splits marks out of the text, dropping the space before them", () => {
    expect(splitCitations("Uses dropout [2]. And SGD [1][3].", upTo(3))).toEqual([
      "Uses dropout",
      { cite: [2] },
      ". And SGD",
      { cite: [1] },
      { cite: [3] },
      ".",
    ]);
  });

  it("drops numbers with no source, and a mark left empty with its space", () => {
    expect(splitCitations("Claim [9]. Other [2, 9].", upTo(3))).toEqual(["Claim. Other", { cite: [2] }, "."]);
  });

  it("leaves text with no marks alone", () => {
    expect(splitCitations("No marks [here].", upTo(3))).toEqual(["No marks [here]."]);
  });
});

describe("citesSources", () => {
  it("is true only for a mark naming a real source outside code", () => {
    expect(citesSources("A [1].", 2)).toBe(true);
    expect(citesSources("A [5].", 2)).toBe(false);
    expect(citesSources("Use `x[1]`.", 2)).toBe(false);
    expect(citesSources("A [1].", 0)).toBe(false);
  });
});

describe("answerAsMarkdown", () => {
  const sources = [
    { index: 1, page: 3, text: "first excerpt" },
    { index: 2, page: 5, text: "second excerpt" },
  ];

  it("lists the cited sources under the answer", () => {
    expect(answerAsMarkdown("It works [2].", sources)).toBe("It works [2].\n\nSources:\n[2] p. 5: “second excerpt”");
  });

  it("omits page number for saved-article sources (page: null)", () => {
    const articleSources = [{ index: 1, page: null, text: "article passage" }];
    expect(answerAsMarkdown("Grounded claim [1].", articleSources)).toBe(
      "Grounded claim [1].\n\nSources:\n[1]: “article passage”",
    );
  });

  it("adds nothing when nothing is cited", () => {
    expect(answerAsMarkdown("No citations.", sources)).toBe("No citations.");
  });
});

describe("passage search words", () => {
  const excerpt = "5. gradient baseline corpus zebrafish retrieval attention transformer embedding gradient baseline 6. corpus token retrieval attention transformer embedding gradient baseline corpus token";

  it("starts at index 0, then falls back to index 1 and further in", () => {
    const queries = passageQueries(excerpt);
    expect(queries[0]).toBe("5. gradient baseline corpus zebrafish retrieval");
    expect(queries[1]).toBe("gradient baseline corpus zebrafish retrieval attention");
    expect(queries.length).toBeGreaterThan(2);
    expect(new Set(queries).size).toBe(queries.length);
  });

  it("strips leading/trailing ellipses, ligatures, and soft hyphens", () => {
    const queries = passageQueries("… The ﬁrst ﬁndings in auto\u00adregressive models show gains on benchmarks…");
    expect(queries[0]).toBe("The first findings in autoregressive models");
  });

  it("uses a short excerpt whole, and nothing for a single word", () => {
    expect(passageQueries("two words")).toEqual(["two words"]);
    expect(passageQueries("one")).toEqual([]);
  });

  it("drops the last word for truncated excerpts and keeps closing words for complete sentences", () => {
    expect(passageEnd(`${excerpt} cut…`)).toBe("transformer embedding gradient baseline corpus token");
    expect(passageEnd(excerpt)).toBe("transformer embedding gradient baseline corpus token");
    expect(passageEnd("too short to have an end")).toBeNull();
  });

  it("guards passage union bounds to the same column and a reasonable vertical span", () => {
    const start = { x: 72, y: 120, width: 220, height: 12 };
    // Same column, 60pt below
    expect(isSamePassageColumn(start, { x: 74, y: 180, width: 210, height: 12 })).toBe(true);
    // Above start -> rejected
    expect(isSamePassageColumn(start, { x: 72, y: 100, width: 220, height: 12 })).toBe(false);
    // Different column (second column of a 2-column paper) -> rejected
    expect(isSamePassageColumn(start, { x: 320, y: 180, width: 220, height: 12 })).toBe(false);
    // Barely touching horizontal edge (< 30% overlap) -> rejected
    expect(isSamePassageColumn(start, { x: 280, y: 180, width: 200, height: 12 })).toBe(false);
    // Oversized vertical span (> 360pt) -> rejected
    expect(isSamePassageColumn(start, { x: 72, y: 520, width: 220, height: 12 })).toBe(false);
  });

  it("builds valid u-mode EmbedPDF bridge regexes under 512 chars that span hyphenated wraps", () => {
    const longExcerpt =
      "… In our experiments, diffusion models generate real-time frames at 20 fps. " +
      "Noise augmentation stabilizes autoregressive rollouts over long horizons across complex environments…";
    const patterns = passageBridgePatterns(longExcerpt);
    expect(patterns.length).toBeGreaterThanOrEqual(2);
    for (const pat of patterns) {
      expect(pat.length).toBeLessThanOrEqual(512);
      expect(() => new RegExp(pat, "gimu")).not.toThrow();
    }
    // Simulate PDFium raw page text with line breaks and a split hyphenated word in the middle
    const rawPdfPage =
      "Header text. In our experiments, dif-\nfusion models generate real-time frames at 20 fps.\n" +
      "Noise aug-\nmentation stabilizes auto-\nregressive rollouts over long horizons across complex environments. Trailing.";
    const re = new RegExp(patterns[0], "gimu");
    const match = re.exec(rawPdfPage);
    expect(match).not.toBeNull();
    expect(match?.[0]).toContain("In our experiments");
    expect(match?.[0]).toContain("across complex");
  });

  it("splits excerpts into sentences without breaking academic abbreviations", () => {
    const text =
      "As shown by Smith et al. (2020), e.g. in Fig. 2, diffusion models work well. " +
      "Furthermore, Eq. 3 bounds the variance cleanly! Does this generalize to 3D worlds?";
    expect(passageSentences(text)).toEqual([
      "As shown by Smith et al. (2020), e.g. in Fig. 2, diffusion models work well.",
      "Furthermore, Eq. 3 bounds the variance cleanly!",
      "Does this generalize to 3D worlds?",
    ]);
  });

  it("merges adjacent segments on the same visual line while keeping columns separate", () => {
    const raw = [
      // Line 1 left column split across regular + italic font runs
      { x: 72, y: 100, width: 90, height: 11 },
      { x: 165, y: 100.5, width: 85, height: 11 },
      // Line 2 left column
      { x: 72, y: 116, width: 178, height: 11 },
      // Line 1 right column (big horizontal gap -> must NOT merge with left column)
      { x: 320, y: 100, width: 180, height: 11 },
    ];
    const merged = mergeLineRects(raw);
    expect(merged).toHaveLength(3);
    expect(merged[0]).toEqual({ x: 72, y: 100, width: 178, height: 11.5 });
    expect(merged[1]).toEqual({ x: 320, y: 100, width: 180, height: 11 });
    expect(merged[2]).toEqual({ x: 72, y: 116, width: 178, height: 11 });
    expect(boundsOfRects(merged)).toEqual({ x: 72, y: 100, width: 428, height: 27 });
    expect(cleanExcerptForSearch("… ﬁrst\u00adtest …")).toBe("firsttest");
  });
});

describe("safeUrl", () => {
  it("keeps http(s) and mailto only", () => {
    expect(safeUrl("https://example.com")).toBe("https://example.com");
    expect(safeUrl("mailto:a@b.c")).toBe("mailto:a@b.c");
    expect(safeUrl("javascript:alert(1)")).toBe("");
    expect(safeUrl("/library")).toBe("");
    expect(safeUrl("data:text/html,x")).toBe("");
  });
});

describe("MarkdownView", () => {
  const render = (text: string, sourceCount = 0) =>
    renderToStaticMarkup(
      createElement(MarkdownView, {
        text,
        sourceCount,
        renderCitation: (n: number[]) => createElement("sup", null, n.join("+")),
      }),
    );

  it("renders citations as chips and drops ones with no source", () => {
    const html = render("Uses **dropout** [2]. See [9].", 3);
    expect(html).toContain("<strong>dropout</strong><sup>2</sup>.");
    expect(html).toContain("See.");
    expect(html).not.toContain("9");
  });

  it("leaves marks in code and old answers (no sources) as text", () => {
    expect(render("Index `a[1]`.", 3)).toContain("<code>a[1]</code>");
    expect(render("See [1].")).toContain("See [1].");
  });

  it("renders GFM tables and lists", () => {
    const html = render("- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(html).toContain("<li>one</li>");
    expect(html).toContain("<table>");
  });

  it("opens safe links in a new tab and turns unsafe ones into text", () => {
    const html = render("[site](https://example.com) and [bad](javascript:alert(1))");
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">site</a>');
    expect(html).toContain("<span>bad</span>");
    expect(html).not.toContain("javascript:");
  });

  it("renders no raw HTML and no images", () => {
    const html = render('<script>alert(1)</script>\n\nText <b>x</b> ![a tracker](https://evil.example/p.png)');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("<img");
    expect(html).toContain("a tracker");
  });
});
