import { useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChessButton } from '../../components/ui/ChessButton';
import { Heading } from '../../components/ui/Heading';
import {
  getSafeReturnRoute,
  mapAuthJsErrorCodeToMessage,
} from '../../engine/profiles';
import { useAuth } from '../../state/AuthContext';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { replaceRoute } from '../../utils/appNavigation';
import { usePageTitle } from '../../utils/usePageTitle';

WebBrowser.maybeCompleteAuthSession();

export default function OAuthCallbackScreen() {
  usePageTitle('Sign In | The Sheepshead Fold');
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const params = useLocalSearchParams<{
    ticket?: string;
    returnTo?: string;
    error?: string;
  }>();
  const { completeOAuthCallback } = useAuth();
  const handledRef = useRef(false);
  const ticket = typeof params.ticket === 'string' ? params.ticket : undefined;
  const returnTo = typeof params.returnTo === 'string' ? params.returnTo : undefined;
  const authError = typeof params.error === 'string' ? params.error : undefined;

  const [phase, setPhase] = useState<'verifying' | 'error'>(() =>
    authError || (!ticket && Platform.OS === 'web') ? 'error' : 'verifying',
  );
  const [errorMessage, setErrorMessage] = useState<string>(() => {
    if (authError) return mapAuthJsErrorCodeToMessage(authError);
    if (!ticket && Platform.OS === 'web') {
      return 'Your sign-in session could not be completed. Please try again.';
    }
    return '';
  });

  useEffect(() => {
    if (handledRef.current) return;
    handledRef.current = true;

    // Immediately scrub any auth query parameters from the browser address bar & history
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    if (authError || !ticket) {
      return;
    }

    let active = true;
    completeOAuthCallback({ ticket, returnTo })
      .then((res) => {
        if (!active) return;
        if (res.ok) {
          replaceRoute(getSafeReturnRoute(res.returnTo, '/profile'));
          return;
        }
        setErrorMessage(res.error);
        setPhase('error');
      })
      .catch(() => {
        if (!active) return;
        setErrorMessage('Something went wrong while completing sign-in. Please try again.');
        setPhase('error');
      });
    return () => {
      active = false;
    };
  }, [authError, completeOAuthCallback, returnTo, ticket]);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View role="main" style={styles.card}>
        {phase === 'verifying' ? (
          <>
            <ActivityIndicator size="large" color={THEME.accentEmeraldText} />
            <Heading level={1} style={styles.title}>Completing Sign-In…</Heading>
            <Text role="status" aria-live="polite" accessibilityLiveRegion="polite" style={styles.body}>
              Confirming your account and loading your saved profile.
            </Text>
          </>
        ) : (
          <>
            <Text style={styles.kicker}>SIGN-IN NOT COMPLETED</Text>
            <Heading level={1} style={styles.title}>Could Not Sign In</Heading>
            <Text accessibilityRole="alert" aria-live="assertive" style={styles.body}>
              {errorMessage}
            </Text>
            <View style={styles.actions}>
              <ChessButton
                title="Back to Account"
                variant="primary"
                size="md"
                onPress={() => replaceRoute('/profile')}
              />
              <ChessButton
                title="Play Bots as Guest"
                variant="secondary"
                size="md"
                onPress={() => replaceRoute('/play?mode=solo-bots')}
              />
            </View>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const createStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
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
