import { describe, expect, it } from "vitest";

import {
  findSemanticHighlightRanges,
  semanticHighlightTokens,
  semanticMatchTier,
} from "./semanticDisplay";

describe("semanticMatchTier", () => {
  it("maps calibrated similarity scores to qualitative editorial tiers", () => {
    expect(semanticMatchTier(0.95)).toEqual({ tier: "strong", label: "Strong match" });
    expect(semanticMatchTier(0.8)).toEqual({ tier: "strong", label: "Strong match" });
    expect(semanticMatchTier(0.79)).toEqual({ tier: "good", label: "Good match" });
    expect(semanticMatchTier(0.62)).toEqual({ tier: "good", label: "Good match" });
    expect(semanticMatchTier(0.61)).toEqual({ tier: "related", label: "Related" });
    expect(semanticMatchTier(0.35)).toEqual({ tier: "related", label: "Related" });
  });
});

describe("semanticHighlightTokens", () => {
  it("filters stopwords and punctuation while preserving acronyms and names", () => {
    expect(semanticHighlightTokens("How does DMCA affect GameNGen & Zendle?")).toEqual([
      "dmca",
      "affect",
      "gamengen",
      "zendle",
    ]);
    expect(semanticHighlightTokens("can AI beat humans in VR?")).toEqual([
      "ai",
      "beat",
      "humans",
      "vr",
    ]);
  });

  it("accent-folds author names and deduplicates tokens", () => {
    expect(semanticHighlightTokens("Schättin schattin")).toEqual(["schattin"]);
  });
});

describe("findSemanticHighlightRanges", () => {
  it("highlights whole acronyms and author names without false substring hits", () => {
    const text = "David Zendle studied AI-driven games against main brain patterns.";
    const ranges = findSemanticHighlightRanges(text, ["zendle", "ai"]);
    const slices = ranges.map(([s, e]) => text.slice(s, e));
    // "AI" matches "AI-driven" but NOT "against", "main", or "brain"
    expect(slices).toEqual(["Zendle", "AI"]);
  });

  it("supports accent-folded matching with exact original offsets", () => {
    const text = "Martin-Niedecken & Schättin (2020) studied esports.";
    const ranges = findSemanticHighlightRanges(text, ["schattin"]);
    expect(ranges.map(([s, e]) => text.slice(s, e))).toEqual(["Schättin"]);
  });

  it("highlights word-prefix matches for longer tokens while respecting word starts", () => {
    const text = "Reissue markets and reissues of classic games (not tissue).";
    const ranges = findSemanticHighlightRanges(text, ["reissue"]);
    expect(ranges.map(([s, e]) => text.slice(s, e))).toEqual(["Reissue", "reissue"]);
  });
});
