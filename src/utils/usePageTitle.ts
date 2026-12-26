import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Platform } from 'react-native';

/**
 * Updates `document.title` on web whenever the screen gains focus.
 */
export function usePageTitle(title: string): void {
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.title = title;
      }
    }, [title]),
  );
}
