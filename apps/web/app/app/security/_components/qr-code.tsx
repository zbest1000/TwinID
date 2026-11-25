'use client';

import { useMemo } from 'react';
import { encodeQr, qrPath } from './qr';

/**
 * QR code rendered locally as SVG (no network, no external service). Always dark
 * modules on a white plate with a 4-module quiet zone: inverted codes do not scan in
 * many authenticator apps, so this deliberately ignores the theme.
 */
export function QrCode({ value, size = 176, label }: { value: string; size?: number; label: string }) {
  const { d, n } = useMemo(() => {
    const m = encodeQr(value, 'M');
    return { d: qrPath(m, 4), n: m.length + 8 };
  }, [value]);
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${n} ${n}`}
      shapeRendering="crispEdges"
      className="block rounded-md"
    >
      <rect width={n} height={n} fill="#ffffff" />
      <path d={d} fill="#000000" />
    </svg>
  );
}
