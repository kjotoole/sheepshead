export interface FocusableTabElement {
  focus: () => void;
}

export interface TabContainerElement {
  querySelectorAll?: (selector: string) => ArrayLike<FocusableTabElement>;
}

export interface KeyLikeEvent {
  key?: string;
  keyCode?: number;
  isComposing?: boolean;
  preventDefault?: () => void;
  stopPropagation?: () => void;
  currentTarget?: unknown;
  nativeEvent?: {
    isComposing?: boolean;
    keyCode?: number;
  };
}

/**
 * Returns true if the keyboard event occurred during an active IME composition session.
 */
export function isImeComposingEvent(e: KeyLikeEvent): boolean {
  const native = e.nativeEvent;
  return Boolean(
    e.isComposing ||
      native?.isComposing ||
      e.keyCode === 229 ||
      native?.keyCode === 229,
  );
}

/**
 * Creates a WAI-ARIA tablist `onKeyDown` handler for web supporting
 * ArrowRight, ArrowLeft, Home, and End with roving focus.
 */
export function createTabListKeyDownHandler<T extends string>(
  tabs: readonly T[],
  activeKey: T,
  onSelect: (key: T) => void,
): (e: KeyLikeEvent) => void {
  return (e) => {
    if (isImeComposingEvent(e)) return;
    if (tabs.length === 0) return;

    const currentIndex = tabs.indexOf(activeKey);
    let nextIndex: number;

    switch (e.key) {
      case 'ArrowRight':
        nextIndex = currentIndex >= 0 ? (currentIndex + 1) % tabs.length : 0;
        break;
      case 'ArrowLeft':
        nextIndex = currentIndex >= 0 ? (currentIndex - 1 + tabs.length) % tabs.length : tabs.length - 1;
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = tabs.length - 1;
        break;
      default:
        return;
    }

    e.preventDefault?.();
    const nextKey = tabs[nextIndex];
    onSelect(nextKey);

    const container = e.currentTarget as TabContainerElement | null | undefined;
    if (container && typeof container.querySelectorAll === 'function') {
      const tabEls = container.querySelectorAll('[role="tab"]');
      tabEls[nextIndex]?.focus();
    }
  };
}
