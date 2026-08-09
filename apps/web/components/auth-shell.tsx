import Link from 'next/link';
import { Brand } from './brand';
import { AnimatedBackdrop } from './animated-backdrop';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';

export function AuthShell({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="relative isolate flex min-h-screen flex-col items-center justify-center overflow-hidden px-6 py-12">
      <AnimatedBackdrop intensity="subtle" />
      <div className="w-full max-w-md">
        <div className="mb-6 flex justify-center">
          <Brand href="/" />
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="text-xl">{title}</CardTitle>
            {description && <CardDescription>{description}</CardDescription>}
          </CardHeader>
          <CardContent>{children}</CardContent>
        </Card>
        {footer && <div className="mt-4 text-center text-sm text-muted-foreground">{footer}</div>}
        <p className="mt-6 text-center text-xs text-muted-foreground">
          <Link href="/" className="hover:text-foreground">
            ← Back to home
          </Link>
        </p>
      </div>
    </div>
  );
}

/** Map an ApiError's `details` array into a field→message record. */
export function fieldErrors(details: unknown): Record<string, string> {
  if (!Array.isArray(details)) return {};
  const out: Record<string, string> = {};
  for (const d of details) {
    if (d && typeof d === 'object' && 'field' in d && 'message' in d) {
      out[String((d as { field: unknown }).field)] = String((d as { message: unknown }).message);
    }
  }
  return out;
}
