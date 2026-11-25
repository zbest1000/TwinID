import './globals.css';
import type { Metadata, Viewport } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { THEME_SCRIPT } from '../lib/theme-script';
import { ToastProvider } from '../components/ui/toast';

export const metadata: Metadata = {
  title: 'TwinID — See and control your online footprint',
  description:
    'TwinID builds a confirmed inventory of your public online footprint, scores what matters, and guides removal with evidence and verification.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#0b0d0e' },
    { media: '(prefers-color-scheme: light)', color: '#f6f7f7' },
  ],
};

// Geist Sans + Geist Mono are self-hosted via `next/font` (the `geist` package bundles
// the woff2), so nothing is fetched from a CDN — required by the CSP in next.config.js.
// They expose --font-geist-sans / --font-geist-mono, which globals.css maps to
// --font-sans / --font-mono.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: THEME_SCRIPT sets data-theme before React hydrates.
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
