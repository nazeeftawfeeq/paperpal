import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { answerAsMarkdown, citationNumbers, citesSources, passageEnd, passageQueries, safeUrl, splitCitations } from "./citations";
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

  it("adds nothing when nothing is cited", () => {
    expect(answerAsMarkdown("No citations.", sources)).toBe("No citations.");
  });
});

describe("passage search words", () => {
  const excerpt = "5. gradient baseline corpus zebrafish retrieval attention transformer embedding gradient baseline 6. corpus token retrieval attention transformer embedding gradient baseline corpus token";

  it("starts after the first word, then tries further in", () => {
    const queries = passageQueries(excerpt);
    expect(queries[0]).toBe("gradient baseline corpus zebrafish retrieval attention");
    expect(queries.length).toBeGreaterThan(1);
    expect(new Set(queries).size).toBe(queries.length);
  });

  it("uses a short excerpt whole, and nothing for a single word", () => {
    expect(passageQueries("two words")).toEqual(["two words"]);
    expect(passageQueries("one")).toEqual([]);
  });

  it("gives the end of a long excerpt without its last word", () => {
    expect(passageEnd(`${excerpt} cut…`)).toBe("transformer embedding gradient baseline corpus token");
    expect(passageEnd("too short to have an end")).toBeNull();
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
