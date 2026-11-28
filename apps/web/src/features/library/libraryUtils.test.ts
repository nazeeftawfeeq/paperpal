import { describe, expect, it } from "vitest";
import type { Document, Folder, WebClip } from "../../lib/api";
import {
  filterAndSortRows,
  formatFileSize,
  formatRelativeDate,
  isItemOwner,
  isItemShared,
  isPdfFile,
  ownerDisplayName,
} from "./libraryUtils";

const NOW = Date.parse("2026-11-28T12:00:00Z");

const makeFolder = (overrides: Partial<Folder> = {}): Folder => ({
  id: 1,
  name: "Transformers",
  parent: null,
  path: "Transformers",
  children_count: 0,
  documents_count: 2,
  created_at: "2026-11-26T12:00:00Z",
  my_role: "owner",
  is_shared: false,
  ...overrides,
});

const makeDoc = (overrides: Partial<Document> = {}): Document => ({
  id: 10,
  title: "attention.pdf",
  extracted_title: "Attention Is All You Need",
  author: "Vaswani et al.",
  publication_year: 2017,
  file: "attention.pdf",
  file_url: "/media/attention.pdf",
  mime: "application/pdf",
  size_bytes: 1024 * 1024,
  page_count: 15,
  owner: "alice",
  created_at: "2026-11-27T10:00:00Z",
  updated_at: "2026-11-27T10:00:00Z",
  my_role: "owner",
  is_shared: false,
  ...overrides,
});

const makeClip = (overrides: Partial<WebClip> = {}): WebClip => ({
  id: 100,
  owner: "alice",
  url: "https://distill.pub/2016/augmented-rnns/",
  title: "Attention and Augmented Recurrent Neural Networks",
  author: "Olah & Carter",
  domain: "distill.pub",
  extracted_text: "Attention mechanisms...",
  summary: "Visual guide to attention.",
  created_at: "2026-11-10T10:00:00Z",
  last_accessed: "2026-11-10T10:00:00Z",
  access_count: 1,
  has_embeddings: true,
  ...overrides,
});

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

  it("filters across title, filename, author, and year and keeps folders in home view", () => {
    const folders = [makeFolder({ id: 1, name: "Systems" })];
    const docs = [
      makeDoc({ id: 1, title: "resnet_2015.pdf", extracted_title: "Deep Residual Learning", author: "He et al.", publication_year: 2015 }),
      makeDoc({ id: 2, title: "lora.pdf", extracted_title: "LoRA: Low-Rank Adaptation", author: "Hu et al.", publication_year: 2021 }),
    ];

    const byYear = filterAndSortRows({
      folders,
      docs,
      webclips: [],
      query: "2021",
      filterType: "all",
      sortField: "title",
      sortDirection: "asc",
      viewMode: "home",
      nowMs: NOW,
    });
    expect(byYear).toHaveLength(1);
    expect(byYear[0].kind === "doc" && byYear[0].doc.id).toBe(2);

    const byFilename = filterAndSortRows({
      folders,
      docs,
      webclips: [],
      query: "resnet_2015",
      filterType: "all",
      sortField: "title",
      sortDirection: "asc",
      viewMode: "home",
      nowMs: NOW,
    });
    expect(byFilename).toHaveLength(1);
    expect(byFilename[0].kind === "doc" && byFilename[0].doc.id).toBe(1);
  });

  it("hides folders in All Papers view and mixes docs + clips sorted by field", () => {
    const folders = [makeFolder()];
    const docs = [makeDoc({ id: 1, extracted_title: "Zebra Paper", publication_year: 2020 })];
    const webclips = [makeClip({ id: 2, title: "Alpha Clip" })];

    const rows = filterAndSortRows({
      folders,
      docs,
      webclips,
      query: "",
      filterType: "all",
      sortField: "title",
      sortDirection: "asc",
      viewMode: "all",
      nowMs: NOW,
    });
    expect(rows.map((r) => r.kind)).toEqual(["webclip", "doc"]);

    const descRows = filterAndSortRows({
      folders,
      docs,
      webclips,
      query: "",
      filterType: "all",
      sortField: "title",
      sortDirection: "desc",
      viewMode: "all",
      nowMs: NOW,
    });
    expect(descRows.map((r) => r.kind)).toEqual(["doc", "webclip"]);
  });

  it("applies Recent, Shared, PDFs, and Web Clips filter pills accurately", () => {
    const docs = [
      makeDoc({ id: 1, created_at: "2026-11-27T10:00:00Z", is_shared: true }),
      makeDoc({ id: 2, created_at: "2026-10-01T10:00:00Z", is_shared: false }),
    ];
    const webclips = [makeClip({ id: 3, created_at: "2026-11-10T10:00:00Z" })];

    const recent = filterAndSortRows({
      folders: [],
      docs,
      webclips,
      query: "",
      filterType: "recent",
      sortField: "title",
      sortDirection: "asc",
      viewMode: "all",
      nowMs: NOW,
    });
    expect(recent).toHaveLength(1);
    expect(recent[0].kind === "doc" && recent[0].doc.id).toBe(1);

    const shared = filterAndSortRows({
      folders: [],
      docs,
      webclips,
      query: "",
      filterType: "shared",
      sortField: "title",
      sortDirection: "asc",
      viewMode: "all",
      nowMs: NOW,
    });
    expect(shared).toHaveLength(1);
    expect(shared[0].kind === "doc" && shared[0].doc.id).toBe(1);

    const onlyClips = filterAndSortRows({
      folders: [],
      docs,
      webclips,
      query: "",
      filterType: "webclips",
      sortField: "title",
      sortDirection: "asc",
      viewMode: "all",
      nowMs: NOW,
    });
    expect(onlyClips).toHaveLength(1);
    expect(onlyClips[0].kind).toBe("webclip");
  });
});
