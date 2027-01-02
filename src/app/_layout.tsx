import { type ErrorBoundaryProps, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect } from 'react';
import { Platform, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthSheetModal } from '../components/ui/AuthSheetModal';
import { ChessButton } from '../components/ui/ChessButton';
import { UpdatePromptModal } from '../components/ui/UpdatePromptModal';
import { formatErrorForLog, isChunkLoadError } from '../engine/logging';
import { ActiveMatchProvider } from '../state/ActiveMatchContext';
import { AppCompatibilityProvider } from '../state/AppCompatibilityContext';
import { AuthProvider } from '../state/AuthContext';
import { GameSettingsProvider } from '../state/GameSettingsContext';
import { getThemePalette, type ThemePalette } from '../theme/colors';
import { ThemeProvider, useTheme } from '../theme/ThemeContext';
import { replaceRoute } from '../utils/appNavigation';
import {
  attemptStaleBundleReload,
  installGlobalErrorHandlers,
  logger,
} from '../utils/logger';
import '../utils/soloBackGuard';
import { setAuthBackRedirectHandler } from '../utils/authBackGuard';

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const chunkError = isChunkLoadError(error);
  const { errorName, errorMessage } = formatErrorForLog(error);
  const colorScheme = useColorScheme();
  const isLight = colorScheme === 'light';
  const palette = getThemePalette(isLight ? 'light' : 'dark');
  const styles = React.useMemo(() => createStyles(palette), [palette]);

  useEffect(() => {
    logger.error(
      chunkError ? 'chunk_load_error' : 'error_boundary_caught',
      errorMessage || 'ErrorBoundary caught unexpected render error',
      {
        error,
        context: {
          isChunkLoadError: chunkError,
          errorName,
        },
      },
    );
    if (chunkError) {
      attemptStaleBundleReload('error_boundary');
    }
  }, [chunkError, error, errorMessage, errorName]);

  const handlePrimaryAction = () => {
    if (chunkError && Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.reload) {
      window.location.reload();
      return;
    }
    retry();
  };

  return (
    <SafeAreaProvider>
      <StatusBar style={isLight ? 'dark' : 'light'} />
      <View style={styles.errorWrap}>
        <View style={styles.errorCard}>
          <Text style={styles.errorKicker}>
            {chunkError ? 'APP UPDATED' : 'UNEXPECTED ERROR'}
          </Text>
          <Text style={styles.errorTitle}>
            {chunkError ? 'A newer version is ready' : 'Something interrupted the table'}
          </Text>
          <Text style={styles.errorBody}>
            {chunkError
              ? 'The app was updated while this page was open. Your saved match and settings are safe. Reload to get the latest version.'
              : 'Your saved match and settings are safe. Try again or head back to the Lobby.'}
          </Text>
          <View style={styles.errorActions}>
            <ChessButton
              title={chunkError ? 'Reload App' : 'Try Again'}
              variant="primary"
              size="md"
              onPress={handlePrimaryAction}
            />
            <ChessButton
              title="Back to Lobby"
              variant="secondary"
              size="md"
              onPress={() => {
                replaceRoute('/');
                retry();
              }}
            />
          </View>
        </View>
      </View>
    </SafeAreaProvider>
  );
}

function ThemedRootShell() {
  const { isDark, theme } = useTheme();
  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.bgDeep },
          animation: 'fade',
        }}
      >
        <Stack.Screen name="play" options={{ gestureEnabled: false }} />
      </Stack>
      <UpdatePromptModal />
      <AuthSheetModal />
    </>
  );
}

export default function RootLayout() {
  useEffect(() => {
    installGlobalErrorHandlers();
    setAuthBackRedirectHandler(() => replaceRoute('/'));
    return () => {
      setAuthBackRedirectHandler(null);
    };
  }, []);

  return (
    <SafeAreaProvider>
      <AppCompatibilityProvider>
        <AuthProvider>
          <GameSettingsProvider>
            <ThemeProvider>
              <ActiveMatchProvider>
                <ThemedRootShell />
              </ActiveMatchProvider>
            </ThemeProvider>
          </GameSettingsProvider>
        </AuthProvider>
      </AppCompatibilityProvider>
    </SafeAreaProvider>
  );
}

const createStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
    errorWrap: {
      flex: 1,
      backgroundColor: THEME.bgDeep,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 20,
    },
    errorCard: {
      width: '100%',
      maxWidth: 420,
      backgroundColor: THEME.bgCard,
      borderWidth: 1.5,
      borderColor: THEME.borderStrong,
      borderRadius: 16,
      padding: 20,
      gap: 10,
    },
    errorKicker: {
      color: THEME.gold,
      fontSize: 11,
      fontWeight: '900',
      letterSpacing: 1.0,
    },
    errorTitle: {
      color: THEME.textPrimary,
      fontSize: 20,
      fontWeight: '900',
    },
    errorBody: {
      color: THEME.textSecondary,
      fontSize: 13.5,
      lineHeight: 20,
    },
    errorActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      marginTop: 6,
    },
  });
