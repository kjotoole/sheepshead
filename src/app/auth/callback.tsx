import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChessButton } from '../../components/ui/ChessButton';
import { Heading } from '../../components/ui/Heading';
import {
  buildNativeOAuthCallbackUrl,
  getSafeReturnRoute,
  isNativeOAuthState,
} from '../../engine/profiles';
import { useAuth } from '../../state/AuthContext';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { usePageTitle } from '../../utils/usePageTitle';

WebBrowser.maybeCompleteAuthSession();

export default function OAuthCallbackScreen() {
  usePageTitle('Sign In | The Sheepshead Fold');
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const params = useLocalSearchParams<{
    code?: string;
    state?: string;
    error?: string;
  }>();
  const { completeOAuthCallback } = useAuth();
  const handledRef = useRef(false);
  const code = typeof params.code === 'string' ? params.code : undefined;
  const state = typeof params.state === 'string' ? params.state : undefined;
  const oauthError = typeof params.error === 'string' ? params.error : undefined;

  const isWebNativeRelay = Platform.OS === 'web' && isNativeOAuthState(state);
  const nativeRedirectUrl = isWebNativeRelay
    ? buildNativeOAuthCallbackUrl({ code, state, error: oauthError })
    : null;

  const [phase, setPhase] = useState<'verifying' | 'returning' | 'error'>(() =>
    isWebNativeRelay ? (nativeRedirectUrl ? 'returning' : 'error') : 'verifying',
  );
  const [errorMessage, setErrorMessage] = useState<string>(() =>
    isWebNativeRelay && !nativeRedirectUrl ? 'Could not finish signing in. Please try again.' : '',
  );

  useEffect(() => {
    if (handledRef.current) return;
    handledRef.current = true;

    // Immediately scrub OAuth authorization codes and state from the browser address bar & history
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    // Web fallback relay when a native OAuth flow lands on the SPA route (e.g. local dev without nginx)
    if (isWebNativeRelay) {
      if (nativeRedirectUrl && typeof window !== 'undefined' && window.location?.replace) {
        window.location.replace(nativeRedirectUrl);
      }
      return;
    }

    let active = true;
    completeOAuthCallback({ code, state, error: oauthError })
      .then((res) => {
        if (!active) return;
        if (res.ok) {
          router.replace(getSafeReturnRoute(res.returnTo, '/profile') as never);
          return;
        }
        setErrorMessage(res.error);
        setPhase('error');
      })
      .catch(() => {
        if (!active) return;
        setErrorMessage('Something went wrong while signing in with Google. Please try again.');
        setPhase('error');
      });
    return () => {
      active = false;
    };
  }, [code, completeOAuthCallback, isWebNativeRelay, nativeRedirectUrl, oauthError, state]);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View role="main" style={styles.card}>
        {phase === 'verifying' ? (
          <>
            <ActivityIndicator size="large" color={THEME.accentEmeraldText} />
            <Heading level={1} style={styles.title}>Verifying Google Sign-In…</Heading>
            <Text role="status" aria-live="polite" accessibilityLiveRegion="polite" style={styles.body}>
              Confirming your Google sign-in and loading your saved profile.
            </Text>
          </>
        ) : phase === 'returning' ? (
          <>
            <ActivityIndicator size="large" color={THEME.accentEmeraldText} />
            <Heading level={1} style={styles.title}>Returning to The Sheepshead Fold…</Heading>
            <Text role="status" aria-live="polite" accessibilityLiveRegion="polite" style={styles.body}>
              Taking you back to the app. If it does not open automatically, tap below.
            </Text>
            {nativeRedirectUrl ? (
              <View style={styles.actions}>
                <ChessButton
                  title="Open App"
                  variant="primary"
                  size="md"
                  onPress={() => {
                    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
                      window.location.assign(nativeRedirectUrl);
                    }
                  }}
                />
              </View>
            ) : null}
          </>
        ) : (
          <>
            <Text style={styles.kicker}>SIGN-IN NOT COMPLETED</Text>
            <Heading level={1} style={styles.title}>Could Not Sign In</Heading>
            <Text accessibilityRole="alert" aria-live="assertive" style={styles.body}>{errorMessage}</Text>
            <View style={styles.actions}>
              <ChessButton
                title="Back to Account"
                variant="primary"
                size="md"
                onPress={() => router.replace('/profile')}
              />
              <ChessButton
                title="Play Bots as Guest"
                variant="secondary"
                size="md"
                onPress={() => router.replace('/play?mode=solo-bots')}
              />
            </View>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: THEME.bgDeep,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    gap: 12,
  },
  kicker: {
    color: THEME.dangerText,
    fontSize: 10.5,
    fontWeight: '900',
    letterSpacing: 1.0,
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 20,
    fontWeight: '900',
    textAlign: 'center',
  },
  body: {
    color: THEME.textSecondary,
    fontSize: 13.5,
    lineHeight: 19,
    textAlign: 'center',
  },
  actions: {
    width: '100%',
    gap: 9,
    marginTop: 6,
  },
});
