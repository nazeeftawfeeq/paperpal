import { describe, expect, it, vi } from "vitest";

import { FOCUS_REFRESH_MIN_MS, resolveFocusRefreshAction } from "./useLibraryIndex";

describe("resolveFocusRefreshAction", () => {
  const BASE = 1_765_000_000_000;

  it("skips refresh when tab is hidden or within 30 s without an extension mutation", async () => {
    expect(
      await resolveFocusRefreshAction({
        now: BASE + 5_000,
        lastFetchedAt: BASE,
        isDemo: false,
        visibilityState: "hidden",
        getMutationAt: () => BASE + 4_000,
        hasExtensionRuntime: () => true,
      }),
    ).toBe("none");

    const probe = vi.fn(async () => "connected");
    expect(
      await resolveFocusRefreshAction({
        now: BASE + 5_000,
        lastFetchedAt: BASE,
        isDemo: false,
        visibilityState: "visible",
        getMutationAt: () => BASE - 1_000,
        hasExtensionRuntime: () => true,
        probeExtension: probe,
      }),
    ).toBe("none");
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("refreshes the index after the 30 s focus throttle elapses", async () => {
    const probe = vi.fn(async () => "connected");
    expect(
      await resolveFocusRefreshAction({
        now: BASE + FOCUS_REFRESH_MIN_MS,
        lastFetchedAt: BASE,
        isDemo: false,
        visibilityState: "visible",
        getMutationAt: () => null,
        hasExtensionRuntime: () => true,
        probeExtension: probe,
      }),
    ).toBe("index");
    expect(probe).not.toHaveBeenCalled();
  });

  it("bypasses the 30 s focus throttle immediately when the extension reports a newer mutation", async () => {
    let latestMutation: number | null = null;
    const probe = vi.fn(async () => {
      latestMutation = BASE + 2_000;
      return "connected";
    });

    const action = await resolveFocusRefreshAction({
      now: BASE + 3_000,
      lastFetchedAt: BASE,
      isDemo: false,
      visibilityState: "visible",
      getMutationAt: () => latestMutation,
      hasExtensionRuntime: () => true,
      probeExtension: probe,
    });

    expect(probe).toHaveBeenCalledTimes(1);
    expect(action).toBe("index_and_usage");
  });

  it("never probes the extension for demo sessions within the 30 s window", async () => {
    const probe = vi.fn(async () => "connected");
    expect(
      await resolveFocusRefreshAction({
        now: BASE + 2_000,
        lastFetchedAt: BASE,
        isDemo: true,
        visibilityState: "visible",
        getMutationAt: () => BASE + 1_500,
        hasExtensionRuntime: () => true,
        probeExtension: probe,
      }),
    ).toBe("none");
    expect(probe).not.toHaveBeenCalled();
  });
});
