export const colorTokens = {
  // Required global design tokens
  brandPrimary: '#1E40AF',
  success: '#10B981',
  warning: '#F59E0B',
  danger: '#EF4444',
  surfaceBase: '#F8FAFC',
  surfaceBg: '#F8FAFC',
  panelSurface: '#FFFFFF',
  navSurface: '#0F172A',
  textPrimary: '#0F172A',
  borderDefault: '#E2E8F0',

  // Backward-compatible aliases used across existing screens
  borderSubtle: '#E2E8F0',
  textMuted: '#64748B',
  textDim: '#94A3B8',
} as const;

export const typographyTokens = {
  displayTotal: 24,
  sectionHeading: 18,
  heading: 18,
  body: 14,
  meta: 12,
} as const;

export const spacingTokens = {
  xs: 8,
  sm: 16,
  md: 24,
  lg: 32,
  xl: 40,
} as const;

export const touchTokens = {
  minTarget: 44,
  tabIcon: 48,
} as const;
