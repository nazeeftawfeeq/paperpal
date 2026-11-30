import { describe, expect, it } from "vitest";
import type { IndexDocument } from "../../lib/api";
import {
  formatFileSize,
  formatRelativeDate,
  formatShortAuthors,
  formatShortRelativeTime,
  indexDocToDocumentStub,
  inlineMetadataFormFrom,
  inlineMetadataPatch,
  misdirectedRowClick,
  isItemOwner,
  isItemShared,
  isPdfFile,
  ownerDisplayName,
} from "./libraryUtils";

const NOW = Date.parse("2026-11-28T12:00:00Z");

describe("libraryUtils", () => {
  it("formats file sizes and relative dates cleanly", () => {
    expect(formatFileSize(0)).toBe("0 B");
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(1536)).toBe("1.5 KB");
    expect(formatFileSize(2.5 * 1024 * 1024)).toBe("2.5 MB");

    expect(formatRelativeDate("2026-11-28T08:00:00Z", NOW)).toBe("Today");
    expect(formatRelativeDate("2026-11-27T08:00:00Z", NOW)).toBe("Yesterday");
    expect(formatRelativeDate("2026-11-25T08:00:00Z", NOW)).toBe("3d ago");
  });

  it("formats short relative reading times cleanly", () => {
    expect(formatShortRelativeTime("2026-11-28T11:59:35Z", NOW)).toBe("Just now");
    expect(formatShortRelativeTime("2026-11-28T11:35:00Z", NOW)).toBe("25m ago");
    expect(formatShortRelativeTime("2026-11-28T10:00:00Z", NOW)).toBe("2h ago");
    expect(formatShortRelativeTime("2026-11-27T09:00:00Z", NOW)).toBe("Yesterday");
    expect(formatShortRelativeTime("2026-11-25T09:00:00Z", NOW)).toBe("3d ago");
  });

  it("shortens long author lists cleanly while keeping short or et al. strings intact", () => {
    expect(formatShortAuthors("")).toBe("");
    expect(formatShortAuthors("John P. A. Ioannidis")).toBe("John P. A. Ioannidis");
    expect(formatShortAuthors("Alice Smith, Bob Jones")).toBe("Alice Smith, Bob Jones");
    expect(
      formatShortAuthors("John Jumper, Richard Evans, Alexander Pritzel, Tim Green"),
    ).toBe("John Jumper, Richard Evans et al.");
    expect(
      formatShortAuthors("John Jumper, Richard Evans, Alexander Pritzel, Demis Hassabis et al."),
    ).toBe("John Jumper, Richard Evans et al.");
    expect(
      formatShortAuthors("Alice Smith; Bob Jones; Carol Lee"),
    ).toBe("Alice Smith, Bob Jones et al.");
    expect(formatShortAuthors("B. P. Abbott et al. (LIGO Collaboration)")).toBe(
      "B. P. Abbott et al. (LIGO Collaboration)",
    );
  });

  it("identifies PDFs by MIME type or extension", () => {
    expect(isPdfFile(new File(["%PDF"], "paper.pdf", { type: "application/pdf" }))).toBe(true);
    expect(isPdfFile(new File(["%PDF"], "PAPER.PDF", { type: "" }))).toBe(true);
    expect(isPdfFile(new File(["hi"], "notes.txt", { type: "text/plain" }))).toBe(false);
  });

  it("checks ownership and shared status", () => {
    expect(isItemOwner({ my_role: "owner" })).toBe(true);
    expect(isItemOwner({ my_role: undefined })).toBe(true);
    expect(isItemOwner({ my_role: "viewer" })).toBe(false);

    expect(isItemShared({ is_shared: true, my_role: "owner" })).toBe(true);
    expect(isItemShared({ is_shared: false, my_role: "commenter" })).toBe(true);
    expect(isItemShared({ is_shared: false, my_role: "owner" })).toBe(false);
  });

  it("prefers owner_display_name over raw username for shared items", () => {
    expect(
      ownerDisplayName({
        my_role: "owner",
        owner: "nazeef6",
        owner_display_name: "Nazeef Tawfeeq",
      }),
    ).toBe("You");
    expect(
      ownerDisplayName({
        my_role: "viewer",
        owner: "nazeef6",
        owner_display_name: "Nazeef Tawfeeq",
      }),
    ).toBe("Nazeef Tawfeeq");
    expect(
      ownerDisplayName({
        my_role: "viewer",
        owner: "nazeef6",
        share_info: {
          shared_by: "nazeef6",
          shared_by_display_name: "Nazeef Tawfeeq",
          shared_by_email: "nazeef@example.com",
          role: "viewer",
          shared_at: "2026-11-28T10:00:00Z",
        },
      }),
    ).toBe("Nazeef Tawfeeq");
    expect(ownerDisplayName({ my_role: "viewer", owner: "nazeef6" })).toBe("nazeef6");
  });

  it("adapts an IndexDocument into a fallback Document stub cleanly", () => {
    const idxDoc: IndexDocument = {
      id: 42,
      title: "attention.pdf",
      extracted_title: "Attention Is All You Need",
      author: "Vaswani et al.",
      publication_year: 2017,
      journal: "NeurIPS",
      doi: "10.48550/arXiv.1706.03762",
      folder: 3,
      created_at: "2026-11-27T10:00:00Z",
      updated_at: "2026-11-27T10:05:00Z",
      my_role: "owner",
      is_shared: false,
      owner_name: null,
      processing_status: "completed",
      ai_skipped: false,
      processing_error: "",
      page_count: 15,
      size_bytes: 2_000_000,
      last_read_at: "2026-11-28T10:00:00Z",
      last_read_page: 4,
      annotation_count: 3,
      has_note: true,
    };

    const stub = indexDocToDocumentStub(idxDoc, "ML / Transformers");
    expect(stub.id).toBe(42);
    expect(stub.extracted_title).toBe("Attention Is All You Need");
    expect(stub.folder_path).toBe("ML / Transformers");
    expect(stub.publication_year).toBe(2017);
    expect(stub.my_role).toBe("owner");
  });
});

