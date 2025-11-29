import { useState, useEffect } from 'react';

/**
 * Custom hook for detecting mobile devices and orientation
 * Breakpoint: 768px (Bootstrap md) - matches mobile responsive CSS
 *
 * @returns Object with mobile detection and orientation state
 */
export function useMobile() {
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>(
    window.innerWidth > window.innerHeight ? 'landscape' : 'portrait'
  );

  useEffect(() => {
    const handleResize = () => {
      const width = window.innerWidth;
      const height = window.innerHeight;

      setIsMobile(width < 768);
      setOrientation(width > height ? 'landscape' : 'portrait');
    };

    // Listen for both resize and orientationchange events
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, []);

  return {
    isMobile,
    isDesktop: !isMobile,
    orientation,
    isPortrait: orientation === 'portrait',
    isLandscape: orientation === 'landscape',
  };
}
