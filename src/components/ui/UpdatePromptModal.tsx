import React from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { PLAY_STORE_MARKET_URL } from '../../engine/apiVersion';
import { useAppCompatibility } from '../../state/AppCompatibilityContext';
import type { ThemePalette } from '../../theme/colors';
import { useThemedStyles } from '../../theme/ThemeContext';
import { triggerLightHaptic } from '../../utils/haptics';
import { AppModal } from './AppModal';
import { ChessButton } from './ChessButton';
import { Heading } from './Heading';

export const UpdatePromptModal = React.memo(function UpdatePromptModal() {
  const styles = useThemedStyles(createStyles);
  const {
    updateRequired,
    requiredDismissedForOffline,
    minSupportedAppVersion,
    latestAppVersion,
    storeUrl,
    dismissRequiredForOffline,
  } = useAppCompatibility();

  if (!updateRequired || requiredDismissedForOffline) return null;

  const handleUpdate = async () => {
    triggerLightHaptic();
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.reload) {
      window.location.reload();
      return;
    }
    if (Platform.OS === 'android') {
      try {
        await Linking.openURL(PLAY_STORE_MARKET_URL);
        return;
      } catch {
        // Fall through to HTTPS Play Store URL
      }
    }
    Linking.openURL(storeUrl).catch(() => {});
  };

  return (
    <AppModal
      visible
      title="Newer version available"
      transparent
      animationType="fade"
      onRequestClose={dismissRequiredForOffline}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.kicker}>ONLINE UPDATE REQUIRED</Text>
            <Heading level={1} style={styles.title}>Newer version available</Heading>
          </View>
          <View style={styles.body}>
            <Text style={styles.text}>
              Online multiplayer and profile sync require{' '}
              {minSupportedAppVersion ? `v${minSupportedAppVersion}+` : 'the latest version'}
              {latestAppVersion && latestAppVersion !== minSupportedAppVersion
                ? ` (latest: v${latestAppVersion})`
                : ''}
              . You can update now or keep playing offline vs. bots.
            </Text>
            <View style={styles.actions}>
              <ChessButton
                title={Platform.OS === 'web' ? 'Reload App' : 'Update on Google Play'}
                variant="primary"
                size="lg"
                onPress={handleUpdate}
              />
              <ChessButton
                title="Play Offline vs. Bots"
                variant="secondary"
                size="md"
                onPress={() => {
                  triggerLightHaptic();
                  dismissRequiredForOffline();
                }}
              />
            </View>
          </View>
        </View>
      </View>
    </AppModal>
  );
});

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: THEME.backdrop,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  sheet: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: THEME.bgCard,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: THEME.gold,
    overflow: 'hidden',
  },
  header: {
    backgroundColor: THEME.bgInset,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderStrong,
  },
  kicker: {
    color: THEME.gold,
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 1.0,
    marginBottom: 2,
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 19,
    fontWeight: '900',
  },
  body: {
    padding: 16,
    gap: 14,
  },
  text: {
    color: THEME.textSecondary,
    fontSize: 13.5,
    lineHeight: 20,
  },
  actions: {
    gap: 10,
  },
});
