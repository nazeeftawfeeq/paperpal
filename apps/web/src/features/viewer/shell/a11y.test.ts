import { afterEach, describe, expect, it, vi } from "vitest";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import { domScrollBehavior, handleRadioGroupKeyDown, prefersReducedMotion, stageScrollBehavior } from "./a11y";

describe("reduced motion helpers", () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true, writable: true });
  });

  it("uses instant/auto scroll when prefers-reduced-motion matches", () => {
    Object.defineProperty(globalThis, "window", {
      value: { matchMedia: () => ({ matches: true }) },
      configurable: true,
      writable: true,
    });
    expect(prefersReducedMotion()).toBe(true);
    expect(stageScrollBehavior()).toBe("instant");
    expect(domScrollBehavior()).toBe("auto");
  });

  it("uses smooth scroll when prefers-reduced-motion does not match", () => {
    Object.defineProperty(globalThis, "window", {
      value: { matchMedia: () => ({ matches: false }) },
      configurable: true,
      writable: true,
    });
    expect(prefersReducedMotion()).toBe(false);
    expect(stageScrollBehavior()).toBe("smooth");
    expect(domScrollBehavior()).toBe("smooth");
  });
});

describe("handleRadioGroupKeyDown", () => {
  const originalDoc = globalThis.document;

  afterEach(() => {
    Object.defineProperty(globalThis, "document", { value: originalDoc, configurable: true, writable: true });
  });

  function makeRadio(checked = false) {
    return {
      focus: vi.fn(),
      click: vi.fn(),
      getAttribute: (name: string) => (name === "aria-checked" ? String(checked) : null),
    };
  }

  function runKey(key: string, radios: ReturnType<typeof makeRadio>[], activeIndex: number) {
    Object.defineProperty(globalThis, "document", {
      value: { activeElement: radios[activeIndex] ?? null },
      configurable: true,
      writable: true,
    });
    const preventDefault = vi.fn();
    handleRadioGroupKeyDown({
      key,
      preventDefault,
      currentTarget: { querySelectorAll: () => radios },
    } as unknown as ReactKeyboardEvent<HTMLElement>);
    return { preventDefault };
  }

  it("moves forward and wraps with ArrowRight / ArrowDown", () => {
    const radios = [makeRadio(true), makeRadio(), makeRadio()];
    const { preventDefault } = runKey("ArrowRight", radios, 0);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(radios[1].focus).toHaveBeenCalledTimes(1);
    expect(radios[1].click).toHaveBeenCalledTimes(1);

    runKey("ArrowDown", radios, 2);
    expect(radios[0].focus).toHaveBeenCalledTimes(1);
    expect(radios[0].click).toHaveBeenCalledTimes(1);
  });

  it("moves backward and supports Home / End", () => {
    const radios = [makeRadio(true), makeRadio(), makeRadio()];
    runKey("ArrowLeft", radios, 0);
    expect(radios[2].focus).toHaveBeenCalledTimes(1);
    expect(radios[2].click).toHaveBeenCalledTimes(1);

    runKey("Home", radios, 2);
    expect(radios[0].focus).toHaveBeenCalledTimes(1);

    runKey("End", radios, 0);
    expect(radios[2].focus).toHaveBeenCalledTimes(2);
  });

  it("ignores non-navigation keys", () => {
    const radios = [makeRadio(true), makeRadio()];
    const { preventDefault } = runKey("Enter", radios, 0);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(radios[1].focus).not.toHaveBeenCalled();
  });
});
