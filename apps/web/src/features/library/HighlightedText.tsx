import { Fragment } from "react";
import type { HighlightRange } from "./libraryIndex";

export function HighlightedText({
  text,
  ranges,
}: {
  text: string;
  ranges?: readonly HighlightRange[];
}) {
  if (!ranges || ranges.length === 0 || !text) {
    return <>{text}</>;
  }

  const parts: Array<{ value: string; match: boolean; key: number }> = [];
  let cursor = 0;
  for (let i = 0; i < ranges.length; i += 1) {
    const [start, end] = ranges[i];
    if (start > cursor) {
      parts.push({ value: text.slice(cursor, start), match: false, key: cursor });
    }
    if (end > start) {
      parts.push({ value: text.slice(start, end), match: true, key: start });
    }
    cursor = Math.max(cursor, end);
  }
  if (cursor < text.length) {
    parts.push({ value: text.slice(cursor), match: false, key: cursor });
  }

  return (
    <>
      {parts.map((part) =>
        part.match ? (
          <mark
            key={`m-${part.key}`}
            className="rounded-xs bg-primary/15 text-foreground"
          >
            {part.value}
          </mark>
        ) : (
          <Fragment key={`t-${part.key}`}>{part.value}</Fragment>
        ),
      )}
    </>
  );
}
