import './globals.css';
import type { Metadata } from 'next';
import { GeistSans } from 'geist/font/sans';

export const metadata: Metadata = {
  title: 'TwinID — See and control your online footprint',
  description:
    'TwinID builds a confirmed inventory of your public online footprint, scores what matters, and guides removal with evidence and verification.',
};

// Geist Sans is self-hosted via `next/font` (the `geist` package bundles the woff2),
// so there is NO build-time Google-fonts fetch — safe on a network-restricted host.
// It exposes `--font-geist-sans`, which globals.css feeds into `--font-sans`.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={GeistSans.variable}>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
