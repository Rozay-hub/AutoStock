/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        primary: {
          50: '#eff6ff',
          100: '#dbeafe',
          200: '#bfdbfe',
          300: '#93c5fd',
          400: '#1E40AF',
          500: '#1E40AF',
          600: '#1E40AF',
          700: '#1e3a8a',
          800: '#1e3a8a',
          900: '#172554',
          950: '#0f172a',
        },
        success: {
          50: '#ecfdf5',
          500: '#10B981',
          600: '#059669',
        },
        danger: {
          50: '#fef2f2',
          500: '#EF4444',
          600: '#dc2626',
        },
        warning: {
          50: '#fffbeb',
          500: '#F59E0B',
          600: '#d97706',
        },
        surface: {
          base: '#F8FAFC',
          bg: '#F8FAFC',
          panel: '#FFFFFF',
          nav: '#0F172A',
        },
        border: {
          DEFAULT: '#E2E8F0',
        },
        text: {
          primary: '#0F172A',
        },
      },
      fontFamily: {
        sans: ['"Space Grotesk"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"SFMono-Regular"', 'ui-monospace', 'Menlo', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
}
