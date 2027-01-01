import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PrimaryAuthProvider } from '../../engine/profiles';
import { useAuth } from '../../state/AuthContext';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { computeAuthSheetPadding } from '../../utils/authSheet';
import { triggerLightHaptic } from '../../utils/haptics';
import { AppModal } from './AppModal';
import { Heading } from './Heading';
import { SheepsheadIcon } from './SheepsheadIcon';

export function AuthSheetModal() {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isMobileSheet = width < 640;
  const sheetPadding = computeAuthSheetPadding({
    isMobileSheet,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    insetLeft: insets.left,
    insetRight: insets.right,
  });

  const {
    authSheetVisible,
    authSheetReturnTo,
    authSheetAllowGuest,
    closeAuthSheet,
    signInWithProvider,
    availableProviders,
    authBusy,
    authError,
    clearAuthError,
  } = useAuth();

  const [pendingProvider, setPendingProvider] = React.useState<PrimaryAuthProvider | null>(null);
  const activePendingProvider = authSheetVisible ? pendingProvider : null;

  const handleSelect = async (provider: PrimaryAuthProvider) => {
    triggerLightHaptic();
    clearAuthError();
    setPendingProvider(provider);
    try {
      const res = await signInWithProvider(provider, authSheetReturnTo);
      if (res.ok && !res.redirected) {
        closeAuthSheet();
      }
    } finally {
      setPendingProvider(null);
    }
  };

  return (
    <AppModal
      title="Log in or sign up"
      visible={authSheetVisible}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={closeAuthSheet}
    >
      <View
        style={[
          styles.overlay,
          isMobileSheet && styles.overlayBottom,
          {
            paddingTop: sheetPadding.overlayPaddingTop,
            paddingBottom: sheetPadding.overlayPaddingBottom,
            paddingLeft: sheetPadding.overlayPaddingLeft,
            paddingRight: sheetPadding.overlayPaddingRight,
          },
        ]}
      >
        <Pressable
          style={styles.backdropDismiss}
          accessibilityRole="button"
          accessibilityLabel="Close sign in sheet"
          onPress={() => {
            triggerLightHaptic();
            closeAuthSheet();
          }}
        />
        <View
          testID="auth-sheet-modal"
          style={[
            styles.sheet,
            isMobileSheet ? styles.sheetMobile : styles.sheetDesktop,
            {
              paddingBottom: sheetPadding.sheetPaddingBottom,
              paddingLeft: sheetPadding.sheetPaddingLeft,
              paddingRight: sheetPadding.sheetPaddingRight,
            },
          ]}
        >
          {isMobileSheet ? <View style={styles.grabHandle} /> : null}

          <Pressable
            testID="auth-sheet-close"
            onPress={() => {
              triggerLightHaptic();
              closeAuthSheet();
            }}
            accessibilityRole="button"
            accessibilityLabel="Close sign in"
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <SheepsheadIcon name="close" size={18} color={THEME.textSecondary} decorative />
          </Pressable>

          <Heading level={1} style={styles.title}>
            Log in or sign up
          </Heading>
          <Text style={styles.subtitle}>
            Save your career stats, deck preferences, paused games, and play private online tables
            across all your devices.
          </Text>

          {authError ? (
            <View style={styles.errorBox} accessibilityRole="alert" aria-live="assertive">
              <Text style={styles.errorText}>{authError}</Text>
            </View>
          ) : null}

          <View style={styles.buttonStack}>
            <Pressable
              testID="auth-provider-google"
              disabled={authBusy}
              onPress={() => handleSelect('google')}
              accessibilityRole="button"
              accessibilityLabel="Continue with Google"
              style={({ pressed }) => [
                styles.pillBtn,
                authBusy && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              {authBusy && activePendingProvider === 'google' ? (
                <ActivityIndicator size="small" color={THEME.authSheetPillText} />
              ) : (
                <SheepsheadIcon name="provider-google" size={20} decorative />
              )}
              <Text style={styles.pillBtnText}>
                {authBusy && activePendingProvider === 'google'
                  ? 'Connecting to Google…'
                  : 'Continue with Google'}
              </Text>
            </Pressable>

            <Pressable
              testID="auth-provider-apple"
              disabled={authBusy}
              onPress={() => handleSelect('apple')}
              accessibilityRole="button"
              accessibilityLabel="Continue with Apple"
              style={({ pressed }) => [
                styles.pillBtn,
                authBusy && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              {authBusy && activePendingProvider === 'apple' ? (
                <ActivityIndicator size="small" color={THEME.authSheetPillText} />
              ) : (
                <SheepsheadIcon name="provider-apple" size={20} decorative />
              )}
              <Text style={styles.pillBtnText}>
                {authBusy && activePendingProvider === 'apple'
                  ? 'Connecting to Apple…'
                  : 'Continue with Apple'}
              </Text>
            </Pressable>

            {availableProviders.keycloak ? (
              <Pressable
                testID="auth-provider-keycloak"
                disabled={authBusy}
                onPress={() => handleSelect('keycloak')}
                accessibilityRole="button"
                accessibilityLabel="Continue with Keycloak"
                style={({ pressed }) => [
                  styles.pillBtn,
                  authBusy && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                {authBusy && activePendingProvider === 'keycloak' ? (
                  <ActivityIndicator size="small" color={THEME.authSheetPillText} />
                ) : (
                  <SheepsheadIcon
                    name="provider-keycloak"
                    size={20}
                    color={THEME.authSheetPillText}
                    decorative
                  />
                )}
                <Text style={styles.pillBtnText}>
                  {authBusy && activePendingProvider === 'keycloak'
                    ? 'Connecting to Keycloak…'
                    : 'Continue with Keycloak'}
                </Text>
              </Pressable>
            ) : null}
          </View>

          {authSheetAllowGuest ? (
            <>
              <View style={styles.dividerRow}>
                <View style={styles.dividerLine} />
                <Text style={styles.dividerLabel}>OR</Text>
                <View style={styles.dividerLine} />
              </View>

              <Pressable
                testID="auth-continue-guest"
                onPress={() => {
                  triggerLightHaptic();
                  closeAuthSheet();
                }}
                accessibilityRole="button"
                accessibilityLabel="Continue as Guest"
                style={({ pressed }) => [styles.guestBtn, pressed && styles.pressed]}
              >
                <Text style={styles.guestBtnText}>Continue as Guest</Text>
              </Pressable>
            </>
          ) : null}
        </View>
      </View>
    </AppModal>
  );
}

const createStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: THEME.backdrop,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 16,
    },
    overlayBottom: {
      justifyContent: 'flex-end',
      padding: 0,
    },
    backdropDismiss: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    sheet: {
      width: '100%',
      maxHeight: '100%',
      backgroundColor: THEME.authSheetBg,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      paddingHorizontal: 24,
      paddingBottom: 28,
      alignItems: 'center',
    },
    sheetMobile: {
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
      borderBottomWidth: 0,
      paddingTop: 12,
    },
    sheetDesktop: {
      maxWidth: 420,
      borderRadius: 24,
      paddingTop: 28,
    },
    grabHandle: {
      width: 38,
      height: 4,
      borderRadius: 999,
      backgroundColor: THEME.authSheetHandle,
      marginBottom: 14,
    },
    closeBtn: {
      position: 'absolute',
      top: 10,
      right: 10,
      width: 44,
      height: 44,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      color: THEME.textPrimary,
      fontSize: 22,
      fontWeight: '900',
      textAlign: 'center',
      marginTop: 8,
    },
    subtitle: {
      color: THEME.textSecondary,
      fontSize: 14,
      lineHeight: 20,
      textAlign: 'center',
      marginTop: 8,
      marginBottom: 22,
      maxWidth: 340,
    },
    errorBox: {
      width: '100%',
      backgroundColor: THEME.dangerSubtle,
      borderWidth: 1,
      borderColor: THEME.dangerBorder,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
      marginBottom: 14,
    },
    errorText: {
      color: THEME.dangerText,
      fontSize: 13,
      fontWeight: '700',
      textAlign: 'center',
    },
    buttonStack: {
      width: '100%',
      gap: 11,
    },
    pillBtn: {
      width: '100%',
      minHeight: 50,
      borderRadius: 999,
      backgroundColor: THEME.authSheetPillBg,
      borderWidth: 1,
      borderColor: THEME.authSheetPillBorder,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 11,
      paddingHorizontal: 18,
      paddingVertical: 12,
    },
    pillBtnText: {
      color: THEME.authSheetPillText,
      fontSize: 15,
      fontWeight: '700',
    },
    dividerRow: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginVertical: 18,
    },
    dividerLine: {
      flex: 1,
      height: 1,
      backgroundColor: THEME.borderDefault,
    },
    dividerLabel: {
      color: THEME.textMuted,
      fontSize: 12,
      fontWeight: '800',
      letterSpacing: 0.6,
    },
    guestBtn: {
      width: '100%',
      minHeight: 48,
      borderRadius: 999,
      backgroundColor: THEME.actionPrimary,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 18,
      paddingVertical: 12,
    },
    guestBtnText: {
      color: THEME.textOnAccent,
      fontSize: 15,
      fontWeight: '800',
    },
    pressed: {
      opacity: 0.86,
    },
    disabled: {
      opacity: 0.6,
    },
  });
