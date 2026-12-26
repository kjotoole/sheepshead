import { Platform, Share } from 'react-native';
import { formatRoomCodeDisplay } from '../engine/online';

/**
 * Copies text to the clipboard using web Clipboard API (with execCommand fallback).
 * Returns true on success so callers can show crisp "Copied! ✓" confirmation.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let textarea: HTMLTextAreaElement | null = null;
    try {
      textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.setAttribute('aria-hidden', 'true');
      textarea.tabIndex = -1;
      textarea.style.position = 'fixed';
      textarea.style.top = '0';
      textarea.style.left = '0';
      textarea.style.width = '1px';
      textarea.style.height = '1px';
      textarea.style.opacity = '0';
      textarea.style.pointerEvents = 'none';
      document.body.appendChild(textarea);
      textarea.select();
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      textarea?.remove();
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    }
  }
  return false;
}

/**
 * Shares an online Sheepshead table invite link via native share sheet (or Web Share API / clipboard).
 */
export async function shareRoomInvite(params: {
  roomCode: string;
  inviteUrl: string;
  playerCount: number;
  partnerLabel: string;
}): Promise<'shared' | 'copied' | 'cancelled'> {
  const displayCode = formatRoomCodeDisplay(params.roomCode);
  const message = `Join my ${params.playerCount}-player ${params.partnerLabel} table on The Sheepshead Fold! Room ${displayCode}\n${params.inviteUrl}`;

  if (Platform.OS === 'web') {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    if (nav && typeof nav.share === 'function') {
      try {
        await nav.share({
          title: 'The Sheepshead Fold — Table Invite',
          text: `Join my ${params.playerCount}-player ${params.partnerLabel} table! Room ${displayCode}`,
          url: params.inviteUrl,
        });
        return 'shared';
      } catch {
        // User cancelled or share unsupported in context; fall back to copy
      }
    }
    const copied = await copyTextToClipboard(params.inviteUrl);
    return copied ? 'copied' : 'cancelled';
  }

  try {
    const res = await Share.share({
      title: 'The Sheepshead Fold — Table Invite',
      message,
      url: params.inviteUrl,
    });
    return res.action === Share.dismissedAction ? 'cancelled' : 'shared';
  } catch {
    return 'cancelled';
  }
}
