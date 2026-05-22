import { useWindowDimensions } from 'react-native';

// ─── Breakpoints ──────────────────────────────────────────────────────────────
export const BREAKPOINTS = {
  mobile: 0,
  largeMobile: 480,  // large phones / landscape phones
  tablet: 768,
  desktop: 1200,
} as const;

export type Breakpoint = 'mobile' | 'largeMobile' | 'tablet' | 'desktop';

// ─── Hook ─────────────────────────────────────────────────────────────────────
export function useResponsive() {
  const { width, height } = useWindowDimensions();

  const isLandscape = width > height;

  const breakpoint: Breakpoint =
    width >= BREAKPOINTS.desktop ? 'desktop'
    : width >= BREAKPOINTS.tablet ? 'tablet'
    : width >= BREAKPOINTS.largeMobile ? 'largeMobile'
    : 'mobile';

  const isPhone    = breakpoint === 'mobile' || breakpoint === 'largeMobile';
  const isTablet   = breakpoint === 'tablet' || breakpoint === 'desktop';
  const isDesktop  = breakpoint === 'desktop';

  // ── Spacing helpers ──────────────────────────────────────────────────────
  const containerPadding =
    isDesktop ? 48 : isTablet ? 32 : 16;

  const cardPadding =
    isDesktop ? 32 : isTablet ? 24 : 16;

  // ── Column count helpers ────────────────────────────────────────────────
  /** Number of columns for a standard card grid */
  const gridColumns =
    isDesktop ? 4 : isTablet ? 2 : isLandscape && breakpoint === 'largeMobile' ? 2 : 1;

  /** Number of columns for a form layout */
  const formColumns =
    isTablet ? 2 : 1;

  // ── Modal max-width ──────────────────────────────────────────────────────
  const modalMaxWidth =
    isDesktop ? 640 : isTablet ? 560 : undefined;

  return {
    width,
    height,
    breakpoint,
    isLandscape,
    isPhone,
    isTablet,
    isDesktop,
    containerPadding,
    cardPadding,
    gridColumns,
    formColumns,
    modalMaxWidth,
  };
}

// ─── Static helpers (for StyleSheet.create outside component) ─────────────────
export function getModalStyle(screenWidth: number) {
  const isTablet = screenWidth >= BREAKPOINTS.tablet;
  const isDesktop = screenWidth >= BREAKPOINTS.desktop;
  const maxWidth = isDesktop ? 640 : isTablet ? 560 : undefined;
  return maxWidth
    ? { width: '100%' as const, maxWidth, alignSelf: 'center' as const }
    : { width: '100%' as const };
}
