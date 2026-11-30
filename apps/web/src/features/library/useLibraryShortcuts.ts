import { useEffect } from "react";

import { isMac, isTypingTarget, matchesKey } from "../viewer/commands/keys";

export interface UseLibraryShortcutsOptions {
  paletteOpen: boolean;
  onPaletteOpenChange: (open: boolean) => void;
  onFocusSearch: () => void;
  onMoveFocus: (delta: 1 | -1) => void;
  onOpenFocused: () => void;
  onToggleSelectFocused: () => void;
  onSelectAll: () => void;
  onToggleInspector: () => void;
  onCiteFocused: () => void;
  onEscape: () => void;
  hasFocusedRow: boolean;
}

/**
 * Global library keyboard shortcuts (§5.9):
 * - Mod+K: Command palette
 * - /: Focus search bar
 * - ArrowDown / j, ArrowUp / k: Move focus through rows & live-update open Inspector
 * - Enter: Open focused folder or paper
 * - Space: Toggle selection on focused row
 * - Mod+A: Select all visible rows
 * - I: Toggle Details inspector
 * - C: Open Cite dialog for focused paper
 * - Esc: Clear selection → exit semantic → clear search → close inspector
 */
export function useLibraryShortcuts({
  paletteOpen,
  onPaletteOpenChange,
  onFocusSearch,
  onMoveFocus,
  onOpenFocused,
  onToggleSelectFocused,
  onSelectAll,
  onToggleInspector,
  onCiteFocused,
  onEscape,
  hasFocusedRow,
}: UseLibraryShortcutsOptions) {
  useEffect(() => {
    const mac = isMac();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const target = e.target as HTMLElement | null;

      // Toggle palette with Mod+K even when inside the palette
      if (matchesKey(e, "Mod+K", mac)) {
        const inPalette = target?.closest?.("[role=dialog]:has([cmdk-root])");
        e.preventDefault();
        if (inPalette) {
          onPaletteOpenChange(inPalette.getAttribute("data-state") === "closed");
        } else {
          onPaletteOpenChange(!paletteOpen);
        }
        return;
      }

      // Skip shortcuts while any dialog, alertdialog, menu, or listbox is open
      const overlay = target?.closest?.(
        "[role=dialog], [role=alertdialog], [role=menu], [role=listbox]",
      );
      if (overlay && overlay.getAttribute("data-state") !== "closed") return;

      const typing = !overlay && isTypingTarget(target);

      if (e.key === "Escape") {
        if (typing) {
          target?.blur?.();
        }
        onEscape();
        return;
      }

      if (typing) return;

      const noMods = !e.ctrlKey && !e.metaKey && !e.altKey;

      if (e.key === "/" && noMods) {
        e.preventDefault();
        onFocusSearch();
        return;
      }

      if (matchesKey(e, "Mod+A", mac)) {
        e.preventDefault();
        onSelectAll();
        return;
      }

      const inTree = Boolean(target?.closest?.('[role="tree"]'));
      if (inTree) return;

      const inInteractive = Boolean(
        target?.closest?.(
          "button, a[href], [role=button], [role=checkbox], [role=menuitem], [role=treeitem]",
        ),
      );

      const lower = e.key.toLowerCase();

      if ((e.key === "ArrowDown" || lower === "j") && noMods) {
        e.preventDefault();
        onMoveFocus(1);
        return;
      }

      if ((e.key === "ArrowUp" || lower === "k") && noMods) {
        e.preventDefault();
        onMoveFocus(-1);
        return;
      }

      if (lower === "i" && noMods) {
        e.preventDefault();
        onToggleInspector();
        return;
      }

      if (lower === "c" && noMods) {
        e.preventDefault();
        onCiteFocused();
        return;
      }

      if (e.key === " " && noMods && hasFocusedRow && !inInteractive) {
        e.preventDefault();
        onToggleSelectFocused();
        return;
      }

      if (e.key === "Enter" && noMods && hasFocusedRow && !inInteractive) {
        e.preventDefault();
        onOpenFocused();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    hasFocusedRow,
    onCiteFocused,
    onEscape,
    onFocusSearch,
    onMoveFocus,
    onOpenFocused,
    onPaletteOpenChange,
    onSelectAll,
    onToggleInspector,
    onToggleSelectFocused,
    paletteOpen,
  ]);
}
