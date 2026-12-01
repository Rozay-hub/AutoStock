// AutoStock "parts-counter ledger" tokens, shared with the desktop app.
// Concrete-grey neutrals (deliberately not cream), ink for primary actions, one amber signal colour.
export const colorTokens = {
  brandPrimary: '#151513', // ink: primary buttons, active states
  signal: '#D97F06', // amber: selection, attention, low stock
  signalSoft: '#FDF5E6',
  success: '#2F6529',
  warning: '#D97F06',
  danger: '#B23A24',
  surfaceBase: '#F2F1EE',
  surfaceBg: '#F2F1EE',
  panelSurface: '#FFFFFF',
  navSurface: '#151513',
  textPrimary: '#151513',
  borderDefault: '#E1DFDA',
  borderStrong: '#CBC8C1',

  // Backward-compatible aliases used across existing screens
  borderSubtle: '#E1DFDA',
  textMuted: '#75726C',
  textDim: '#A3A09A',
} as const;

export const typographyTokens = {
  displayTotal: 28,
  sectionHeading: 17,
  heading: 17,
  body: 15,
  meta: 12,
} as const;

// Money and counts line up in columns
export const numericText = { fontVariant: ['tabular-nums' as const] };

export const spacingTokens = {
  xs: 8,
  sm: 16,
  md: 24,
  lg: 32,
  xl: 40,
} as const;

export const radiusTokens = {
  sm: 3,
  md: 5,
  lg: 8,
} as const;

export const touchTokens = {
  minTarget: 44,
  tabIcon: 48,
} as const;
