import { type ErrorBoundaryProps, router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ChessButton } from '../components/ui/ChessButton';
import { ActiveMatchProvider } from '../state/ActiveMatchContext';
import { AuthProvider } from '../state/AuthContext';
import { GameSettingsProvider } from '../state/GameSettingsContext';
import { THEME } from '../theme/colors';

export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <View style={styles.errorWrap}>
        <View style={styles.errorCard}>
          <Text style={styles.errorKicker}>UNEXPECTED ERROR</Text>
          <Text style={styles.errorTitle}>Something interrupted the table</Text>
          <Text style={styles.errorBody}>
            Your saved match and settings remain stored on this device. Try reloading the screen or head back to the Lobby.
          </Text>
          <View style={styles.errorActions}>
            <ChessButton
              title="Try Again"
              variant="primary"
              size="md"
              onPress={retry}
            />
            <ChessButton
              title="Back to Lobby"
              variant="secondary"
              size="md"
              onPress={() => {
                router.replace('/');
                retry();
              }}
            />
          </View>
        </View>
      </View>
    </SafeAreaProvider>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <GameSettingsProvider>
          <ActiveMatchProvider>
            <StatusBar style="light" />
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: THEME.bgDeep },
                animation: 'fade',
              }}
            >
              <Stack.Screen name="play" options={{ gestureEnabled: false }} />
            </Stack>
          </ActiveMatchProvider>
        </GameSettingsProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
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
