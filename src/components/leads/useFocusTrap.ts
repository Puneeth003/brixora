"use client";

import { useEffect } from "react";

// Keyboard focus for the Leads drawer and popups (modal dialogs):
//   * on open, focus moves into the dialog (unless something inside already has it);
//   * Tab and Shift+Tab cycle inside it;
//   * on close, focus goes back to the control that opened it.
// Popovers and confirm dialogs that render outside the dialog (portals, <dialog>) keep
// their own focus: the trap only steps in when focus is in the page behind.

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest("[hidden]") && el.getClientRects().length > 0);
}

/** Another dialog (a popover, a confirm) that holds focus outside this one. */
function inOtherDialog(el: Element | null, root: HTMLElement) {
  const d = el?.closest("dialog, [role='dialog'], [role='alertdialog']");
  return Boolean(d && d !== root && !root.contains(d));
}

/**
 * Traps focus in `ref` while mounted. `returnTo` picks where focus goes on close (default:
 * whatever had focus when the dialog opened).
 */
export function useFocusTrap(ref: React.RefObject<HTMLElement | null>, opts: { returnTo?: () => HTMLElement | null | undefined } = {}) {
  const { returnTo } = opts;
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!root.contains(document.activeElement)) {
      if (!root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
      root.focus({ preventScroll: true });
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || e.defaultPrevented) return;
      const active = document.activeElement;
      if (inOtherDialog(active, root)) return;
      const list = focusables(root);
      if (!list.length) {
        e.preventDefault();
        root.focus({ preventScroll: true });
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      if (!root.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && (active === first || active === root)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      const target = returnTo?.() ?? opener;
      // Only when focus would otherwise be lost (still in the closing dialog, or on <body>).
      const active = document.activeElement;
      if (target && target.isConnected && (!active || active === document.body || root.contains(active))) {
        target.focus({ preventScroll: true });
      }
    };
    // Mount / unmount only: the dialog element is fixed for its lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
