import { describe, expect, it } from "vitest";

import {
  buildDefineAction,
  buildExplainAction,
  buildSuggestedQuestions,
  buildSummarisePageAction,
  DEFAULT_SUGGESTED_QUESTIONS,
  matchTechnicalTerms,
} from "./actions";

describe("matchTechnicalTerms", () => {
  const terms = ["attention", "self-attention", "SLIDESPEECH", "WER", "BERT"];

  it("matches terms case-insensitively with longest match first and word boundaries", () => {
    expect(matchTechnicalTerms("We train self-attention on slidespeech.", terms)).toEqual([
      "self-attention",
      "SLIDESPEECH",
      "attention",
    ]);
    // "WER" should not match inside "answer".
    expect(matchTechnicalTerms("The answer is clear.", terms)).toEqual([]);
  });

  it("deduplicates repeated terms", () => {
    expect(matchTechnicalTerms("BERT and bert", ["BERT", "bert"])).toEqual(["BERT"]);
  });
});

describe("selection AI action builders", () => {
  it("builds Explain with the quoted passage", () => {
    expect(buildExplainAction("  A key finding.  ")).toEqual({
      query: "Explain this passage.",
      quote: "A key finding.",
    });
  });

  it("builds Define using matched technical terms when present", () => {
    const single = buildDefineAction("We evaluate on slidespeech benchmark.", ["SLIDESPEECH", "WER"]);
    expect(single.matchedTerms).toEqual(["SLIDESPEECH"]);
    expect(single.query).toBe("Define “SLIDESPEECH” as used in this paper.");

    const multi = buildDefineAction("SLIDESPEECH lowers WER with BERT.", ["SLIDESPEECH", "WER", "BERT", "ASR"]);
    expect(multi.matchedTerms).toEqual(["SLIDESPEECH", "BERT", "WER"]);
    expect(multi.query).toBe("Define “SLIDESPEECH”, “BERT”, “WER” as used in this paper.");
  });

  it("builds Define gracefully for short phrases and long passages without matched terms", () => {
    const short = buildDefineAction("cosine similarity", []);
    expect(short.query).toBe("Define “cosine similarity” as used in this paper.");

    const long = buildDefineAction(
      "This long sentence describes a multi-stage experimental procedure across several distinct datasets without naming a cached term.",
      ["SLIDESPEECH"],
    );
    expect(long.query).toBe("Define the key technical terms in this passage as used in this paper.");
  });

  it("builds Summarise this page with page number and optional selection quote", () => {
    expect(buildSummarisePageAction(4)).toEqual({
      query: "Summarise page 4.",
      pageNumber: 4,
    });
    expect(buildSummarisePageAction(4, "  selected line  ")).toEqual({
      query: "Summarise page 4.",
      quote: "selected line",
      pageNumber: 4,
    });
  });
});

describe("buildSuggestedQuestions", () => {
  it("falls back to universal research questions when none are generated", () => {
    expect(buildSuggestedQuestions(undefined)).toEqual([...DEFAULT_SUGGESTED_QUESTIONS]);
    expect(buildSuggestedQuestions([])).toEqual([...DEFAULT_SUGGESTED_QUESTIONS]);
    expect(buildSuggestedQuestions(["   ", ""])).toEqual([...DEFAULT_SUGGESTED_QUESTIONS]);
  });

  it("normalises, deduplicates, and caps paper-specific questions at 4", () => {
    expect(
      buildSuggestedQuestions([
        "  How does Evoformer   work? ",
        "how does evoformer work?",
        "How accurate was AlphaFold on CASP14?",
        "What role do MSAs play?",
        "What are the main limitations?",
        "Fifth extra question?",
      ]),
    ).toEqual([
      "How does Evoformer work?",
      "How accurate was AlphaFold on CASP14?",
      "What role do MSAs play?",
      "What are the main limitations?",
    ]);
  });
});
