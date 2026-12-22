import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const SESSION_TOKEN_KEY = 'sheepshead_auth_session_token_v1';
const OAUTH_PENDING_KEY = 'sheepshead_oauth_pending_v1';

// In-memory fallback for non-browser environments where sessionStorage isn't available
const ephemeralMemory = new Map<string, string>();

const NATIVE_SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

function getWebSessionStorage(): Storage | null {
  if (Platform.OS !== 'web') return null;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Stores the opaque backend session bearer token on native platforms (iOS Keychain / Android Keystore).
 * On Web, session auth relies on HttpOnly; Secure; SameSite=Lax cookies managed by the server, so
 * long-lived session tokens are NEVER written to localStorage or JS-accessible web storage.
 */
export async function saveNativeSessionToken(token: string): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.setItemAsync(SESSION_TOKEN_KEY, token, NATIVE_SECURE_OPTIONS);
  } catch {
    // Graceful no-op if Keychain/Keystore temporarily unavailable
  }
}

export async function loadNativeSessionToken(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    return await SecureStore.getItemAsync(SESSION_TOKEN_KEY, NATIVE_SECURE_OPTIONS);
  } catch {
    return null;
  }
}

export async function clearNativeSessionToken(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.deleteItemAsync(SESSION_TOKEN_KEY, NATIVE_SECURE_OPTIONS);
  } catch {
    // Ignore deletion failures
  }
}

/**
 * Saves ephemeral OAuth PKCE state (state, nonce, codeVerifier) during the redirect round-trip.
 * Native: encrypted SecureStore. Web: tab-scoped sessionStorage (never localStorage).
 */
export async function saveOAuthPendingRaw(serialized: string): Promise<void> {
  if (Platform.OS !== 'web') {
    await SecureStore.setItemAsync(OAUTH_PENDING_KEY, serialized, NATIVE_SECURE_OPTIONS);
    return;
  }
  const store = getWebSessionStorage();
  if (store) {
    store.setItem(OAUTH_PENDING_KEY, serialized);
  } else {
    ephemeralMemory.set(OAUTH_PENDING_KEY, serialized);
  }
}

/**
 * Atomically reads AND clears pending OAuth state (one-time-use CSRF & replay defense).
 */
export async function consumeOAuthPendingRaw(): Promise<string | null> {
  if (Platform.OS !== 'web') {
    try {
      const raw = await SecureStore.getItemAsync(OAUTH_PENDING_KEY, NATIVE_SECURE_OPTIONS);
      await SecureStore.deleteItemAsync(OAUTH_PENDING_KEY, NATIVE_SECURE_OPTIONS).catch(() => {});
      return raw;
    } catch {
      return null;
    }
  }
  const store = getWebSessionStorage();
  if (store) {
    const raw = store.getItem(OAUTH_PENDING_KEY);
    store.removeItem(OAUTH_PENDING_KEY);
    return raw;
  }
  const raw = ephemeralMemory.get(OAUTH_PENDING_KEY) ?? null;
  ephemeralMemory.delete(OAUTH_PENDING_KEY);
  return raw;
}
