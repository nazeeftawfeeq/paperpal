/**
 * Pure helpers for the Editorial Article Reader's AI experience:
 * - Chronological sorting of synced `AIConversation` history (backend returns newest first).
 * - Normalized passage matching + scroll-and-flash highlighting inside `ArticleMarkdown`
 *   when the reader clicks an inline `[n]` citation chip.
 */
import type { WebClipConversation } from "../../lib/api";
import { domScrollBehavior } from "../viewer/shell/a11y";
import { passageQueries } from "../viewer/panels/ai/citations";

const PASSAGE_STOPWORDS = new Set([
  "the", "and", "for", "are", "was", "were", "what", "which", "who", "how",
  "why", "when", "where", "does", "did", "can", "could", "would", "should",
  "this", "that", "these", "those", "their", "there", "they", "them", "from",
  "with", "about", "into", "onto", "over", "under", "between", "within",
  "have", "has", "had", "been", "being", "not", "but", "also", "only", "such",
  "than", "then", "more", "most", "some", "any", "all", "your", "our", "its",
]);

/**
 * Sort article chat history oldest -> newest for chronological rendering.
 * Backend returns `-created_at`; when two rows share the exact same timestamp,
 * preserve original oldest-first order (reversing descending server order, or by id).
 */
export function sortConversationsChronologically(
  rows: readonly WebClipConversation[],
): WebClipConversation[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const ta = Date.parse(a.row.created_at);
      const tb = Date.parse(b.row.created_at);
      if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
        return ta - tb;
      }
      if (a.row.id !== b.row.id) return a.row.id - b.row.id;
      return b.index - a.index;
    })
    .map((item) => item.row);
}

