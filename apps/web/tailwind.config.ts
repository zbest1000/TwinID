import type { Config } from 'tailwindcss';

/**
 * Tokens are CSS variables (app/globals.css) — the single source of truth, themed
 * via <html data-theme>. See DESIGN.md for when to use what.
 */
const v = (name: string) => `hsl(var(--${name}) / <alpha-value>)`;
const pair = (name: string) => ({ DEFAULT: v(name), soft: v(`${name}-soft`) });

export default {
  // `dark:` follows the resolved theme the no-flash script writes to <html data-theme>.
  darkMode: ['selector', '[data-theme="dark"]'],
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        background: v('background'),
        surface: { 1: v('surface-1'), 2: v('surface-2'), 3: v('surface-3') },
        foreground: v('foreground'),
        subtle: { foreground: v('subtle-foreground') },
        border: v('border'),
        control: v('control'),
        ring: v('ring'),
        overlay: v('overlay'),
        primary: { DEFAULT: v('primary'), foreground: v('primary-foreground'), soft: v('primary-soft') },
        // Severity — data only, always with a glyph + word (use <SeverityBadge>).
        critical: pair('critical'),
        high: pair('high'),
        medium: pair('medium'),
        low: pair('low'),
        resolved: pair('resolved'),
        // Backward-compatible aliases.
        muted: { DEFAULT: v('muted'), foreground: v('muted-foreground') },
        card: { DEFAULT: v('card'), foreground: v('card-foreground') },
        input: v('input'),
        secondary: { DEFAULT: v('secondary'), foreground: v('secondary-foreground') },
        destructive: { DEFAULT: v('destructive'), foreground: v('destructive-foreground') },
        danger: { DEFAULT: v('danger'), foreground: v('destructive-foreground') },
        success: { DEFAULT: v('success'), foreground: v('success-foreground') },
        warning: { DEFAULT: v('warning'), foreground: v('warning-foreground') },
      },
      // 6 controls / 10 cards / 14 dialogs / full for pills only.
      borderRadius: {
        sm: '4px',
        md: '6px',
        lg: '10px',
        xl: '14px',
      },
      fontFamily: {
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },
      // Type scale: 12/16, 13/20, 14/20 (body), 16/24, 20/28, 28/34, 44/48 (score only).
      // text-xs / text-sm / text-base / text-xl are Tailwind's defaults and already on scale.
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '1rem' }], // overline labels only
        '13': ['0.8125rem', { lineHeight: '1.25rem' }],
        title: ['1.25rem', { lineHeight: '1.75rem', letterSpacing: '-0.015em' }],
        display: ['1.75rem', { lineHeight: '2.125rem', letterSpacing: '-0.02em' }],
        score: ['2.75rem', { lineHeight: '3rem', letterSpacing: '-0.03em' }],
      },
      boxShadow: {
        sm: 'var(--shadow-sm)',
        md: 'var(--shadow-md)',
        lg: 'var(--shadow-lg)',
        overlay: 'var(--shadow-lg)',
      },
      transitionTimingFunction: {
        out: 'cubic-bezier(0.23, 1, 0.32, 1)',
        drawer: 'cubic-bezier(0.32, 0.72, 0, 1)',
      },
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'pop-in': { from: { opacity: '0', transform: 'translateY(4px) scale(0.98)' }, to: { opacity: '1', transform: 'none' } },
        'slide-in-right': { from: { transform: 'translateX(100%)' }, to: { transform: 'none' } },
        'slide-in-left': { from: { transform: 'translateX(-100%)' }, to: { transform: 'none' } },
        'slide-in-up': { from: { transform: 'translateY(100%)' }, to: { transform: 'none' } },
        'toast-in': { from: { opacity: '0', transform: 'translateY(8px)' }, to: { opacity: '1', transform: 'none' } },
      },
      animation: {
        'fade-in': 'fade-in 150ms cubic-bezier(0.23, 1, 0.32, 1) both',
        'pop-in': 'pop-in 150ms cubic-bezier(0.23, 1, 0.32, 1) both',
        'slide-in-right': 'slide-in-right 250ms cubic-bezier(0.32, 0.72, 0, 1) both',
        'slide-in-left': 'slide-in-left 250ms cubic-bezier(0.32, 0.72, 0, 1) both',
        'slide-in-up': 'slide-in-up 250ms cubic-bezier(0.32, 0.72, 0, 1) both',
        'toast-in': 'toast-in 200ms cubic-bezier(0.23, 1, 0.32, 1) both',
      },
    },
  },
  plugins: [],
} satisfies Config;
