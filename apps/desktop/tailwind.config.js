/** @type {import('tailwindcss').Config} */

// AutoStock "parts-counter ledger" palette.
// Concrete-grey neutrals (deliberately not cream), ink for primary actions, one amber signal colour.
// The neutral scale replaces Tailwind's cool greys everywhere (gray/slate/zinc/stone/neutral)
// so every screen reads as one system.
const paper = {
  50: '#FAFAF8',
  100: '#F2F1EE',
  200: '#E4E2DD',
  300: '#CDCAC3',
  400: '#A3A09A',
  500: '#75726C',
  600: '#57544F',
  700: '#3D3B37',
  800: '#282724',
  900: '#151513',
  950: '#0A0A09',
}

const ink = {
  50: '#F0EFEC',
  100: '#E2E0DB',
  200: '#CBC8C1',
  300: '#A3A09A',
  400: '#3A3935',
  500: '#262522',
  600: '#151513',
  700: '#000000',
  800: '#000000',
  900: '#000000',
  950: '#000000',
}

const amber = {
  50: '#FDF5E6',
  100: '#FBE8C2',
  200: '#F6D08A',
  300: '#EFB451',
  400: '#E39A25',
  500: '#D97F06',
  600: '#B86A04',
  700: '#8F5207',
  800: '#6B3E0B',
  900: '#4A2C0A',
}

const red = {
  50: '#FBEFEC',
  100: '#F5D8D1',
  200: '#EBB2A5',
  300: '#DD8470',
  400: '#CB5A43',
  500: '#B23A24',
  600: '#97301D',
  700: '#7A2717',
  800: '#5C1E12',
  900: '#3F150D',
}

const green = {
  50: '#EDF4EC',
  100: '#D6E7D3',
  200: '#AFCFA9',
  300: '#80B278',
  400: '#56944D',
  500: '#3A7A33',
  600: '#2F6529',
  700: '#264F22',
  800: '#1D3B1A',
  900: '#142812',
}

export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        gray: paper,
        slate: paper,
        zinc: paper,
        stone: paper,
        neutral: paper,
        paper,
        ink,
        amber,
        yellow: amber,
        orange: amber,
        red,
        rose: red,
        green,
        emerald: green,
        blue: ink,
        sky: ink,
        indigo: ink,
        purple: ink,
        primary: ink,
        accent: amber,
        success: { ...green, DEFAULT: green[600] },
        danger: { ...red, DEFAULT: red[500] },
        warning: { ...amber, DEFAULT: amber[500] },
        surface: {
          base: '#F2F1EE',
          bg: '#F2F1EE',
          panel: '#FFFFFF',
          sunk: '#EAE9E5',
          nav: '#EAE9E5',
        },
        border: {
          DEFAULT: '#E1DFDA',
          strong: '#CBC8C1',
        },
        text: {
          primary: '#151513',
          muted: '#75726C',
        },
      },
      fontFamily: {
        display: ['"IBM Plex Sans Condensed"', '"IBM Plex Sans"', 'sans-serif'],
        sans: ['"IBM Plex Sans"', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'Consolas', 'monospace'],
      },
      borderRadius: {
        none: '0',
        sm: '2px',
        DEFAULT: '3px',
        md: '4px',
        lg: '5px',
        xl: '6px',
        '2xl': '8px',
        '3xl': '10px',
        full: '9999px',
      },
      boxShadow: {
        none: 'none',
        sm: 'none',
        DEFAULT: '0 1px 0 rgba(21,21,19,0.06)',
        md: '0 2px 8px rgba(21,21,19,0.08)',
        lg: '0 8px 24px rgba(21,21,19,0.12)',
        xl: '0 16px 40px rgba(21,21,19,0.16)',
        '2xl': '0 24px 56px rgba(21,21,19,0.20)',
        inner: 'inset 0 1px 2px rgba(21,21,19,0.06)',
      },
      fontSize: {
        '2xs': ['11px', '14px'],
      },
    },
  },
  plugins: [],
}
