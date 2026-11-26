import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Tailwind classes carry the `tw:` prefix while Bootstrap is still loaded (styles/viewer.css).
const twMerge = extendTailwindMerge({ prefix: "tw" });

/** Join class names and let later Tailwind classes win over earlier conflicting ones. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
