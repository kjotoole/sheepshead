import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Modal, Platform, type ModalProps } from 'react-native';
import { isImeComposingEvent } from '../../utils/webA11y';

export interface AppModalProps extends ModalProps {
  /** Required accessible dialog name applied to `[role="dialog"]` on web and `accessibilityLabel` natively. */
  title: string;
}

let openModalCount = 0;

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [role="button"]:not([aria-disabled="true"]), [role="tab"]:not([aria-disabled="true"]), [tabindex]:not([tabindex="-1"])';

function getActiveDialogs(): HTMLElement[] {
  if (typeof document === 'undefined') return [];
  return Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
}

function resolveFocusableTrigger(el: Element | null): HTMLElement | null {
  if (!el || el.closest('[role="dialog"]')) return null;
  if (el instanceof HTMLElement) return el;
  return el.closest<HTMLElement>(
    'button, [role="button"], [tabindex], a[href], input, select, textarea',
  );
}

/**
 * Accessible cross-platform modal wrapper around React Native `<Modal>`.
 * On web:
 * - Disables RNW's 250ms fade delay so `role="dialog"` and focus trap mount immediately.
 * - Marks `#root` as `inert` (ref-counted) while any modal is open.
 * - Applies `aria-label={title}` onto the `[role="dialog"]` portal node.
 * - Moves focus into the dialog on open and restores focus on close.
 * - Handles `Escape` reliably (ignoring IME composition).
 */
export function AppModal({
  title,
  visible,
  animationType = 'fade',
  onRequestClose,
  accessibilityLabel,
  children,
  ...rest
}: AppModalProps) {
  const onRequestCloseRef = useRef(onRequestClose);
  const [initialFocused] = useState<HTMLElement | null>(() => {
    if (Platform.OS !== 'web' || !visible || typeof document === 'undefined') {
      return null;
    }
    return resolveFocusableTrigger(document.activeElement);
  });
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    onRequestCloseRef.current = onRequestClose;
  }, [onRequestClose]);

  const effectiveLabel = accessibilityLabel ?? title;

  useLayoutEffect(() => {
    if (Platform.OS !== 'web' || !visible || typeof document === 'undefined') {
      return;
    }
    previouslyFocusedRef.current =
      initialFocused ?? resolveFocusableTrigger(document.activeElement);
  }, [visible, initialFocused]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !visible || typeof document === 'undefined') {
      return;
    }

    const previouslyFocused =
      previouslyFocusedRef.current ??
      initialFocused ??
      resolveFocusableTrigger(document.activeElement);
    previouslyFocusedRef.current = previouslyFocused;

    openModalCount += 1;
    const root = document.getElementById('root');
    if (root) {
      (root as HTMLElement & { inert?: boolean }).inert = true;
    }

    let cancelled = false;
    let labeledDialog: HTMLElement | null = null;
    let rafId = 0;
    let attempts = 0;
    const prevAriaLabel = new Map<HTMLElement, string | null>();
    const prevDialogStyles = new Map<
      HTMLElement,
      { overscrollBehavior: string; overflow: string }
    >();

    const attachDialogAttributes = () => {
      if (cancelled) return;
      const dialogs = getActiveDialogs();
      const targetDialog = dialogs[dialogs.length - 1] ?? null;
      if (!targetDialog) {
        attempts += 1;
        if (attempts < 10) {
          rafId = requestAnimationFrame(attachDialogAttributes);
        }
        return;
      }

      labeledDialog = targetDialog;
      prevAriaLabel.set(targetDialog, targetDialog.getAttribute('aria-label'));
      prevDialogStyles.set(targetDialog, {
        overscrollBehavior: targetDialog.style.overscrollBehavior,
        overflow: targetDialog.style.overflow,
      });
      targetDialog.setAttribute('aria-label', effectiveLabel);
      targetDialog.setAttribute('aria-modal', 'true');
      targetDialog.style.overscrollBehavior = 'contain';
      targetDialog.style.overflow = 'hidden';

      if (!targetDialog.contains(document.activeElement)) {
        const firstFocusable = targetDialog.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
        if (firstFocusable) {
          firstFocusable.focus({ preventScroll: true });
        } else {
          if (!targetDialog.hasAttribute('tabindex')) {
            targetDialog.setAttribute('tabindex', '-1');
          }
          targetDialog.focus({ preventScroll: true });
        }
      }
    };

    rafId = requestAnimationFrame(attachDialogAttributes);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isImeComposingEvent(e)) return;
      if (e.key === 'Escape' && onRequestCloseRef.current) {
        const dialogs = getActiveDialogs();
        if (dialogs.length === 0 || dialogs[dialogs.length - 1] === labeledDialog) {
          e.stopPropagation();
          onRequestCloseRef.current({ nativeEvent: {} } as never);
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      document.removeEventListener('keydown', handleKeyDown);

      if (labeledDialog && prevAriaLabel.has(labeledDialog)) {
        const old = prevAriaLabel.get(labeledDialog);
        if (old === null || old === undefined) {
          labeledDialog.removeAttribute('aria-label');
        } else {
          labeledDialog.setAttribute('aria-label', old);
        }
      }
      if (labeledDialog && prevDialogStyles.has(labeledDialog)) {
        const oldStyles = prevDialogStyles.get(labeledDialog)!;
        labeledDialog.style.overscrollBehavior = oldStyles.overscrollBehavior;
        labeledDialog.style.overflow = oldStyles.overflow;
      }

      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
        const r = document.getElementById('root');
        if (r) {
          (r as HTMLElement & { inert?: boolean }).inert = false;
        }
      }

      const targetToRestore = previouslyFocusedRef.current ?? previouslyFocused;
      previouslyFocusedRef.current = null;
      if (targetToRestore && targetToRestore.isConnected) {
        if (openModalCount === 0) {
          targetToRestore.focus({ preventScroll: true });
        }
        requestAnimationFrame(() => {
          if (
            targetToRestore.isConnected &&
            openModalCount === 0 &&
            document.activeElement !== targetToRestore
          ) {
            targetToRestore.focus({ preventScroll: true });
          }
        });
      }
    };
  }, [visible, effectiveLabel, initialFocused]);

  return (
    <Modal
      {...rest}
      visible={visible}
      animationType={Platform.OS === 'web' ? 'none' : animationType}
      accessibilityLabel={effectiveLabel}
      onRequestClose={onRequestClose}
    >
      {children}
    </Modal>
  );
}