/** Lowercase, strip leading/trailing ellipses, collapse punctuation/whitespace for fuzzy matching. */
export function normalizeForPassageMatch(text: string): string {
  return text
    .replace(/^(?:…|\.\.\.)\s*/, "")
    .replace(/\s*(?:…|\.\.\.)$/, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function meaningfulTokens(normalized: string): Set<string> {
  const out = new Set<string>();
  for (const tok of normalized.split(" ")) {
    if (tok.length >= 3 && !PASSAGE_STOPWORDS.has(tok)) {
      out.add(tok);
    }
  }
  return out;
}

/**
 * Return the index of the article block whose text best matches `sourceText`, or `-1` when
 * no block meets a reasonable confidence threshold.
 */
export function findBestPassageBlockIndex(
  blockTexts: readonly string[],
  sourceText: string,
): number {
  const normSource = normalizeForPassageMatch(sourceText);
  if (!normSource || blockTexts.length === 0) return -1;

  const probe = normSource.slice(0, 120);
  const queries = passageQueries(sourceText, 6)
    .map(normalizeForPassageMatch)
    .filter((q) => q.length >= 12);
  const sourceTokens = meaningfulTokens(normSource);

  let bestIndex = -1;
  let bestScore = 0;

  for (let i = 0; i < blockTexts.length; i += 1) {
    const normBlock = normalizeForPassageMatch(blockTexts[i]);
    if (!normBlock) continue;

    let score = 0;
    if (normBlock.includes(normSource) || (probe.length >= 24 && normBlock.includes(probe))) {
      score = 1000 + Math.min(normBlock.length, 200) * 0.01;
    } else if (normBlock.length >= 24 && normSource.includes(normBlock)) {
      // A shorter article paragraph sits completely inside a longer retrieved chunk.
      score = 800 + Math.min(normBlock.length, 200);
    } else {
      let queryHits = 0;
      for (const q of queries) {
        if (normBlock.includes(q)) queryHits += 1;
      }
      if (queryHits > 0) {
        score = 500 + queryHits * 60;
      } else if (sourceTokens.size >= 3) {
        const blockTokens = meaningfulTokens(normBlock);
        let matched = 0;
        for (const tok of sourceTokens) {
          if (blockTokens.has(tok)) matched += 1;
        }
        const denom = Math.min(sourceTokens.size, Math.max(blockTokens.size, 4));
        const ratio = matched / denom;
        if (matched >= 3 && ratio >= 0.3) {
          score = ratio * 300 + matched * 10;
        }
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }

  return bestIndex;
}

const MAX_HIGHLIGHT_BLOCKS = 4;

/** True when a neighboring article block is clearly covered by the retrieved `normSource` passage. */
function blockBelongsToPassage(
  normBlock: string,
  normSource: string,
  sourceTokens: ReadonlySet<string>,
): boolean {
  if (normBlock.length < 16) return false;
  if (normSource.includes(normBlock)) return true;

  // Check 5-word windows from the start and end of the block against the retrieved excerpt.
  const words = normBlock.split(" ");
  if (words.length >= 5) {
    const head = words.slice(0, 5).join(" ");
    const tail = words.slice(-5).join(" ");
    if ((head.length >= 18 && normSource.includes(head)) || (tail.length >= 18 && normSource.includes(tail))) {
      return true;
    }
  }

  // Meaningful-token overlap guard (requires high coverage of the smaller side).
  const blockTokens = meaningfulTokens(normBlock);
  if (blockTokens.size < 3 || sourceTokens.size < 3) return false;
  let matched = 0;
  for (const tok of blockTokens) {
    if (sourceTokens.has(tok)) matched += 1;
  }
  const denom = Math.min(blockTokens.size, sourceTokens.size);
  return matched >= 4 && matched / denom >= 0.55;
}

export interface ArticlePassageMatch {
  /** Primary highest-scoring block index (scroll target and `[data-passage-flash="true"]`). */
  anchor: number;
  /** Contiguous block indices covered by the passage, in document order (1..MAX_HIGHLIGHT_BLOCKS). */
  indices: number[];
}

/**
 * Find the primary block and any contiguous neighboring paragraphs that belong to the same
 * retrieved multi-paragraph article excerpt (common in web articles with short paragraphs).
 */
export function findMatchingPassageBlockIndices(
  blockTexts: readonly string[],
  sourceText: string,
): ArticlePassageMatch | null {
  const anchor = findBestPassageBlockIndex(blockTexts, sourceText);
  if (anchor < 0) return null;

  const normSource = normalizeForPassageMatch(sourceText);
  const normAnchor = normalizeForPassageMatch(blockTexts[anchor] ?? "");
  // If the anchor paragraph already contains the whole excerpt, keep the highlight tightly on it.
  if (!normSource || normAnchor.includes(normSource)) {
    return { anchor, indices: [anchor] };
  }

  const sourceTokens = meaningfulTokens(normSource);
  let lo = anchor;
  let hi = anchor;

  // Expand forward first (passages usually start at or near the anchor), then backward.
  while (hi - lo + 1 < MAX_HIGHLIGHT_BLOCKS && hi + 1 < blockTexts.length) {
    const nextNorm = normalizeForPassageMatch(blockTexts[hi + 1] ?? "");
    if (!blockBelongsToPassage(nextNorm, normSource, sourceTokens)) break;
    hi += 1;
  }
  while (hi - lo + 1 < MAX_HIGHLIGHT_BLOCKS && lo - 1 >= 0) {
    const prevNorm = normalizeForPassageMatch(blockTexts[lo - 1] ?? "");
    if (!blockBelongsToPassage(prevNorm, normSource, sourceTokens)) break;
    lo -= 1;
  }

  const indices: number[] = [];
  for (let i = lo; i <= hi; i += 1) indices.push(i);
  return { anchor, indices };
}

const FLASH_CLASS = "pp-article-passage-flash";
const FLASH_ATTR = "data-passage-flash";
/** Matches `.pp-article-passage-flash` animation duration in `src/styles/app.css`. */
const FLASH_DURATION_MS = 3200;
const BLOCK_SELECTOR = "p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th, pre";

let activeFlashTimer: number | null = null;
let activeFlashEls: HTMLElement[] = [];

function clearActiveFlash() {
  if (activeFlashTimer !== null) {
    window.clearTimeout(activeFlashTimer);
    activeFlashTimer = null;
  }
  for (const el of activeFlashEls) {
    el.classList.remove(FLASH_CLASS);
    el.removeAttribute(FLASH_ATTR);
  }
  activeFlashEls = [];
}

/**
 * Scroll to and softly highlight the rendered block(s) inside `container` matching `sourceText`.
 * The anchor block carries `data-passage-flash="true"` and contiguous continuation paragraphs
 * carry `data-passage-flash="continuation"`. Returns `true` if a match was found.
 */
export function highlightArticlePassage(container: HTMLElement, sourceText: string): boolean {
  const allBlocks = Array.from(container.querySelectorAll<HTMLElement>(BLOCK_SELECTOR));
  // Prefer leaf blocks (e.g. a `<p>` inside a `<blockquote>` or `<li>`) so we highlight tightly.
  const leafBlocks = allBlocks.filter(
    (el) => !el.querySelector(BLOCK_SELECTOR) && (el.textContent?.trim().length ?? 0) > 0,
  );
  const candidates = leafBlocks.length > 0 ? leafBlocks : allBlocks;
  const match = findMatchingPassageBlockIndices(
    candidates.map((el) => el.textContent ?? ""),
    sourceText,
  );
  if (!match) return false;

  const targets = match.indices.map((i) => candidates[i]).filter((el): el is HTMLElement => Boolean(el));
  const anchorEl = candidates[match.anchor] ?? targets[0];
  if (!anchorEl || targets.length === 0) return false;

  clearActiveFlash();

  anchorEl.scrollIntoView({ behavior: domScrollBehavior(), block: "center" });
  // Force reflow if re-flashing the exact same element(s) consecutively.
  void anchorEl.offsetWidth;
  for (const el of targets) {
    el.classList.add(FLASH_CLASS);
    el.setAttribute(FLASH_ATTR, el === anchorEl ? "true" : "continuation");
  }
  activeFlashEls = targets;
  activeFlashTimer = window.setTimeout(() => {
    clearActiveFlash();
  }, FLASH_DURATION_MS);

  return true;
}
