import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight } from 'lucide-react';
import { WEB_URL } from '../../shared/config';
import type { AIConversationSource } from '../../shared/types/api';

interface CitationChipProps {
  source: AIConversationSource;
  savedDocId: number | null;
  ownedArticleId: number | null;
}

interface PopoverCoords {
  left: number;
  top: number;
  placement: 'top' | 'bottom';
  width: number;
}

function computePopoverCoords(anchor: HTMLElement | null): PopoverCoords {
  const viewportWidth = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 360;
  const width = Math.min(288, Math.max(200, viewportWidth - 24));
  if (!anchor || typeof anchor.getBoundingClientRect !== 'function') {
    return { left: 12, top: 80, placement: 'bottom', width };
  }
  const rect = anchor.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const left = Math.max(12, Math.min(centerX - width / 2, viewportWidth - width - 12));
  const placeAbove = rect.top > 180;
  return {
    left,
    top: placeAbove ? rect.top - 8 : rect.bottom + 8,
    placement: placeAbove ? 'top' : 'bottom',
    width,
  };
}

/**
 * Inline `[n]` citation chip for AI answers in the Chrome extension Side Panel.
 *
 * - Hover / focus previews the retrieved passage in a viewport-clamped floating card.
 * - For saved PDFs with a page number, clicking opens `/doc/:id?page=N` directly.
 * - For saved articles (no page number), clicking pins/toggles the excerpt popover.
 */
export function CitationChip({ source, savedDocId, ownedArticleId }: CitationChipProps) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  const open = hovered || pinned;
  const canOpenPdfPage = savedDocId !== null && source.page != null;

  const updateCoords = useCallback(() => {
    setCoords(computePopoverCoords(buttonRef.current));
  }, []);

  useEffect(() => {
    if (!open) return;
    updateCoords();
  }, [open, updateCoords]);

  useEffect(() => {
    if (!pinned) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        !buttonRef.current?.contains(target) &&
        !cardRef.current?.contains(target)
      ) {
        setPinned(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPinned(false);
        setHovered(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [pinned]);

  const handleClick = () => {
    if (canOpenPdfPage) {
      void chrome.tabs.create({ url: `${WEB_URL}/doc/${savedDocId}?page=${source.page}` });
      return;
    }
    setPinned((prev) => !prev);
  };

  const ariaLabel =
    source.page != null
      ? `Source ${source.index}, page ${source.page}`
      : `Source ${source.index}`;

  const popover =
    open && coords && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={cardRef}
            role={pinned ? 'dialog' : 'tooltip'}
            data-testid="citation-card"
            style={{
              position: 'fixed',
              left: `${coords.left}px`,
              top: `${coords.top}px`,
              width: `${coords.width}px`,
              transform: coords.placement === 'top' ? 'translateY(-100%)' : undefined,
            }}
            className="z-50 space-y-1.5 rounded-lg border border-border bg-popover p-2.5 text-left text-popover-foreground shadow-md"
          >
            <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-muted-foreground">
              <span>
                {source.page != null
                  ? `Source ${source.index} · Page ${source.page}`
                  : `Source ${source.index}`}
              </span>
              {canOpenPdfPage ? (
                <span className="inline-flex items-center gap-0.5 text-primary">
                  <span>Open p. {source.page}</span>
                  <ArrowUpRight className="size-3" aria-hidden="true" />
                </span>
              ) : pinned && ownedArticleId !== null ? (
                <button
                  type="button"
                  onClick={() =>
                    void chrome.tabs.create({ url: `${WEB_URL}/article/${ownedArticleId}` })
                  }
                  className="inline-flex items-center gap-0.5 text-primary hover:underline"
                >
                  <span>Open in Reader</span>
                  <ArrowUpRight className="size-3" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <p className="line-clamp-6 text-[11.5px] leading-relaxed text-foreground">
              “{source.text}”
            </p>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-citation={source.index}
        aria-label={ariaLabel}
        aria-expanded={canOpenPdfPage ? undefined : open}
        onMouseEnter={() => {
          updateCoords();
          setHovered(true);
        }}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => {
          updateCoords();
          setHovered(true);
        }}
        onBlur={() => setHovered(false)}
        onClick={handleClick}
        className="pp-citation mx-px inline-flex h-[1.15rem] min-w-[1.15rem] translate-y-[-0.1em] items-center justify-center rounded-full bg-primary/12 px-1 align-middle text-[10.5px] leading-none font-semibold text-primary tabular-nums transition-colors hover:bg-primary hover:text-primary-foreground focus-visible:bg-primary focus-visible:text-primary-foreground"
      >
        {source.index}
      </button>
      {popover}
    </>
  );
}
