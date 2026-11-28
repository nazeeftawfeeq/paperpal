/**
 * Selection-driven AI actions (specs/viewer.md Phase 6): Ask, Explain, Define (using the
 * document's `technical_terms` / `key_terms`), and Summarise this page. Each builds a normal
 * `ask_ai` request with the selection quoted so quotas and RAG citations apply unchanged.
 */
import { MAX_QUOTE_CHARS } from "./citations";

export interface AIActionPayload {
  query: string;
  quote?: string;
  pageNumber?: number;
}

const MAX_SHORT_TERM_WORDS = 6;
const MAX_SHORT_TERM_CHARS = 60;
const MAX_SUGGESTED_QUESTIONS = 4;

/** Universal fallback starter questions when a paper has no AI-generated ones yet. */
export const DEFAULT_SUGGESTED_QUESTIONS: readonly string[] = [
  "Summarise this paper",
  "What method does it use?",
  "What are the key findings?",
  "What are the main limitations?",
];

/**
 * Starter questions shown in an empty AI conversation: uses the paper's generated
 * `suggested_questions` when available (deduped, non-empty, up to 4), falling back
 * to universal research prompts rather than guessing from raw ASR terms.
 */
export function buildSuggestedQuestions(suggested: readonly string[] | null | undefined): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of suggested ?? []) {
    if (typeof raw !== "string") continue;
    const q = raw.replace(/\s+/g, " ").trim();
    if (!q) continue;
    const key = q.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(q);
    if (cleaned.length >= MAX_SUGGESTED_QUESTIONS) break;
  }
  return cleaned.length > 0 ? cleaned : [...DEFAULT_SUGGESTED_QUESTIONS];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Find document technical terms that appear inside `selection` (case-insensitive, word-aware
 * for plain alphanumeric terms, longest matches first, deduplicated).
 */
export function matchTechnicalTerms(selection: string, terms: readonly string[] | undefined): string[] {
  const clean = selection.trim();
  if (!clean || !terms?.length) return [];
  const lower = clean.toLowerCase();

  // Check longer terms first so "self-attention" matches before "attention".
  const ordered = [...terms]
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .sort((a, b) => b.length - a.length);

  const matched: string[] = [];
  const seen = new Set<string>();
  for (const term of ordered) {
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    // Exact match or word-boundary match when the term starts/ends with word characters.
    const startWord = /^\w/.test(term);
    const endWord = /\w$/.test(term);
    const pattern = new RegExp(`${startWord ? "\\b" : ""}${escapeRegExp(term)}${endWord ? "\\b" : ""}`, "i");
    if (lower === key || pattern.test(clean)) {
      seen.add(key);
      matched.push(term);
    }
  }
  return matched;
}

/** Trim and cap a quoted selection to `MAX_QUOTE_CHARS`. */
export function clipQuote(text: string): string {
  return text.trim().slice(0, MAX_QUOTE_CHARS);
}

/** Build the "Explain" action payload for a selected passage. */
export function buildExplainAction(selection: string): AIActionPayload {
  return {
    query: "Explain this passage.",
    quote: clipQuote(selection),
  };
}

/**
 * Build the "Define" action payload, naming matched `technical_terms` when available so the
 * prompt and visible question target the paper's exact terminology.
 */
export function buildDefineAction(
  selection: string,
  terms: readonly string[] | undefined,
): AIActionPayload & { matchedTerms: string[] } {
  const quote = clipQuote(selection);
  const matchedTerms = matchTechnicalTerms(quote, terms);

  let query: string;
  if (matchedTerms.length === 1) {
    query = `Define “${matchedTerms[0]}” as used in this paper.`;
  } else if (matchedTerms.length > 1) {
    const listed = matchedTerms
      .slice(0, 3)
      .map((t) => `“${t}”`)
      .join(", ");
    query = `Define ${listed} as used in this paper.`;
  } else {
    const singleLine = quote.replace(/\s+/g, " ");
    const wordCount = singleLine ? singleLine.split(" ").length : 0;
    if (wordCount > 0 && wordCount <= MAX_SHORT_TERM_WORDS && singleLine.length <= MAX_SHORT_TERM_CHARS) {
      query = `Define “${singleLine}” as used in this paper.`;
    } else {
      query = "Define the key technical terms in this passage as used in this paper.";
    }
  }

  return { query, quote, matchedTerms };
}

/** Build the "Summarise this page" action payload (with optional selection quoted). */
export function buildSummarisePageAction(pageNumber: number, selection?: string): AIActionPayload {
  const safePage = Math.max(1, Math.floor(pageNumber));
  const quote = selection ? clipQuote(selection) : "";
  return {
    query: `Summarise page ${safePage}.`,
    ...(quote ? { quote } : {}),
    pageNumber: safePage,
  };
}
