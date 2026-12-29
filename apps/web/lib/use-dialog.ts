'use client';

import { useEffect, useRef } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0,
  );
}

// Open dialogs, oldest first. Only the top-most one reacts to Escape / Tab, so a
// ConfirmDialog opened from a Drawer closes first.
const stack: object[] = [];

/**
 * Modal-dialog behaviour shared by Drawer, ConfirmDialog, the command palette and
 * the mobile nav: moves focus in on open, traps Tab, closes on Escape, locks page
 * scroll and returns focus to whatever was focused before (WCAG 2.1.2 / 2.4.3).
 *
 * Attach the returned ref to the dialog container (give it tabIndex={-1}).
 * To choose the first focused element, mark it with `data-autofocus`.
 */
export function useDialog<T extends HTMLElement = HTMLDivElement>(
  open: boolean,
  onClose: () => void,
  opts: { lockScroll?: boolean; closeOnEscape?: boolean } = {},
) {
  const ref = useRef<T>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const { lockScroll = true, closeOnEscape = true } = opts;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;

    const focusInitial = () => {
      const root = ref.current;
      const initial =
        root?.querySelector<HTMLElement>('[data-autofocus]') ?? (root ? focusables(root)[0] : null) ?? root;
      initial?.focus({ preventScroll: true });
      return Boolean(root);
    };
    // The container can attach a frame late (e.g. behind a Portal); try again once.
    let raf = 0;
    if (!focusInitial()) raf = requestAnimationFrame(focusInitial);

    const token = {};
    stack.push(token);

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== token) return;
      if (e.key === 'Escape' && closeOnEscape) {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      const root = ref.current;
      if (e.key !== 'Tab' || !root) return;
      const items = focusables(root);
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) {
        e.preventDefault();
        return;
      }
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === root || !root.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !root.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);

    const prevOverflow = document.body.style.overflow;
    if (lockScroll) document.body.style.overflow = 'hidden';

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey, true);
      const i = stack.indexOf(token);
      if (i >= 0) stack.splice(i, 1);
      if (lockScroll) document.body.style.overflow = prevOverflow;
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, [open, lockScroll, closeOnEscape]);

  return ref;
}
