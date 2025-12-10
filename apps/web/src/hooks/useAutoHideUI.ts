import { useState, useEffect, useRef } from 'react';
import { useOrientation } from './useOrientation';

/**
 * Hook for auto-hiding UI elements on scroll
 *
 * Behavior:
 * - Header: Only visible at very top (scrollY < 10), hidden otherwise
 * - Bottom nav: Shows on tap when hidden, auto-hides after 3s
 * - Landscape mode: UI stays hidden for maximum viewing area
 */
export function useAutoHideUI() {
  const { isLandscape } = useOrientation();
  const [isHeaderVisible, setIsHeaderVisible] = useState(true);
  const [isBottomNavVisible, setIsBottomNavVisible] = useState(true);
  const lastScrollY = useRef(0);
  const hideTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    // Find the PDF viewer's scroll container
    const getScrollContainer = () => {
      // The PDF viewer uses rpv-core__inner-pages as the scrollable container
      return document.querySelector('.rpv-core__inner-pages') as HTMLElement;
    };

    let scrollContainer: HTMLElement | null = null;
    let ticking = false;

    const handleScroll = () => {
      if (!ticking && scrollContainer) {
        window.requestAnimationFrame(() => {
          const currentScrollY = scrollContainer!.scrollTop;
          const scrollingDown = currentScrollY > lastScrollY.current && currentScrollY > 50;
          const scrollingUp = currentScrollY < lastScrollY.current;
          const atTop = currentScrollY < 10;

          // In landscape mode, keep UI hidden for maximum viewing area
          if (isLandscape) {
            setIsHeaderVisible(false);
            setIsBottomNavVisible(false);
            if (hideTimeoutRef.current) {
              clearTimeout(hideTimeoutRef.current);
              hideTimeoutRef.current = null;
            }
            lastScrollY.current = currentScrollY;
            ticking = false;
            return;
          }

          // Header: only visible at very top
          setIsHeaderVisible(atTop);

          // Bottom nav: hide when scrolling down, show when scrolling up
          if (scrollingDown) {
            setIsBottomNavVisible(false);
            if (hideTimeoutRef.current) {
              clearTimeout(hideTimeoutRef.current);
              hideTimeoutRef.current = null;
            }
          } else if (scrollingUp || atTop) {
            setIsBottomNavVisible(true);
            // Auto-hide after 3s if not at top
            if (!atTop) {
              if (hideTimeoutRef.current) {
                clearTimeout(hideTimeoutRef.current);
              }
              hideTimeoutRef.current = window.setTimeout(() => {
                if (scrollContainer && scrollContainer.scrollTop > 50) {
                  setIsBottomNavVisible(false);
                }
              }, 3000);
            }
          }

          lastScrollY.current = currentScrollY;
          ticking = false;
        });

        ticking = true;
      }
    };

    // Show bottom nav on tap anywhere when hidden
    const handleTap = () => {
      // Don't show UI in landscape mode - maximize viewing area
      if (isLandscape) return;

      const currentScrollY = scrollContainer?.scrollTop || 0;

      // Don't show header unless at top
      if (currentScrollY < 10) {
        setIsHeaderVisible(true);
      }

      // Show bottom nav on tap if hidden
      if (!isBottomNavVisible) {
        setIsBottomNavVisible(true);

        // Clear any existing timeout
        if (hideTimeoutRef.current) {
          clearTimeout(hideTimeoutRef.current);
        }

        // Auto-hide again after 3 seconds if not at top
        if (currentScrollY > 50) {
          hideTimeoutRef.current = window.setTimeout(() => {
            setIsBottomNavVisible(false);
          }, 3000);
        }
      }
    };

    // Wait for PDF viewer to be ready
    const initScrollListener = () => {
      scrollContainer = getScrollContainer();

      if (scrollContainer) {
        scrollContainer.addEventListener('scroll', handleScroll, { passive: true });
        document.addEventListener('touchstart', handleTap, { passive: true });
        document.addEventListener('click', handleTap);
      } else {
        // Retry after 500ms if container not found yet
        setTimeout(initScrollListener, 500);
      }
    };

    // Start initialization
    initScrollListener();

    return () => {
      if (scrollContainer) {
        scrollContainer.removeEventListener('scroll', handleScroll);
      }
      document.removeEventListener('touchstart', handleTap);
      document.removeEventListener('click', handleTap);

      if (hideTimeoutRef.current) {
        clearTimeout(hideTimeoutRef.current);
      }
    };
  }, [isBottomNavVisible, isLandscape]);

  // Also hide UI immediately when orientation changes to landscape
  useEffect(() => {
    if (isLandscape) {
      setIsHeaderVisible(false);
      setIsBottomNavVisible(false);
      if (hideTimeoutRef.current) {
        clearTimeout(hideTimeoutRef.current);
        hideTimeoutRef.current = null;
      }
    }
  }, [isLandscape]);

  return { isHeaderVisible, isBottomNavVisible };
}
