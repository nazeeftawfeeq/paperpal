import { describe, expect, it } from "vitest";

import { apiErrorMessage } from "../../lib/errors";
import { describeSkippedUploads, uploadErrorMessage } from "./uploadMessages";

const httpError = (status: number, data: unknown) =>
  Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data } });

describe("describeSkippedUploads", () => {
  it("lists each skipped file with its reason", () => {
    expect(
      describeSkippedUploads([
        { name: "big.pdf", reason: "big.pdf is too large (25.0 MB). The limit is 20 MB per PDF.", code: "file_too_large" },
        { name: "c.pdf", reason: "You've reached the limit of 15 documents.", code: "quota_exceeded" },
      ]),
    ).toBe(
      "2 files weren't uploaded:\n• big.pdf: big.pdf is too large (25.0 MB). The limit is 20 MB per PDF.\n" +
        "• c.pdf: You've reached the limit of 15 documents.",
    );
  });

  it("keeps a long list short", () => {
    const skipped = Array.from({ length: 10 }, (_, i) => ({ name: `${i}.pdf`, reason: "Not a PDF" }));
    const text = describeSkippedUploads(skipped);
    expect(text.split("\n")).toHaveLength(1 + 8 + 1);
    expect(text).toMatch(/…and 2 more\.$/);
    expect(describeSkippedUploads([skipped[0]])).toMatch(/^1 file wasn't uploaded:/);
  });
});

describe("uploadErrorMessage", () => {
  it("shows the server's quota or pause message", () => {
    expect(uploadErrorMessage(httpError(429, { detail: "You've reached the limit of 15 documents.", code: "quota_exceeded" })))
      .toBe("You've reached the limit of 15 documents.");
    expect(uploadErrorMessage(httpError(503, { detail: "Uploads are paused right now." }))).toBe("Uploads are paused right now.");
  });

  it("lists skipped files when nothing could be uploaded", () => {
    expect(uploadErrorMessage(httpError(400, { detail: "No valid PDFs were uploaded.", skipped: [{ name: "a.txt", reason: "Not a PDF" }] })))
      .toBe("1 file wasn't uploaded:\n• a.txt: Not a PDF");
  });

  it("never shows axios's own message", () => {
    expect(uploadErrorMessage(httpError(500, "<html>"))).toBe("Upload failed. Please try again.");
    expect(apiErrorMessage(new Error("Network Error"), "fallback")).toBe("fallback");
    expect(apiErrorMessage(httpError(400, { error: "Question is too long." }), "fallback")).toBe("Question is too long.");
  });
});
