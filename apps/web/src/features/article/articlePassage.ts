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

const FLASH_CLASS = "pp-article-passage-flash";
const FLASH_ATTR = "data-passage-flash";
const FLASH_DURATION_MS = 2400;
const BLOCK_SELECTOR = "p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th, pre";

let activeFlashTimer: number | null = null;
let activeFlashEl: HTMLElement | null = null;

function clearActiveFlash() {
  if (activeFlashTimer !== null) {
    window.clearTimeout(activeFlashTimer);
    activeFlashTimer = null;
  }
  if (activeFlashEl) {
    activeFlashEl.classList.remove(FLASH_CLASS);
    activeFlashEl.removeAttribute(FLASH_ATTR);
    activeFlashEl = null;
  }
}

/**
 * Scroll to and briefly flash the rendered block inside `container` matching `sourceText`.
 * Returns `true` if a matching block was located and highlighted.
 */
export function highlightArticlePassage(container: HTMLElement, sourceText: string): boolean {
  const allBlocks = Array.from(container.querySelectorAll<HTMLElement>(BLOCK_SELECTOR));
  // Prefer leaf blocks (e.g. a `<p>` inside a `<blockquote>` or `<li>`) so we flash tightly.
  const leafBlocks = allBlocks.filter(
    (el) => !el.querySelector(BLOCK_SELECTOR) && (el.textContent?.trim().length ?? 0) > 0,
  );
  const candidates = leafBlocks.length > 0 ? leafBlocks : allBlocks;
  const idx = findBestPassageBlockIndex(
    candidates.map((el) => el.textContent ?? ""),
    sourceText,
  );
  if (idx < 0) return false;

  const target = candidates[idx];
  clearActiveFlash();

  target.scrollIntoView({ behavior: domScrollBehavior(), block: "center" });
  // Force reflow if re-flashing the exact same element consecutively.
  void target.offsetWidth;
  target.classList.add(FLASH_CLASS);
  target.setAttribute(FLASH_ATTR, "true");
  activeFlashEl = target;
  activeFlashTimer = window.setTimeout(() => {
    clearActiveFlash();
  }, FLASH_DURATION_MS);

  return true;
}
