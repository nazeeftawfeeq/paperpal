import { describe, expect, it } from "vitest";
import {
  formatJoinedDate,
  formatQuotaAmount,
  formatResetTime,
  providerLabel,
  quotaPercent,
  validateDisplayName,
} from "./settingsUtils";

describe("settingsUtils", () => {
  it("formats social provider IDs cleanly", () => {
    expect(providerLabel("google")).toBe("Google");
    expect(providerLabel("github")).toBe("GitHub");
    expect(providerLabel("oidc")).toBe("Oidc");
    expect(providerLabel("")).toBe("");
  });

  it("validates display names", () => {
    expect(validateDisplayName("Nazeef", "Tawfeeq")).toBeNull();
    expect(validateDisplayName("Nazeef", "")).toBeNull();
    expect(validateDisplayName("", "Tawfeeq")).toBeNull();
    expect(validateDisplayName("   ", "  ")).toMatch(/first or last name/i);
    expect(validateDisplayName("Nazeef\nBad", "")).toMatch(/control characters/i);
    expect(validateDisplayName("a".repeat(151), "")).toMatch(/150 characters/i);
  });

  it("formats count and byte quota amounts", () => {
    expect(
      formatQuotaAmount({ used: 12, limit: 50, remaining: 38, period: "total" }),
    ).toEqual({ used: "12", limit: "50" });
    expect(
      formatQuotaAmount({ used: 5, limit: null, remaining: null, period: "day" }),
    ).toEqual({ used: "5", limit: null });
    expect(
      formatQuotaAmount({
        used: 2 * 1024 * 1024,
        limit: 100 * 1024 * 1024,
        remaining: 98 * 1024 * 1024,
        period: "total",
        unit: "bytes",
      }),
    ).toEqual({ used: "2 MB", limit: "100 MB" });
  });

  it("computes clamped quota percentages", () => {
    expect(quotaPercent({ used: 0, limit: 50, remaining: 50, period: "total" })).toBe(0);
    expect(quotaPercent({ used: 25, limit: 50, remaining: 25, period: "total" })).toBe(50);
    expect(quotaPercent({ used: 60, limit: 50, remaining: 0, period: "total" })).toBe(100);
    expect(quotaPercent({ used: 10, limit: null, remaining: null, period: "day" })).toBeNull();
    expect(quotaPercent({ used: 0, limit: 0, remaining: 0, period: "day" })).toBe(0);
    expect(quotaPercent({ used: 1, limit: 0, remaining: 0, period: "day" })).toBe(100);
  });

  it("handles invalid dates safely", () => {
    expect(formatResetTime(null)).toBe("00:00 UTC");
    expect(formatResetTime("not-a-date")).toBe("00:00 UTC");
    expect(formatResetTime("2026-11-30T00:00:00Z")).toBeTruthy();

    expect(formatJoinedDate(null)).toBe("");
    expect(formatJoinedDate("bad")).toBe("");
    expect(formatJoinedDate("2026-11-28T10:00:00Z")).toMatch(/2026/);
  });
});
