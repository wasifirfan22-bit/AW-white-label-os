// Modal keyboard/focus behaviour shared by every true modal dialog
// (Bot Builder, Data fields, Choose an app, Dialer).
//
// Contract: while a modal is open, focus moves into it, Tab cycles
// inside it, Escape closes it through the SAME handler as its Cancel /
// Close button (so snapshot-restore cancel semantics are preserved —
// Escape never saves), and focus returns to the button that opened it.
// Non-modal surfaces (chat widget panel, Ava panel) deliberately do not
// use this: the page behind them stays usable.
//
// Initial focus lands on the modal's primary control when one is
// marked data-modal-initial-focus (Dialer number, app search — typing
// works at once), otherwise on its heading (tabIndex={-1}, so a screen
// reader announces the dialog title and a stray Enter cannot fire the
// first button, e.g. Bot Builder's Auto-Fill), otherwise on the first
// focusable element, and only then on the overlay itself.

import { useEffect, useRef } from 'react';

export const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Index Tab should move to inside a trap of `count` focusable items. */
export function nextTrapIndex(count: number, current: number, shiftKey: boolean): number {
  if (count <= 0) return -1;
  if (current < 0) return shiftKey ? count - 1 : 0;
  return shiftKey ? (current - 1 + count) % count : (current + 1) % count;
}

export interface InitialFocusCandidate {
  /** Marked data-modal-initial-focus: the modal's primary control. */
  marked: boolean;
  /** h1/h2 with tabIndex={-1}: announces the dialog title. */
  heading: boolean;
  /** Matches FOCUSABLE_SELECTOR (a normal Tab stop). */
  focusable: boolean;
  visible: boolean;
  disabled: boolean;
}

/**
 * Which candidate receives focus when the modal opens, or -1 for the
 * overlay itself. A marked primary control beats the heading (typing
 * modals), the heading beats the first Tab stop (a stray Enter must
 * not fire whatever button happens to be first), and hidden/disabled
 * candidates never win.
 */
export function pickInitialFocusIndex(candidates: InitialFocusCandidate[]): number {
  const usable = (c: InitialFocusCandidate) => c.visible && !c.disabled;
  const marked = candidates.findIndex((c) => c.marked && usable(c));
  if (marked !== -1) return marked;
  const heading = candidates.findIndex((c) => c.heading && usable(c));
  if (heading !== -1) return heading;
  return candidates.findIndex((c) => c.focusable && usable(c));
}

const INITIAL_FOCUS_SELECTOR =
  `[data-modal-initial-focus], h1[tabindex="-1"], h2[tabindex="-1"], ${FOCUSABLE_SELECTOR}`;

/**
 * Attach to the modal overlay element (which needs tabIndex={-1} as
 * the last-resort focus target). `onEscape` must be the modal's
 * Cancel / Close handler.
 */
export function useModalFocus<T extends HTMLElement>(open: boolean, onEscape: () => void) {
  const ref = useRef<T | null>(null);
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;

  useEffect(() => {
    if (!open) return;
    const container = ref.current;
    if (!container) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const candidates = Array.from(container.querySelectorAll<HTMLElement>(INITIAL_FOCUS_SELECTOR));
    const initial = candidates[pickInitialFocusIndex(candidates.map((el) => ({
      marked: el.hasAttribute('data-modal-initial-focus'),
      heading: el.tagName === 'H1' || el.tagName === 'H2',
      focusable: el.matches(FOCUSABLE_SELECTOR),
      visible: el.offsetParent !== null,
      disabled: (el as HTMLButtonElement).disabled === true,
    })))] ?? container;
    initial.focus({ preventScroll: true });
    // A prefilled text field (Dialer number, kept app search) should
    // take typed characters at the end, not prepend them. Only types
    // that support a selection range; anything else is left alone.
    if (initial instanceof HTMLInputElement
      && ['', 'text', 'tel', 'search', 'url', 'password'].includes(initial.type)) {
      try {
        const end = initial.value.length;
        initial.setSelectionRange(end, end);
      } catch { /* selection unsupported — focus alone is fine */ }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      // Escape that cancels an IME composition (Urdu/Chinese/Japanese
      // typing in Bot Builder fields) must not also close the modal
      // and discard the seller's edits. 229 = legacy IME keyCode.
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        escapeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
        .filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const current = items.indexOf(document.activeElement as HTMLElement);
      const next = nextTrapIndex(items.length, current, e.shiftKey);
      // Only intercept at the edges (or when focus escaped the modal);
      // natural Tab order inside the modal is left alone. Focus on the
      // heading (tabIndex -1, not a Tab stop) counts as escaped, so
      // Tab enters at the first control and Shift+Tab at the last.
      if (current === -1 || (e.shiftKey && current === 0) || (!e.shiftKey && current === items.length - 1)) {
        e.preventDefault();
        items[next]?.focus({ preventScroll: true });
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, [open]);

  return ref;
}
