import { useMemo, useRef } from "react";

/**
 * Props for a row's `<DropdownMenuContent>` so that a menu closed with the
 * mouse (a click outside it or on one of its items) doesn't give focus back
 * to its ⋯ trigger. Chrome treats the focus Radix hands back as keyboard
 * focus, so the row's hover actions would stay visible until the next click.
 * A menu closed from the keyboard still returns focus to the trigger.
 */
export function useMouseCloseNoRefocus() {
  const byPointer = useRef(false);
  return useMemo(
    () => ({
      onPointerDownOutside: () => {
        byPointer.current = true;
      },
      onPointerDown: () => {
        byPointer.current = true;
      },
      onKeyDown: () => {
        byPointer.current = false;
      },
      onCloseAutoFocus: (event: Event) => {
        if (byPointer.current) event.preventDefault();
        byPointer.current = false;
      },
    }),
    [],
  );
}
