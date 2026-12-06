import { foldForSearch, type HighlightRange } from "./libraryIndex";

export type SemanticMatchTierId = "strong" | "good" | "related";

export interface SemanticMatchTier {
  tier: SemanticMatchTierId;
  label: string;
}

/**
 * Maps a backend-calibrated `similarity_score` in `[0, 1]` to a qualitative
 * editorial relevance tier for the web library's semantic search UI.
 */
export function semanticMatchTier(score: number): SemanticMatchTier {
  if (score >= 0.8) {
    return { tier: "strong", label: "Strong match" };
  }
  if (score >= 0.62) {
    return { tier: "good", label: "Good match" };
  }
  return { tier: "related", label: "Related" };
}

const SEMANTIC_STOPWORDS = new Set([
  "the", "and", "for", "are", "was", "were", "what", "which", "who", "how",
  "why", "when", "where", "does", "did", "can", "could", "would", "should",
  "this", "that", "these", "those", "their", "there", "they", "them", "from",
  "with", "about", "into", "onto", "over", "under", "between", "within",
  "have", "has", "had", "been", "being", "not", "but", "also", "only", "such",
  "than", "then", "more", "most", "some", "any", "all", "your", "our", "its",
  "per", "via", "use", "used", "using", "do", "in", "on", "of", "to", "at",
  "by", "as", "is", "it", "be", "or", "an", "my",
]);

/** Extract meaningful, accent-folded query tokens for highlighting inside semantic search results. */
export function semanticHighlightTokens(query: string): string[] {
  const folded = foldForSearch(query || "");
  const matches = folded.match(/[a-z0-9][a-z0-9'-]*/g);
  if (!matches) return [];

  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const raw of matches) {
    const token = raw.replace(/^['-]+|['-]+$/g, "");
    if (token.length < 2 || SEMANTIC_STOPWORDS.has(token) || seen.has(token)) {
      continue;
    }
    seen.add(token);
    tokens.push(token);
  }
  return tokens;
}

const COMBINING_MARKS_RE = /[\u0300-\u036f]/g;
const SINGLE_COMBINING_RE = /^[\u0300-\u036f]$/;
const WORD_CHAR_RE = /[a-z0-9]/;

function foldWithOffsets(input: string): {
  folded: string;
  origStart: number[];
  origEnd: number[];
} {
  let folded = "";
  const origStart: number[] = [];
  const origEnd: number[] = [];

  for (let i = 0; i < input.length; ) {
    const cp = input.codePointAt(i)!;
    const len = cp > 0xffff ? 2 : 1;
    const ch = input.slice(i, i + len);

    if (SINGLE_COMBINING_RE.test(ch)) {
      if (origEnd.length > 0) {
        origEnd[origEnd.length - 1] = i + len;
      }
      i += len;
      continue;
    }

    const stripped = ch.normalize("NFD").replace(COMBINING_MARKS_RE, "").toLowerCase();
    for (let j = 0; j < stripped.length; j += 1) {
      folded += stripped[j];
      origStart.push(i);
      origEnd.push(i + len);
    }
    i += len;
  }

  return { folded, origStart, origEnd };
}

/**
 * Find word-boundary-aware highlight ranges in `text` for semantic query tokens.
 *
 * - All tokens must start on a word boundary so `"art"` never matches inside `"part"`.
 * - Short tokens (2–3 chars, e.g. `"ai"`, `"vr"`) also require a trailing word boundary
 *   so `"ai"` matches `"AI"` / `"AI-driven"` without highlighting `"brain"` or `"main"`.
 */
export function findSemanticHighlightRanges(
  text: string,
  tokens: readonly string[],
): HighlightRange[] {
  if (!text || tokens.length === 0) return [];
  const { folded, origStart, origEnd } = foldWithOffsets(text);
  if (!folded) return [];

  const raw: Array<[number, number]> = [];
  for (const token of tokens) {
    if (!token) continue;
    let pos = 0;
    while (pos <= folded.length - token.length) {
      const idx = folded.indexOf(token, pos);
      if (idx === -1) break;
      const endIdx = idx + token.length - 1;
      const leftOk = idx === 0 || !WORD_CHAR_RE.test(folded[idx - 1]);
      const rightOk =
        token.length > 3 ||
        endIdx + 1 >= folded.length ||
        !WORD_CHAR_RE.test(folded[endIdx + 1]);
      if (leftOk && rightOk) {
        raw.push([origStart[idx], origEnd[endIdx]]);
        pos = endIdx + 1;
      } else {
        pos = idx + 1;
      }
    }
  }

  if (raw.length === 0) return [];
  raw.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [raw[0]];
  for (let i = 1; i < raw.length; i += 1) {
    const prev = merged[merged.length - 1];
    const cur = raw[i];
    if (cur[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      merged.push([cur[0], cur[1]]);
    }
  }
  return merged;
}
