"use client";

import { type RefObject, useEffect, useRef } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

function isFocusableVisible(el: HTMLElement): boolean {
  if (
    el.hasAttribute("disabled") ||
    el.getAttribute("aria-hidden") === "true" ||
    el.closest("[aria-hidden='true']") !== null
  ) {
    return false;
  }
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") {
    return false;
  }
  return el.getClientRects().length > 0;
}

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  ).filter(isFocusableVisible);
}

export interface UseFocusTrapOptions {
  isOpen: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
  shouldRestoreFocus?: () => boolean;
}

/**
 * Traps Tab / Shift+Tab keyboard focus inside an active modal or overlay drawer,
 * handles Escape dismissal, supports zero-focusable-element fallback, and restores
 * focus to the invoking trigger element without stealing focus across route changes.
 */
export function useFocusTrap({
  isOpen,
  containerRef,
  onClose,
  initialFocusRef,
  shouldRestoreFocus,
}: UseFocusTrapOptions): void {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const shouldRestoreRef = useRef(shouldRestoreFocus);

  onCloseRef.current = onClose;
  shouldRestoreRef.current = shouldRestoreFocus;

  useEffect(() => {
    if (!isOpen) return;

    const container = containerRef.current;
    if (!container) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement &&
      !container.contains(document.activeElement)
        ? document.activeElement
        : null;

    const preferred = initialFocusRef?.current;
    const focusables = getFocusableElements(container);
    if (preferred && isFocusableVisible(preferred)) {
      preferred.focus();
    } else if (focusables.length > 0) {
      focusables[0]!.focus();
    } else {
      container.focus();
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (!containerRef.current) return;

      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }

      if (e.key !== "Tab") return;

      const currentFocusables = getFocusableElements(containerRef.current);
      if (currentFocusables.length === 0) {
        e.preventDefault();
        containerRef.current.focus();
        return;
      }

      const first = currentFocusables[0]!;
      const last = currentFocusables[currentFocusables.length - 1]!;
      const active = document.activeElement;

      if (e.shiftKey) {
        if (active === first || !containerRef.current.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !containerRef.current.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      const allowRestore = shouldRestoreRef.current
        ? shouldRestoreRef.current()
        : true;
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (allowRestore && previous && previous.isConnected) {
        previous.focus();
      }
    };
  }, [isOpen, containerRef, initialFocusRef]);
}
