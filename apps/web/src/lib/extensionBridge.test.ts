import { afterEach, describe, expect, it, vi } from "vitest";

import {
  EXTENSION_ID,
  pingExtension,
  sendMessageToExtension,
  statusFromPing,
  type ChromeRuntime,
  type ExtensionResponse,
} from "./extensionBridge";

function fakeRuntime(answer: (message: unknown) => ExtensionResponse | undefined, lastError?: string) {
  const runtime: ChromeRuntime = {
    sendMessage: vi.fn((_id: string, message: unknown, callback?: (r?: ExtensionResponse) => void) => {
      runtime.lastError = lastError ? { message: lastError } : undefined;
      callback?.(answer(message));
    }),
  };
  return runtime;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("extension bridge", () => {
  it("maps ping results to a status", () => {
    expect(statusFromPing({ delivered: false, reason: "unavailable" })).toBe("unavailable");
    expect(statusFromPing({ delivered: true, response: { ok: true, connected: true } })).toBe("connected");
    expect(statusFromPing({ delivered: true, response: { ok: true, connected: false } })).toBe("installed");
    expect(statusFromPing({ delivered: true })).toBe("installed");
  });

  it("pings the pinned extension id and reads `connected`", async () => {
    const connected = fakeRuntime(() => ({ ok: true, connected: true }));
    expect(await pingExtension(connected)).toBe("connected");
    expect(connected.sendMessage).toHaveBeenCalledWith(
      EXTENSION_ID,
      { type: "PAPERPAL_EXTENSION_PING" },
      expect.any(Function),
    );

    expect(await pingExtension(fakeRuntime(() => ({ ok: true, connected: false })))).toBe("installed");
  });

  it("treats no runtime, a lastError or a rejection as unavailable", async () => {
    expect(await pingExtension(null)).toBe("unavailable");
    expect(
      await pingExtension(fakeRuntime(() => undefined, "Could not establish connection.")),
    ).toBe("unavailable");
    expect(await pingExtension(fakeRuntime(() => ({ ok: false, error: "Unauthorized origin." })))).toBe(
      "unavailable",
    );
  });

  it("gives up after the timeout when the extension never answers", async () => {
    vi.useFakeTimers();
    const silent: ChromeRuntime = { sendMessage: vi.fn() };
    const pending = pingExtension(silent, 1500);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await pending).toBe("unavailable");
  });

  it("passes the extension's response through on send", async () => {
    const runtime = fakeRuntime(() => ({ ok: true }));
    expect(await sendMessageToExtension({ type: "PAPERPAL_EXTENSION_DISCONNECT" }, runtime)).toEqual({
      delivered: true,
      response: { ok: true },
    });
    expect(await sendMessageToExtension({ type: "X" }, null)).toEqual({
      delivered: false,
      reason: "unavailable",
    });
  });
});
