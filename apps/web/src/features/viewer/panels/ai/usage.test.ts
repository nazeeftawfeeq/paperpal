import { describe, expect, it } from "vitest";

import type { UsageSummary } from "../../../../lib/api";
import { askBlockedReason, msUntilReset, questionsLeftText, voiceBlockedReason } from "./usage";

function usage(overrides: Partial<UsageSummary> = {}, questions = { used: 12, limit: 30 as number | null }): UsageSummary {
  const quota = (used: number, limit: number | null) => ({
    used,
    limit,
    remaining: limit === null ? null : Math.max(0, limit - used),
    period: "day" as const,
  });
  return {
    date: "2026-11-28",
    resets_at: "2026-11-29T00:00:00Z",
    exempt: false,
    shared_pool: false,
    ai: { enabled: true, reason: null, message: null },
    uploads: { enabled: true, reason: null, message: null },
    quotas: {
      ai_questions: quota(questions.used, questions.limit),
      voice: quota(2, 15),
      clips: quota(0, 10),
      documents: { ...quota(3, 15), period: "total" },
      storage: { ...quota(1000, 100 * 1024 * 1024), period: "total", unit: "bytes" },
      ocr_pages: { ...quota(0, 100), period: "total" },
    },
    limits: {
      max_upload_mb: 20,
      max_bulk_files: 20,
      max_bulk_mb: 90,
      max_pages_per_doc: 60,
      max_query_chars: 1000,
      max_voice_seconds: 30,
      max_voice_mb: 1,
    },
    ...overrides,
  };
}

describe("questionsLeftText", () => {
  it("says how many questions are left today", () => {
    expect(questionsLeftText(usage())).toBe("18 of 30 questions left today");
  });

  it("names the demo's shared pool", () => {
    expect(questionsLeftText(usage({ shared_pool: true }, { used: 99, limit: 100 }))).toBe(
      "1 of 100 shared demo questions left today",
    );
  });

  it("says nothing for unlimited users or before usage loads", () => {
    expect(questionsLeftText(usage({ exempt: true }, { used: 5, limit: null }))).toBeNull();
    expect(questionsLeftText(null)).toBeNull();
  });
});

describe("askBlockedReason", () => {
  it("is null while questions are left and AI is on", () => {
    expect(askBlockedReason(usage())).toBeNull();
    expect(askBlockedReason(null)).toBeNull();
  });

  it("uses the server's message when AI is paused", () => {
    const paused = usage({ ai: { enabled: false, reason: "budget", message: "Paused until 00:00 UTC." } });
    expect(askBlockedReason(paused)).toBe("Paused until 00:00 UTC.");
    expect(voiceBlockedReason(paused)).toBe("Paused until 00:00 UTC.");
  });

  it("explains when today's questions are used up", () => {
    expect(askBlockedReason(usage({}, { used: 30, limit: 30 }))).toMatch(/all 30 of today's questions/);
    expect(askBlockedReason(usage({ shared_pool: true }, { used: 100, limit: 100 }))).toMatch(/demo's 100 shared/);
  });

  it("never blocks unlimited users", () => {
    expect(askBlockedReason(usage({ exempt: true }, { used: 500, limit: null }))).toBeNull();
  });
});

describe("voiceBlockedReason", () => {
  it("explains when today's voice questions are used up", () => {
    const u = usage();
    u.quotas.voice = { used: 15, limit: 15, remaining: 0, period: "day" };
    expect(voiceBlockedReason(u)).toMatch(/still type/);
    expect(voiceBlockedReason(usage())).toBeNull();
  });
});

describe("msUntilReset", () => {
  it("counts down to resets_at", () => {
    expect(msUntilReset(usage(), Date.parse("2026-11-28T23:59:00Z"))).toBe(60_000);
    expect(msUntilReset(usage(), Date.parse("2026-11-29T01:00:00Z"))).toBe(0);
    expect(msUntilReset(null)).toBeNull();
  });
});
