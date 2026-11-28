import { useId } from "react";
import { cn } from "../lib/utils";

/**
 * PaperPal brand mark: cobalt-indigo squircle with an open book and a warm
 * highlight-yellow bookmark ribbon (mirrors `public/favicon.svg`).
 */
export function PaperPalLogo({ className }: { className?: string }) {
  const gradId = useId();
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={cn("size-6 shrink-0", className)}
    >
      <defs>
        <linearGradient id={gradId} x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4865E8" />
          <stop offset="100%" stopColor="#3451C7" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="7.5" fill={`url(#${gradId})`} />
      <rect x="0.5" y="0.5" width="31" height="31" rx="7" stroke="#FFFFFF" strokeOpacity="0.16" />
      <path
        d="M5.5 9.8C5.5 8.9 6.3 8.2 7.2 8.4C10.5 8.9 13.4 9.8 15.1 11.1V23.8C13.4 22.6 10.5 21.8 7 21.4C6.1 21.3 5.5 20.6 5.5 19.7V9.8Z"
        fill="#FFFFFF"
      />
      <path
        d="M26.5 9.8C26.5 8.9 25.7 8.2 24.8 8.4C21.5 8.9 18.6 9.8 16.9 11.1V23.8C18.6 22.6 21.5 21.8 25 21.4C25.9 21.3 26.5 20.6 26.5 19.7V9.8Z"
        fill="#FFFFFF"
        fillOpacity="0.93"
      />
      <path
        d="M20.2 7.4H23C23.4 7.4 23.7 7.7 23.7 8.1V17.1L21.6 15.4L19.5 17.1V8.1C19.5 7.7 19.8 7.4 20.2 7.4Z"
        fill="#FFD54F"
      />
    </svg>
  );
}
