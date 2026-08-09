import clsx, { type ClassValue } from 'clsx';

/** Tailwind class combiner. (No tailwind-merge dep; we avoid conflicting classes.) */
export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}
