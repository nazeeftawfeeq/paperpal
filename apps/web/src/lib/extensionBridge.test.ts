import { afterEach, describe, expect, it, vi } from "vitest";

import {
  EXTENSION_ID,
  getExtensionLastMutationAt,
  openExtensionSidePanel,
  pingExtension,
  sendMessageToExtension,
  setExtensionLastMutationAt,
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

  it("asks the extension to open its side panel, sending the message synchronously", async () => {
    const runtime = fakeRuntime(() => ({ ok: true }));
    const pending = openExtensionSidePanel(runtime);
    // Sent before the first await, so Chrome still sees the click that triggered it.
    expect(runtime.sendMessage).toHaveBeenCalledWith(
      EXTENSION_ID,
      { type: "PAPERPAL_OPEN_SIDE_PANEL" },
      expect.any(Function),
    );
    expect(await pending).toBe(true);
  });

  it("reports false when the panel can't be opened", async () => {
    expect(await openExtensionSidePanel(null)).toBe(false);
    // An older release answers unknown message types with ok: false.
    const old = fakeRuntime(() => ({ ok: false, error: "Unknown external message type." }));
    expect(await openExtensionSidePanel(old)).toBe(false);
    const refused = fakeRuntime(() => undefined, "Could not establish connection.");
    expect(await openExtensionSidePanel(refused)).toBe(false);
    // An answer without ok (never sent by the extension) isn't taken as success either.
    expect(await openExtensionSidePanel(fakeRuntime(() => undefined))).toBe(false);
  });

  it("records lastMutationAt returned from PAPERPAL_EXTENSION_PING", async () => {
    setExtensionLastMutationAt(null);
    const runtime = fakeRuntime(() => ({ ok: true, connected: true, lastMutationAt: 1_765_000_123 }));
    expect(await pingExtension(runtime)).toBe("connected");
    expect(getExtensionLastMutationAt()).toBe(1_765_000_123);
    setExtensionLastMutationAt(null);
  });
});
