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
    isDesktop ? 28 : isTablet ? 20 : 14;

  // ── Column count helpers ────────────────────────────────────────────────
  /**
   * Stat/card grid columns.
   * - Phone portrait: 2
   * - Phone landscape: 2
   * - Tablet portrait: 2
   * - Tablet landscape (>= 1024 wide): 3
   * - Very wide / desktop (>= 1400): 4
   */
  const gridColumns =
    width >= 1400 ? 4
    : width >= 1024 && isLandscape ? 3
    : isTablet ? 2
    : 2;

  /**
   * Stat card flex-basis percentage based on column count.
   * Accounts for gap between cards so they don't overflow.
   * gap is typically 12–16px; we bake in a ~2% buffer.
   */
  const statCardWidth =
    gridColumns === 4 ? '22.5%'
    : gridColumns === 3 ? '31%'
    : '47%' as const;

  /** Number of columns for a form layout */
  const formColumns = isTablet ? 2 : 1;

  // ── Modal max-width ──────────────────────────────────────────────────────
  const modalMaxWidth =
    width >= 1400 ? 720
    : isDesktop ? 640
    : isTablet ? 560
    : undefined;

  // ── Container max-width (for scroll content) ─────────────────────────────
  /**
   * Cap content width on very large screens so text stays readable.
   * On tablets up to 1024px, use full width (no cap).
   * On larger tablets/desktops, cap at a fraction of screen width.
   */
  const contentMaxWidth =
    width >= 1600 ? Math.round(width * 0.85)
    : width >= 1200 ? Math.round(width * 0.90)
    : undefined; // no cap on phones or smaller tablets — use full width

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
    statCardWidth,
    formColumns,
    modalMaxWidth,
    contentMaxWidth,
  };
}

// ─── Static helper ────────────────────────────────────────────────────────────
export function getModalStyle(screenWidth: number) {
  const isTablet = screenWidth >= BREAKPOINTS.tablet;
  const isDesktop = screenWidth >= BREAKPOINTS.desktop;
  const maxWidth = screenWidth >= 1400 ? 720 : isDesktop ? 640 : isTablet ? 560 : undefined;
  return maxWidth
    ? { width: '100%' as const, maxWidth, alignSelf: 'center' as const }
    : { width: '100%' as const };
}
