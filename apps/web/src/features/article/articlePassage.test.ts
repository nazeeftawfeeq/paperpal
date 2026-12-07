import { describe, expect, it } from "vitest";

import type { WebClipConversation } from "../../lib/api";
import {
  findBestPassageBlockIndex,
  findMatchingPassageBlockIndices,
  normalizeForPassageMatch,
  sortConversationsChronologically,
} from "./articlePassage";

describe("sortConversationsChronologically", () => {
  const row = (id: number, created_at: string): WebClipConversation => ({
    id,
    user_question: `Q${id}`,
    ai_response: `A${id}`,
    created_at,
  });

  it("sorts backend newest-first history into oldest-first chronological order without mutating input", () => {
    const newestFirst = [
      row(3, "2026-12-06T12:05:00Z"),
      row(2, "2026-12-06T12:02:00Z"),
      row(1, "2026-12-06T12:00:00Z"),
    ];
    const sorted = sortConversationsChronologically(newestFirst);
    expect(sorted.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(newestFirst.map((r) => r.id)).toEqual([3, 2, 1]);
  });

  it("breaks equal-timestamp ties by ascending id", () => {
    const sameTs = [
      row(12, "2026-12-06T12:00:00Z"),
      row(10, "2026-12-06T12:00:00Z"),
      row(11, "2026-12-06T12:00:00Z"),
    ];
    expect(sortConversationsChronologically(sameTs).map((r) => r.id)).toEqual([10, 11, 12]);
  });
});

describe("normalizeForPassageMatch", () => {
  it("strips ellipses and normalizes case, punctuation, and whitespace", () => {
    expect(normalizeForPassageMatch("… The VGHF’s 2024 survey — 87% endangered! …")).toBe(
      "the vghf s 2024 survey 87 endangered",
    );
  });
});

describe("findBestPassageBlockIndex", () => {
  const blocks = [
    "Classic video game preservation faces mounting legal and technical challenges.",
    "Early cartridge ROMs degrade over decades as mask ROMs and battery-backed SRAM fail.",
    "In its 2024 study, the Video Game History Foundation found that 87% of classic US games are critically endangered.",
    "Digital storefronts regularly delist older titles whenever music or engine licenses expire.",
  ];

  it("finds an exact or near-exact paragraph match", () => {
    const idx = findBestPassageBlockIndex(
      blocks,
      "…the Video Game History Foundation found that 87% of classic US games are critically endangered.",
    );
    expect(idx).toBe(2);
  });

  it("matches when the retrieved chunk spans multiple paragraphs around the target block", () => {
    const multiParagraphChunk =
      "Background context before the paragraph. Digital storefronts regularly delist older titles whenever music or engine licenses expire. Additional closing commentary.";
    expect(findBestPassageBlockIndex(blocks, multiParagraphChunk)).toBe(3);
  });

  it("falls back to meaningful token overlap when punctuation or wording shifts slightly", () => {
    expect(
      findBestPassageBlockIndex(
        blocks,
        "Cartridge ROMs degrade over decades because mask ROMs and SRAM batteries fail.",
      ),
    ).toBe(1);
  });

  it("returns -1 when no block matches", () => {
    expect(
      findBestPassageBlockIndex(blocks, "Sourdough fermentation kinetics depend on ambient temperature."),
    ).toBe(-1);
  });
});

describe("findMatchingPassageBlockIndices", () => {
  const blocks = [
    "Classic video game preservation faces mounting legal and technical challenges.",
    "Early cartridge ROMs degrade over decades as mask ROMs and battery-backed SRAM fail.",
    "In its 2024 study, the Video Game History Foundation found that 87% of classic US games are critically endangered.",
    "Digital storefronts regularly delist older titles whenever music or engine licenses expire.",
    "Museums are lobbying for updated archival exemptions under copyright law.",
  ];

  it("keeps a single block when the anchor already contains the entire excerpt", () => {
    const match = findMatchingPassageBlockIndices(
      blocks,
      "the Video Game History Foundation found that 87% of classic US games are critically endangered",
    );
    expect(match).toEqual({ anchor: 2, indices: [2] });
  });

  it("expands across contiguous paragraphs covered by a multi-paragraph chunk", () => {
    const multiChunk =
      "In its 2024 study, the Video Game History Foundation found that 87% of classic US games are critically endangered. " +
      "Digital storefronts regularly delist older titles whenever music or engine licenses expire.";
    const match = findMatchingPassageBlockIndices(blocks, multiChunk);
    expect(match).not.toBeNull();
    expect(match?.indices).toEqual([2, 3]);
    expect(match?.anchor).toBeGreaterThanOrEqual(2);
    expect(match?.anchor).toBeLessThanOrEqual(3);
  });

  it("returns null when no block matches", () => {
    expect(findMatchingPassageBlockIndices(blocks, "Unrelated quantum chromodynamics lattice calculations.")).toBeNull();
  });
});
