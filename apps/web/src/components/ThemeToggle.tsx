import { Moon, Sun } from "lucide-react";

import { useTheme } from "../contexts/ThemeContext";
import { cn } from "../lib/utils";

/**
 * The quiet light/dark toggle used on the public pages (`/login`, `/privacy`). It flips between
 * the two themes; Settings has the full Light/Dark/System choice. Pass the display and
 * position classes (`inline-flex`, `hidden md:inline-flex`, `fixed top-4 ...`) and a background.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const { effectiveTheme, toggleTheme } = useTheme();
  const isDark = effectiveTheme === "dark";
  const label = isDark ? "Switch to light mode" : "Switch to dark mode";
  const Icon = isDark ? Sun : Moon;
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      className={cn(
        "size-8 cursor-pointer items-center justify-center rounded-lg border border-border/80 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none",
        className,
      )}
    >
      <Icon className="size-4" aria-hidden="true" />
    </button>
  );
}