describe("inline metadata editor helpers", () => {
  it("builds the form from index fields with an empty year when unknown", () => {
    expect(
      inlineMetadataFormFrom({
        extracted_title: "Attention",
        author: "Vaswani",
        publication_year: null,
        journal: "",
        doi: "10.1/x",
      }),
    ).toEqual({ extracted_title: "Attention", author: "Vaswani", publication_year: "", journal: "", doi: "10.1/x" });
  });

  it("trims fields and parses a valid year (or clears it)", () => {
    const form = { extracted_title: "  T  ", author: " A ", publication_year: " 2017 ", journal: " NeurIPS ", doi: " d " };
    expect(inlineMetadataPatch(form)).toEqual({
      ok: true,
      patch: { extracted_title: "T", author: "A", publication_year: 2017, journal: "NeurIPS", doi: "d" },
    });
    expect(inlineMetadataPatch({ ...form, publication_year: "" })).toMatchObject({
      ok: true,
      patch: { publication_year: null },
    });
  });

  it("rejects malformed or out-of-range years", () => {
    const base = { extracted_title: "", author: "", journal: "", doi: "" };
    expect(inlineMetadataPatch({ ...base, publication_year: "17" }).ok).toBe(false);
    expect(inlineMetadataPatch({ ...base, publication_year: "20x7" }).ok).toBe(false);
    expect(inlineMetadataPatch({ ...base, publication_year: "0999" }).ok).toBe(false);
    expect(inlineMetadataPatch({ ...base, publication_year: "2101" }).ok).toBe(false);
    expect(inlineMetadataPatch({ ...base, publication_year: "2100" }).ok).toBe(true);
  });
});

describe("misdirectedRowClick", () => {
  const first = { key: "doc:1", at: 1_000 };

  it("returns the first click's row when the second lands on another row soon after", () => {
    expect(misdirectedRowClick(first, "doc:2", 1_250)).toBe("doc:1");
    expect(misdirectedRowClick(first, "folder:9", 1_599)).toBe("doc:1");
  });

  it("returns null when both clicks hit the same row, there was no first click, or they are too far apart", () => {
    expect(misdirectedRowClick(first, "doc:1", 1_100)).toBeNull();
    expect(misdirectedRowClick(null, "doc:2", 1_100)).toBeNull();
    expect(misdirectedRowClick(first, "doc:2", 1_600)).toBeNull();
    expect(misdirectedRowClick(first, "doc:2", 900)).toBeNull();
  });
});
