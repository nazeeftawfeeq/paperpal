/**
 * Figma-style Comment pin for PDF `/Text` (`note`) annotations:
 * - replaces EmbedPDF's legacy yellow Acrobat sticky-note icon via `<AnnotationLayer renderers={...} />`;
 * - replaces the legacy hover ghost + crosshair with a matching teardrop pin cursor in `ToolSettings.tsx`;
 * - displays the author's initial (or reply count when threaded, or a muted checkmark when resolved),
 *   plus a top-right unread dot when collaborators have posted unread replies.
 */
import type { AnnotationRendererProps } from "@embedpdf/react/annotation";

import { cn } from "../../../lib/utils";
import { COMMENT_PIN_DEFAULT_COLOR, pinInkColor } from "./commentPinStyle";
import { useAnnotationRows } from "./useAnnotationSync";

function pinInitial(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  return trimmed ? trimmed[0].toUpperCase() : "";
}

export function CommentPinRenderer({ annotation, hovered, selected }: AnnotationRendererProps) {
  const sync = useAnnotationRows();
  const row = sync.rowFor(annotation);
  const rawColor = (row?.color ?? (annotation as { color?: string | null }).color ?? COMMENT_PIN_DEFAULT_COLOR).toUpperCase();
  const color = /^#[0-9A-F]{6}$/.test(rawColor) ? rawColor : COMMENT_PIN_DEFAULT_COLOR;
  const ink = pinInkColor(color);
  const resolved = !!row?.resolved_at;
  const replyCount = row?.comments?.length ?? 0;
  const unread = !!row && sync.unreadThreadIds.has(row.id);
  const initial = row
    ? pinInitial(row.user.first_name || row.user.username)
    : pinInitial(annotation.author);

  return (
    <div
      data-comment-pin={annotation.nm ?? ""}
      data-resolved={resolved ? "true" : "false"}
      className={cn(
        "tw:relative tw:flex tw:size-full tw:items-center tw:justify-center tw:transition-transform tw:duration-150",
        (hovered || selected) && "tw:scale-110",
        resolved && "tw:opacity-70",
      )}
    >
      <svg
        viewBox="0 0 28 28"
        className="tw:size-full tw:overflow-visible"
        style={{
          filter: selected
            ? "drop-shadow(0 0 0 1.5px var(--ring)) drop-shadow(0 2px 4px rgba(0,0,0,0.28))"
            : "drop-shadow(0 1px 2.5px rgba(0,0,0,0.26))",
        }}
        aria-hidden
      >
        <path
          d="M14 2C7.373 2 2 7.373 2 14v9.2A2.8 2.8 0 0 0 4.8 26H14c6.627 0 12-5.373 12-12S20.627 2 14 2Z"
          fill={color}
          stroke="#ffffff"
          strokeWidth="2.1"
          strokeLinejoin="round"
        />
        {resolved ? (
          <path
            d="M9.5 14.3l3 3 6.2-6.6"
            fill="none"
            stroke={ink}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : replyCount > 0 ? (
          <text
            x="14"
            y="14.6"
            textAnchor="middle"
            dominantBaseline="central"
            fill={ink}
            fontSize={replyCount > 9 ? "9.5" : "11"}
            fontWeight="700"
            fontFamily="Inter, system-ui, sans-serif"
          >
            {replyCount > 9 ? "9+" : replyCount}
          </text>
        ) : initial ? (
          <text
            x="14"
            y="14.6"
            textAnchor="middle"
            dominantBaseline="central"
            fill={ink}
            fontSize="11"
            fontWeight="700"
            fontFamily="Inter, system-ui, sans-serif"
          >
            {initial}
          </text>
        ) : (
          <g stroke={ink} strokeWidth="2" strokeLinecap="round">
            <line x1="9.5" y1="12" x2="18.5" y2="12" />
            <line x1="9.5" y1="16.2" x2="15.5" y2="16.2" />
          </g>
        )}
        {unread && (
          <circle
            cx="23.5"
            cy="4.5"
            r="3.8"
            fill="var(--primary)"
            stroke="#ffffff"
            strokeWidth="1.6"
          />
        )}
      </svg>
    </div>
  );
}
