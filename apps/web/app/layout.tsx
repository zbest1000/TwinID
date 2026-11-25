import './globals.css';
import type { Metadata, Viewport } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { THEME_SCRIPT } from '../lib/theme-script';
import { ToastProvider } from '../components/ui/toast';

const TITLE = 'TwinID — See and control your online footprint';
const DESCRIPTION =
  'TwinID builds a confirmed inventory of your public online footprint, scores what matters, and guides removal with evidence and verification.';
const SHARE_DESCRIPTION =
  'See where your details show up online, decide what is really you, and request removals you approve, with evidence of what changed.';

export const metadata: Metadata = {
  // Absolute base for Open Graph / Twitter image URLs. Set NEXT_PUBLIC_SITE_URL in production.
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'),
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    type: 'website',
    siteName: 'TwinID',
    title: 'TwinID — Meet your digital twin',
    description: SHARE_DESCRIPTION,
    url: '/',
    images: [
      {
        url: '/twin/og.jpg',
        width: 1200,
        height: 630,
        type: 'image/jpeg',
        alt: 'A portrait whose far side becomes a glowing data mesh: the digital twin the internet pieces together from scattered data.',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'TwinID — Meet your digital twin',
    description: SHARE_DESCRIPTION,
    images: ['/twin/og.jpg'],
  },
};

/*
 * Motion gate for the marketing artwork: set before first paint, and only when the
 * visitor has not asked for reduced motion. The landing hero's entrance sequence runs
 * only under html[data-motion], so without JS (or with reduced motion) the hero is
 * simply the finished frame, and with JS there is never a flash of it first.
 */
const MOTION_SCRIPT = `(function(){try{if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)document.documentElement.setAttribute('data-motion','')}catch(e){}})();`;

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
        <script dangerouslySetInnerHTML={{ __html: MOTION_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
