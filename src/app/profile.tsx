import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PlayerAvatar } from '../components/avatars/PlayerAvatar';
import { SuitIcon } from '../components/cards/SuitIcon';
import { AppModal } from '../components/ui/AppModal';
import { ChessButton } from '../components/ui/ChessButton';
import { Heading } from '../components/ui/Heading';
import { SheepsheadIcon } from '../components/ui/SheepsheadIcon';
import { describeActiveMatch } from '../engine/matchSession';
import {
  getAuthProviderLabel,
  getLinkedAccount,
  getPrimaryAuthProvider,
  GUEST_PROFILE_ID,
  maskEmailForDisplay,
  PrimaryAuthProvider,
  sanitizeGoogleAvatarUrl,
} from '../engine/profiles';
import { useActiveMatch } from '../state/ActiveMatchContext';
import { useAuth } from '../state/AuthContext';
import { useGameSettings } from '../state/GameSettingsContext';
import type { ThemePalette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import {
  getPrefetchPressProps,
  pushRoute,
  replaceRoute,
  useWarmRoutes,
} from '../utils/appNavigation';
import { armSoloBackGuard } from '../utils/soloBackGuard';
import { FONT_FAMILY } from '../theme/typography';
import { triggerLightHaptic } from '../utils/haptics';
import { preloadCardSounds } from '../utils/sounds';
import { usePageTitle } from '../utils/usePageTitle';

function formatSignedScore(score: number): string {
  return score > 0 ? `+${score}` : `${score}`;
}

function formatRelativeTime(timestamp: number | null): string {
  if (!timestamp) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export default function ProfileScreen() {
  usePageTitle('Profile | The Sheepshead Fold');
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  useWarmRoutes(['profile'], ['home', 'settings', 'history', 'training']);
  const { width } = useWindowDimensions();
  const isWide = width >= 760;
  const isMobile = width < 520;

  const {
    activeProfile,
    profiles,
    isGuest,
    isAuthenticated,
    sessionExpired,
    authConfig,
    availableProviders,
    authBusy,
    authError,
    syncStatus,
    lastSyncedAt,
    hasUnsyncedChanges,
    canImportGuest,
    pendingGuestImport,
    clearAuthError,
    signInWithProvider,
    linkGooglePlay,
    unlinkGooglePlay,
    signOut,
    signOutOtherDevices,
    switchToProfile,
    updateProfileDisplayName,
    requestGuestImport,
    resolveGuestImport,
    syncNow,
    refreshProfile,
    deleteActiveAccount,
  } = useAuth();

  useFocusEffect(
    useCallback(() => {
      if (isAuthenticated && authConfig.isBackendConfigured) {
        refreshProfile().catch(() => {});
      }
    }, [authConfig.isBackendConfigured, isAuthenticated, refreshProfile]),
  );
  const { settings, updatePlayerName } = useGameSettings();
  const { activeMatch } = useActiveMatch();

  const [revealEmail, setRevealEmail] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmUnlinkPlay, setConfirmUnlinkPlay] = useState(false);
  const [confirmRevokeOthers, setConfirmRevokeOthers] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [erroredAvatarUrl, setErroredAvatarUrl] = useState<string | null>(null);
  const [lastProfileId, setLastProfileId] = useState(activeProfile.id);

  if (lastProfileId !== activeProfile.id) {
    setLastProfileId(activeProfile.id);
    setRevealEmail(false);
    setConfirmDelete(false);
    setConfirmUnlinkPlay(false);
    setConfirmRevokeOthers(false);
    setStatusNotice(null);
  }

  const primaryProvider = getPrimaryAuthProvider(activeProfile);
  const primaryProviderLabel = primaryProvider ? getAuthProviderLabel(primaryProvider) : 'Account';
  const primaryProviderIconName =
    primaryProvider === 'apple'
      ? 'provider-apple'
      : primaryProvider === 'keycloak'
        ? 'provider-keycloak'
        : 'provider-google';
  const googleAccount = primaryProvider ? getLinkedAccount(activeProfile, primaryProvider) : null;
  const playAccount = getLinkedAccount(activeProfile, 'google-play');
  const activeSummary = activeMatch ? describeActiveMatch(activeMatch) : null;

  const candidateAvatarUrl = sanitizeGoogleAvatarUrl(activeProfile.avatarUrl);
  const safeAvatarUrl =
    candidateAvatarUrl && candidateAvatarUrl !== erroredAvatarUrl
      ? candidateAvatarUrl
      : undefined;

  const stats = activeProfile.stats;
  const winRate =
    stats.handsPlayed > 0 ? Math.round((stats.handsWon / stats.handsPlayed) * 100) : 0;
  const pickRate =
    stats.handsPlayed > 0 ? Math.round((stats.picks / stats.handsPlayed) * 100) : 0;
  const pickWinRate =
    stats.picks > 0 ? Math.round((stats.pickWins / stats.picks) * 100) : 0;

  const syncLabel =
    syncStatus === 'syncing'
      ? 'Syncing…'
      : syncStatus === 'synced'
        ? hasUnsyncedChanges
          ? 'Syncing local changes…'
          : `Synced ${formatRelativeTime(lastSyncedAt)}`
        : syncStatus === 'session-expired'
          ? 'Signed out — sign in again to sync'
          : syncStatus === 'offline'
            ? hasUnsyncedChanges
              ? 'Offline — changes saved on this device'
              : 'Offline — saved on this device'
            : syncStatus === 'error'
              ? 'Sync paused — will try again soon'
              : syncStatus === 'local-only'
                ? 'Saved on this device'
                : 'Ready to sync';

  const handleProviderSignIn = async (provider: PrimaryAuthProvider) => {
    triggerLightHaptic();
    setStatusNotice(null);
    clearAuthError();
    const res = await signInWithProvider(provider, '/profile');
    if (res.ok && !res.redirected) {
      setStatusNotice(`Signed in with ${getAuthProviderLabel(provider)}. Your profile and progress are now saved.`);
    }
  };
  const handleGoogleSignIn = () => handleProviderSignIn('google');

  const handleLinkPlay = async () => {
    triggerLightHaptic();
    setStatusNotice(null);
    clearAuthError();
    const res = await linkGooglePlay('/profile');
    if (res.ok && !res.redirected) {
      setStatusNotice('Google Play Games account linked.');
    }
  };

  const handleUnlinkPlay = async () => {
    triggerLightHaptic();
    setConfirmUnlinkPlay(false);
    setStatusNotice(null);
    const res = await unlinkGooglePlay();
    if (res.ok) {
      setStatusNotice('Google Play Games account unlinked.');
    }
  };

  const handleSignOut = async () => {
    triggerLightHaptic();
    setStatusNotice(null);
    await signOut();
    setStatusNotice('Signed out. You are now playing as Guest; your saved game stays attached to your Google profile.');
  };

  const handleRevokeOtherSessions = async () => {
    triggerLightHaptic();
    setConfirmRevokeOthers(false);
    setStatusNotice(null);
    const res = await signOutOtherDevices();
    if (res.ok) {
      const count = res.revokedCount ?? 0;
      setStatusNotice(
        count > 0
          ? `Signed out ${count} other device${count === 1 ? '' : 's'}.`
          : 'No other signed-in devices were found.',
      );
    }
  };

  const handleDeleteAccount = async () => {
    triggerLightHaptic();
    setConfirmDelete(false);
    const res = await deleteActiveAccount();
    if (res.ok) {
      setStatusNotice('Account and saved game data have been permanently deleted.');
    }
  };

  const handleNameChange = (txt: string) => {
    updateProfileDisplayName(txt);
    updatePlayerName(0, txt);
  };

  const handleNameBlur = () => {
    if (!activeProfile.displayName.trim()) {
      const fallback = isGuest ? 'Guest Player' : 'Player';
      updateProfileDisplayName(fallback);
      updatePlayerName(0, fallback);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      {/* Header */}
      <View role="banner" style={styles.header}>
        <Pressable
          onPress={() => {
            triggerLightHaptic();
            if (router.canGoBack()) {
              router.back();
            } else {
              replaceRoute('/');
            }
          }}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Back to Lobby"
        >
          <Text style={styles.backText}>← Back</Text>
        </Pressable>
        <Heading level={1} style={styles.headerTitle} numberOfLines={1}>
          {isMobile ? 'Account' : 'Player Profile & Accounts'}
        </Heading>
        <ChessButton
          title={activeMatch ? 'Resume →' : 'Play Bots →'}
          variant="primary"
          size="sm"
          {...getPrefetchPressProps(
            activeMatch ? `/play?mode=${activeMatch.mode}&resume=1` : '/play?mode=solo-bots',
          )}
          onPress={() => {
            triggerLightHaptic();
            preloadCardSounds();
            if (activeMatch) {
              const target = `/play?mode=${activeMatch.mode}&resume=1`;
              pushRoute(target, {
                onAfterNavigate:
                  activeMatch.mode === 'solo-bots'
                    ? () => armSoloBackGuard(target)
                    : undefined,
              });
            } else {
              pushRoute('/play?mode=solo-bots', {
                onAfterNavigate: () => armSoloBackGuard('/play?mode=solo-bots'),
              });
            }
          }}
        />
      </View>

      <View role="main" style={{ flex: 1 }}>
      <ScrollView
        bounces={false}
        overScrollMode="never"
        contentContainerStyle={styles.scroll}
      >
        <View style={styles.container}>
          {/* Status / Error Banners */}
          {authError ? (
            <View style={styles.errorBanner} accessibilityRole="alert">
              <View style={styles.bannerTextWrap}>
                <Text style={styles.errorTitle}>Action Could Not Complete</Text>
                <Text style={styles.errorBody}>{authError}</Text>
              </View>
              <Pressable onPress={clearAuthError} style={styles.dismissBtn}>
                <Text style={styles.dismissBtnText}>Dismiss</Text>
              </Pressable>
            </View>
          ) : null}

          {sessionExpired ? (
            <View style={styles.errorBanner} accessibilityRole="alert">
              <View style={styles.bannerTextWrap}>
                <Text style={styles.errorTitle}>Sign In to Resume Sync</Text>
                <Text style={styles.errorBody}>
                  Your Google sign-in ended on this device. Games played here are saved on this
                  device until you sign in again.
                </Text>
              </View>
              <Pressable
                onPress={handleGoogleSignIn}
                disabled={authBusy}
                style={styles.dismissBtn}
              >
                <Text style={styles.dismissBtnText}>Sign In</Text>
              </Pressable>
            </View>
          ) : null}

          {statusNotice ? (
            <View style={styles.noticeBanner} role="status" aria-live="polite" accessibilityLiveRegion="polite">
              <Text style={styles.noticeText}>{statusNotice}</Text>
              <Pressable onPress={() => setStatusNotice(null)} style={styles.dismissBtn}>
                <Text style={styles.dismissBtnText}>OK</Text>
              </Pressable>
            </View>
          ) : null}

          {/* Hero Identity Card */}
          <View style={styles.heroCard}>
            <View style={styles.heroRow}>
              <View style={styles.avatarWrap}>
                {safeAvatarUrl ? (
                  <Image
                    source={{ uri: safeAvatarUrl }}
                    style={styles.googleAvatar}
                    onError={() => setErroredAvatarUrl(safeAvatarUrl)}
                    accessibilityLabel={`${activeProfile.displayName} profile photo`}
                  />
                ) : (
                  <PlayerAvatar
                    avatarId={settings.humanAvatarId}
                    size={64}
                    connectionStatus={
                      isAuthenticated ? (sessionExpired ? 'reconnecting' : 'connected') : undefined
                    }
                  />
                )}
              </View>

              <View style={styles.heroInfo}>
                <View style={styles.badgeRow}>
                  <View
                    style={[
                      styles.accountPill,
                      isAuthenticated && !sessionExpired
                        ? styles.accountPillGoogle
                        : styles.accountPillGuest,
                    ]}
                  >
                    {isAuthenticated ? (
                      <SheepsheadIcon
                        name={sessionExpired ? 'warning' : 'verified'}
                        size={12}
                        color={sessionExpired ? THEME.goldLight : THEME.accentEmeraldText}
                        decorative
                      />
                    ) : null}
                    <Text
                      style={[
                        styles.accountPillText,
                        isAuthenticated && !sessionExpired
                          ? styles.accountPillTextGoogle
                          : styles.accountPillTextGuest,
                      ]}
                    >
                      {isAuthenticated
                        ? sessionExpired
                          ? 'SIGN IN TO SYNC'
                          : `${primaryProviderLabel.toUpperCase()} VERIFIED`
                        : 'GUEST SESSION'}
                    </Text>
                  </View>
                  {playAccount ? (
                    <View style={[styles.accountPill, styles.accountPillPlay]}>
                      <SheepsheadIcon
                        name="play-games"
                        size={12}
                        color={THEME.coachTealText}
                        decorative
                      />
                      <Text style={styles.accountPillTextPlay}>PLAY LINKED</Text>
                    </View>
                  ) : null}
                </View>

                <TextInput
                  id="profile-display-name"
                  value={activeProfile.displayName}
                  onChangeText={handleNameChange}
                  onBlur={handleNameBlur}
                  maxLength={16}
                  autoComplete="nickname"
                  enterKeyHint="done"
                  style={styles.nameInput}
                  placeholder="Your display name"
                  placeholderTextColor={THEME.textMuted}
                  accessibilityLabel="Display name"
                />

                <View style={styles.metaRow}>
                  <Text style={styles.ratingText}>
                    {stats.handsPlayed > 0
                      ? `${stats.handsPlayed} hands · ${winRate}% win`
                      : 'Ready for the table'}
                  </Text>
                  {activeProfile.email ? (
                    <Pressable
                      onPress={() => setRevealEmail((prev) => !prev)}
                      accessibilityRole="button"
                      accessibilityLabel={revealEmail ? 'Hide email address' : 'Show email address'}
                    >
                      <Text style={styles.emailText}>
                        {revealEmail
                          ? activeProfile.email
                          : maskEmailForDisplay(activeProfile.email)}
                        {' · '}
                        {revealEmail ? 'Hide' : 'Show'}
                      </Text>
                    </Pressable>
                  ) : (
                    <Text style={styles.metaMuted}>No account required for bot play</Text>
                  )}
                </View>
              </View>
            </View>

            {activeSummary ? (
              <View style={styles.savedMatchStrip}>
                <View style={styles.savedMatchInfo}>
                  <View style={styles.liveDot} />
                  <Text style={styles.savedMatchText} numberOfLines={1}>
                    Saved for {isGuest ? 'Guest' : activeProfile.displayName}:{' '}
                    {activeSummary.handLabel} · {activeSummary.phaseLabel} ({activeSummary.scoreSummary})
                  </Text>
                </View>
                <Pressable
                  {...getPrefetchPressProps(`/play?mode=${activeMatch!.mode}&resume=1`)}
                  onPress={() => {
                    triggerLightHaptic();
                    preloadCardSounds();
                    const target = `/play?mode=${activeMatch!.mode}&resume=1`;
                    pushRoute(target, {
                      onAfterNavigate:
                        activeMatch!.mode === 'solo-bots'
                          ? () => armSoloBackGuard(target)
                          : undefined,
                    });
                  }}
                  style={styles.inlineResumeBtn}
                >
                  <Text style={styles.inlineResumeText}>Resume →</Text>
                </Pressable>
              </View>
            ) : null}
          </View>

          {/* Main 2-Column Responsive Layout */}
          <View style={[styles.grid, isWide && styles.gridWide]}>
            {/* Left Column: Auth & Linked Accounts */}
            <View style={[styles.col, isWide && styles.colFlex]}>
              {/* Multi-Provider Sign-In Card (Guest view) */}
              {isGuest ? (
                <View style={styles.card}>
                  <Text style={styles.cardKicker}>LOG IN OR SIGN UP</Text>
                  <Heading level={2} style={styles.cardTitle}>Save &amp; Sync Your Account</Heading>
                  <Text style={styles.cardSub}>
                    Sign in to save your career stats, deck preferences, paused games, and play
                    private online tables across all your devices.
                  </Text>

                  <View style={styles.ctaStack}>
                    <Pressable
                      testID="profile-provider-google"
                      onPress={() => handleProviderSignIn('google')}
                      disabled={authBusy}
                      accessibilityRole="button"
                      accessibilityLabel="Continue with Google"
                      style={({ pressed }) => [
                        styles.authPillBtn,
                        authBusy && styles.btnDisabled,
                        pressed && styles.btnPressed,
                      ]}
                    >
                      {authBusy ? (
                        <ActivityIndicator size="small" color={THEME.authSheetPillText} />
                      ) : (
                        <SheepsheadIcon name="provider-google" size={20} decorative />
                      )}
                      <Text style={styles.authPillBtnText}>Continue with Google</Text>
                    </Pressable>

                    <Pressable
                      testID="profile-provider-apple"
                      onPress={() => handleProviderSignIn('apple')}
                      disabled={authBusy}
                      accessibilityRole="button"
                      accessibilityLabel="Continue with Apple"
                      style={({ pressed }) => [
                        styles.authPillBtn,
                        authBusy && styles.btnDisabled,
                        pressed && styles.btnPressed,
                      ]}
                    >
                      {authBusy ? (
                        <ActivityIndicator size="small" color={THEME.authSheetPillText} />
                      ) : (
                        <SheepsheadIcon name="provider-apple" size={20} decorative />
                      )}
                      <Text style={styles.authPillBtnText}>Continue with Apple</Text>
                    </Pressable>

                    {availableProviders.keycloak ? (
                      <Pressable
                        testID="profile-provider-keycloak"
                        onPress={() => handleProviderSignIn('keycloak')}
                        disabled={authBusy}
                        accessibilityRole="button"
                        accessibilityLabel="Continue with Keycloak"
                        style={({ pressed }) => [
                          styles.authPillBtn,
                          authBusy && styles.btnDisabled,
                          pressed && styles.btnPressed,
                        ]}
                      >
                        <SheepsheadIcon
                          name="provider-keycloak"
                          size={20}
                          color={THEME.authSheetPillText}
                          decorative
                        />
                        <Text style={styles.authPillBtnText}>Continue with Keycloak</Text>
                      </Pressable>
                    ) : null}

                    <ChessButton
                      title="Play Bots as Guest"
                      subtitle="No login required · Saved on this device"
                      variant="primary"
                      size="md"
                      {...getPrefetchPressProps('/play?mode=solo-bots')}
                      onPress={() => {
                        triggerLightHaptic();
                        preloadCardSounds();
                        pushRoute('/play?mode=solo-bots', {
                          onAfterNavigate: () => armSoloBackGuard('/play?mode=solo-bots'),
                        });
                      }}
                    />
                  </View>

                  {!authConfig.isBackendConfigured ? (
                    <View style={styles.configNotice}>
                      <View style={styles.configHeaderRow}>
                        <Text style={styles.configTitle}>Sign-In Unavailable</Text>
                      </View>
                      <Text style={styles.configBody}>
                        Account sign-in is not available right now. You can play against bots as a
                        Guest anytime—your progress stays saved on this device.
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : (
                /* Signed-In Linked Accounts Card */
                <View style={styles.card}>
                  <Text style={styles.cardKicker}>CONNECTED ACCOUNTS</Text>
                  <Heading level={2} style={styles.cardTitle}>Identity &amp; Linking</Heading>

                  {/* Primary Connected Account */}
                  <View style={styles.providerRow}>
                    <View style={[styles.providerIcon, styles.primaryProviderIconBg]}>
                      <SheepsheadIcon
                        name={primaryProviderIconName}
                        size={20}
                        color={THEME.authSheetPillText}
                        decorative
                      />
                    </View>
                    <View style={styles.providerInfo}>
                      <Text style={styles.providerName}>{primaryProviderLabel} Account</Text>
                      <Text style={styles.providerSub} numberOfLines={1}>
                        {googleAccount?.verified ? 'Connected' : 'Pending verification'}
                        {activeProfile.email
                          ? ` · ${revealEmail ? activeProfile.email : maskEmailForDisplay(activeProfile.email)}`
                          : ''}
                      </Text>
                    </View>
                    <Pressable
                      onPress={handleSignOut}
                      disabled={authBusy}
                      style={styles.outlineBtn}
                      accessibilityRole="button"
                      accessibilityLabel="Sign out and switch to Guest"
                    >
                      <Text style={styles.outlineBtnText}>Sign Out</Text>
                    </Pressable>
                  </View>

                  {/* Google Play Games Linking */}
                  <View style={styles.providerRow}>
                    <View style={[styles.providerIcon, styles.playIconBg]}>
                      <SheepsheadIcon name="play-games" size={17} color={THEME.textOnAccent} decorative />
                    </View>
                    <View style={styles.providerInfo}>
                      <Text style={styles.providerName}>Google Play Games</Text>
                      <Text style={styles.providerSub} numberOfLines={2}>
                        {playAccount
                          ? `Linked as ${playAccount.gamerTag ?? playAccount.displayName}`
                          : 'Link your Google Play Games gamer tag to your profile'}
                      </Text>
                    </View>
                    {playAccount ? (
                      <Pressable
                        onPress={() => setConfirmUnlinkPlay(true)}
                        disabled={authBusy}
                        style={styles.dangerOutlineBtn}
                        accessibilityRole="button"
                        accessibilityLabel="Unlink Google Play Games"
                      >
                        <Text style={styles.dangerOutlineBtnText}>Unlink</Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        onPress={handleLinkPlay}
                        disabled={authBusy}
                        style={[
                          styles.linkPlayBtn,
                          authBusy && styles.btnDisabled,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Link Google Play Games"
                      >
                        <Text style={styles.linkPlayBtnText}>Link Play</Text>
                      </Pressable>
                    )}
                  </View>

                  {confirmUnlinkPlay ? (
                    <View style={styles.inlineConfirmBox}>
                      <Text style={styles.inlineConfirmText}>
                        Unlink Google Play from this profile? Your Sheepshead stats and saved games
                        stay safe with your Google login.
                      </Text>
                      <View style={styles.inlineConfirmActions}>
                        <Pressable
                          onPress={() => setConfirmUnlinkPlay(false)}
                          style={styles.outlineBtn}
                        >
                          <Text style={styles.outlineBtnText}>Cancel</Text>
                        </Pressable>
                        <Pressable onPress={handleUnlinkPlay} style={styles.dangerSolidBtn}>
                          <Text style={styles.dangerSolidBtnText}>Confirm Unlink</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}

                  <Text style={styles.playNote}>
                    Your Google account keeps your profile in sync across web, Android, and iOS.
                    Linking Google Play Games adds your Play Games badge and gamer tag.
                  </Text>
                </View>
              )}

              {/* Sync & Saved Profiles */}
              <View style={styles.card}>
                <View style={styles.cardHeaderRow}>
                  <View>
                    <Text style={styles.cardKicker}>SYNC &amp; PRIVACY</Text>
                    <Heading level={2} style={styles.cardTitle}>Sync &amp; Security</Heading>
                  </View>
                  {isAuthenticated && authConfig.isBackendConfigured ? (
                    <Pressable
                      onPress={() => {
                        triggerLightHaptic();
                        if (syncStatus === 'session-expired') {
                          handleGoogleSignIn();
                        } else {
                          syncNow();
                        }
                      }}
                      disabled={syncStatus === 'syncing' || authBusy}
                      style={styles.outlineBtn}
                    >
                      <Text style={styles.outlineBtnText}>
                        {syncStatus === 'syncing'
                          ? 'Syncing…'
                          : syncStatus === 'session-expired'
                            ? 'Sign In Again'
                            : 'Sync Now'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                <View style={styles.securityList}>
                  <View style={styles.securityItem}>
                    <View style={styles.securityBulletWrap}>
                      <SuitIcon suit="diamonds" size={9} color={THEME.accentEmeraldText} decorative />
                    </View>
                    <Text style={styles.securityText}>
                      <Text style={styles.securityBold}>Status:</Text> {syncLabel}
                    </Text>
                  </View>
                  <View style={styles.securityItem}>
                    <View style={styles.securityBulletWrap}>
                      <SuitIcon suit="diamonds" size={9} color={THEME.accentEmeraldText} decorative />
                    </View>
                    <Text style={styles.securityText}>
                      <Text style={styles.securityBold}>Private &amp; Protected:</Text> Your sign-in
                      is handled directly through Google, and your email is never shown to other
                      players.
                    </Text>
                  </View>
                  <View style={styles.securityItem}>
                    <View style={styles.securityBulletWrap}>
                      <SuitIcon suit="diamonds" size={9} color={THEME.accentEmeraldText} decorative />
                    </View>
                    <Text style={styles.securityText}>
                      <Text style={styles.securityBold}>Secure Sign-In:</Text> Your account stays
                      protected using your device’s built-in security.
                    </Text>
                  </View>
                  <View style={styles.securityItem}>
                    <View style={styles.securityBulletWrap}>
                      <SuitIcon suit="diamonds" size={9} color={THEME.accentEmeraldText} decorative />
                    </View>
                    <Text style={styles.securityText}>
                      <Text style={styles.securityBold}>Multi-Device Sync:</Text> Hands, stats,
                      and lessons automatically stay up to date across your devices.
                    </Text>
                  </View>
                </View>

                {!isGuest && canImportGuest ? (
                  <View style={styles.inlineConfirmBox}>
                    <Text style={styles.inlineConfirmText}>
                      Guest progress is saved on this device. You can copy your guest stats,
                      lessons, and hands into this Google profile.
                    </Text>
                    <View style={styles.inlineConfirmActions}>
                      <Pressable
                        onPress={() => {
                          triggerLightHaptic();
                          requestGuestImport();
                        }}
                        disabled={authBusy}
                        style={styles.outlineBtn}
                        accessibilityRole="button"
                        accessibilityLabel="Import guest progress into this profile"
                      >
                        <Text style={styles.outlineBtnText}>Import Guest Progress…</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                {isAuthenticated &&
                authConfig.isBackendConfigured &&
                syncStatus !== 'session-expired' ? (
                  confirmRevokeOthers ? (
                    <View style={styles.inlineConfirmBox}>
                      <Text style={styles.inlineConfirmText}>
                        Sign out all other browsers and devices currently logged into this Google
                        profile? This device stays signed in.
                      </Text>
                      <View style={styles.inlineConfirmActions}>
                        <Pressable
                          onPress={() => setConfirmRevokeOthers(false)}
                          accessibilityRole="button"
                          accessibilityLabel="Cancel signing out other devices"
                          style={styles.outlineBtn}
                        >
                          <Text style={styles.outlineBtnText}>Cancel</Text>
                        </Pressable>
                        <Pressable
                          onPress={handleRevokeOtherSessions}
                          disabled={authBusy}
                          accessibilityRole="button"
                          accessibilityLabel="Sign out other devices"
                          style={styles.dangerSolidBtn}
                        >
                          <Text style={styles.dangerSolidBtnText}>Sign Out Others</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : (
                    <Pressable
                      onPress={() => setConfirmRevokeOthers(true)}
                      disabled={authBusy}
                      style={styles.outlineBtn}
                      accessibilityRole="button"
                      accessibilityLabel="Sign out other devices"
                    >
                      <Text style={styles.outlineBtnText}>Sign Out Other Devices…</Text>
                    </Pressable>
                  )
                ) : null}

                {/* Switch between remembered profiles */}
                {profiles.length > 1 ? (
                  <View style={styles.switcherWrap}>
                    <Text style={styles.subLabel}>Remembered Profiles on This Device</Text>
                    {profiles.map((p) => {
                      const active = p.id === activeProfile.id;
                      const pGoogle = getLinkedAccount(p, 'google');
                      const pPlay = getLinkedAccount(p, 'google-play');
                      return (
                        <Pressable
                          key={p.id}
                          onPress={() => {
                            if (active) return;
                            triggerLightHaptic();
                            switchToProfile(p.id);
                          }}
                          style={[styles.profileRow, active && styles.profileRowActive]}
                        >
                          <View style={styles.profileRowLeft}>
                            <Text style={styles.profileRowName}>{p.displayName}</Text>
                            <Text style={styles.profileRowMeta}>
                              {p.id === GUEST_PROFILE_ID
                                ? 'Guest · Local'
                                : pGoogle?.verified
                                  ? `Google${pPlay ? ' + Play' : ''}`
                                  : 'Saved Profile'}
                              {' · '}
                              {p.stats.handsPlayed} hands
                            </Text>
                          </View>
                          <Text style={active ? styles.activeTag : styles.switchTag}>
                            {active ? 'ACTIVE' : 'Switch →'}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}

                {/* Right-to-erasure account deletion */}
                {!isGuest ? (
                  <View style={styles.dangerZone}>
                    {confirmDelete ? (
                      <View style={styles.inlineConfirmBox}>
                        <Text style={styles.inlineConfirmText}>
                          Permanently delete this profile, your Google Play link, stats, and all
                          saved game data? This cannot be undone.
                        </Text>
                        <View style={styles.inlineConfirmActions}>
                          <Pressable
                            onPress={() => setConfirmDelete(false)}
                            accessibilityRole="button"
                            accessibilityLabel="Keep account"
                            style={styles.outlineBtn}
                          >
                            <Text style={styles.outlineBtnText}>Keep Account</Text>
                          </Pressable>
                          <Pressable
                            onPress={handleDeleteAccount}
                            accessibilityRole="button"
                            accessibilityLabel="Delete Forever"
                            style={styles.dangerSolidBtn}
                          >
                            <Text style={styles.dangerSolidBtnText}>Delete Forever</Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : (
                      <Pressable
                        onPress={() => setConfirmDelete(true)}
                        style={styles.deleteLinkBtn}
                        accessibilityRole="button"
                        accessibilityLabel="Delete account and saved data"
                      >
                        <Text style={styles.deleteLinkText}>Delete Account &amp; Data…</Text>
                      </Pressable>
                    )}
                  </View>
                ) : null}
              </View>
            </View>

            {/* Right Column: Career Stats */}
            <View style={[styles.col, isWide && styles.colFlex]}>
              <View style={styles.card}>
                <Text style={styles.cardKicker}>LIFETIME RECORD</Text>
                <Heading level={2} style={styles.cardTitle}>Career Stats</Heading>
                <Text style={styles.cardSub}>
                  Tracked across Online and Solo vs. Bots matches (Auto-Play excluded) and saved with your active
                  profile.
                </Text>

                <ChessButton
                  title="Game History & Hand Review →"
                  variant="secondary"
                  size="sm"
                  icon="history"
                  {...getPrefetchPressProps('/history')}
                  onPress={() => {
                    triggerLightHaptic();
                    pushRoute('/history');
                  }}
                  style={{ alignSelf: 'flex-start', marginBottom: 12 }}
                />

                <View style={styles.statGrid}>
                  <View style={styles.statTile}>
                    <Text style={styles.statValue}>{stats.handsPlayed}</Text>
                    <Text style={styles.statLabel}>Hands Played</Text>
                  </View>
                  <View style={styles.statTile}>
                    <Text style={[styles.statValue, { color: THEME.accentEmeraldText }]}>
                      {winRate}%
                    </Text>
                    <Text style={styles.statLabel}>Win Rate</Text>
                  </View>
                  <View style={styles.statTile}>
                    <Text style={[styles.statValue, { color: THEME.gold }]}>
                      {formatSignedScore(stats.netScore)}
                    </Text>
                    <Text style={styles.statLabel}>Net Score</Text>
                  </View>
                  <View style={styles.statTile}>
                    <Text style={styles.statValue}>{pickRate}%</Text>
                    <Text style={styles.statLabel}>Pick Rate ({pickWinRate}% W)</Text>
                  </View>
                  <View style={styles.statTile}>
                    <Text style={styles.statValue}>
                      {stats.soloWins}/{stats.solos}
                    </Text>
                    <Text style={styles.statLabel}>Solos Won</Text>
                  </View>
                  <View style={styles.statTile}>
                    <Text style={styles.statValue}>{stats.leastersWon}</Text>
                    <Text style={styles.statLabel}>Leasters Won</Text>
                  </View>
                  <View style={styles.statTile}>
                    <Text style={styles.statValue}>{formatSignedScore(stats.bestHandScore)}</Text>
                    <Text style={styles.statLabel}>Best Hand</Text>
                  </View>
                  <View style={styles.statTile}>
                    <Text style={styles.statValue}>
                      {stats.currentStreak} / {stats.bestStreak}
                    </Text>
                    <Text style={styles.statLabel}>Streak (Now / Best)</Text>
                  </View>
                </View>

                <View style={styles.profileLinksRow}>
                  <ChessButton
                    title="Bots & Rules"
                    variant="secondary"
                    size="sm"
                    {...getPrefetchPressProps('/settings?tab=rules')}
                    onPress={() => pushRoute('/settings?tab=rules')}
                    style={{ flex: 1 }}
                  />
                  <ChessButton
                    title="Coach Academy"
                    variant="secondary"
                    size="sm"
                    {...getPrefetchPressProps('/training')}
                    onPress={() => pushRoute('/training')}
                    style={{ flex: 1 }}
                  />
                </View>
              </View>
            </View>
          </View>
        </View>
      </ScrollView>
      </View>

      {/* Guest Progress Import Modal */}
      <AppModal
        visible={pendingGuestImport !== null}
        title="Import Your Guest Progress?"
        transparent
        animationType="fade"
        onRequestClose={() => resolveGuestImport(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.cardKicker}>WELCOME, {pendingGuestImport?.targetProfileName.toUpperCase()}</Text>
            <Heading level={1} style={styles.modalTitle}>Import Your Guest Progress?</Heading>
            <Text style={styles.modalBody}>
              {pendingGuestImport && pendingGuestImport.targetHandsPlayed > 0
                ? 'We found existing progress played as Guest on this device. Importing will add those guest hands to your profile and copy your guest stats and lessons.'
                : 'We found existing progress played as Guest on this device. Would you like to copy it into your Google profile?'}
            </Text>

            {pendingGuestImport ? (
              <View style={styles.importSummaryBox}>
                <Text style={styles.importSummaryLine}>
                  • Rating: {pendingGuestImport.guestRating}
                </Text>
                <Text style={styles.importSummaryLine}>
                  • Hands played: {pendingGuestImport.guestHandsPlayed}
                </Text>
                <Text style={styles.importSummaryLine}>
                  • Academy lessons completed: {pendingGuestImport.guestLessonsCount}/5
                </Text>
                {pendingGuestImport.guestHasActiveMatch ? (
                  <Text style={styles.importSummaryLine}>• Saved match in progress</Text>
                ) : null}
              </View>
            ) : null}

            <View style={styles.modalActions}>
              <ChessButton
                title="Import Guest Progress"
                variant="primary"
                size="md"
                onPress={() => {
                  triggerLightHaptic();
                  resolveGuestImport(true);
                }}
              />
              <ChessButton
                title="Start Fresh on Google Profile"
                variant="secondary"
                size="md"
                onPress={() => {
                  triggerLightHaptic();
                  resolveGuestImport(false);
                }}
              />
            </View>
          </View>
        </View>
      </AppModal>
    </SafeAreaView>
  );
}

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: THEME.bgDeep,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: THEME.bgInset,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
    gap: 10,
  },
  backBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
  },
  backText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  headerTitle: {
    flex: 1,
    color: THEME.textPrimary,
    fontSize: 16,
    fontWeight: '900',
    textAlign: 'center',
  },
  scroll: {
    flexGrow: 1,
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 16,
  },
  container: {
    width: '100%',
    maxWidth: 940,
    gap: 14,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: THEME.dangerSubtle,
    borderWidth: 1,
    borderColor: THEME.dangerBorder,
    borderRadius: 12,
    padding: 12,
  },
  bannerTextWrap: {
    flex: 1,
    gap: 2,
  },
  errorTitle: {
    color: THEME.dangerText,
    fontSize: 12.5,
    fontWeight: '800',
  },
  errorBody: {
    color: THEME.textPrimary,
    fontSize: 12.5,
    lineHeight: 17,
  },
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: THEME.accentEmeraldSubtle,
    borderWidth: 1,
    borderColor: THEME.accentEmerald,
    borderRadius: 12,
    padding: 12,
  },
  noticeText: {
    flex: 1,
    color: THEME.textPrimary,
    fontSize: 12.5,
    lineHeight: 17,
  },
  dismissBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    backgroundColor: THEME.bgCardElevated,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
  },
  dismissBtnText: {
    color: THEME.textPrimary,
    fontSize: 11.5,
    fontWeight: '800',
  },
  heroCard: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 16,
    overflow: 'hidden',
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
  },
  avatarWrap: {
    width: 64,
    height: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleAvatar: {
    width: 64,
    height: 64,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: THEME.accentEmerald,
  },
  heroInfo: {
    flex: 1,
    gap: 6,
    minWidth: 0,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  accountPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  accountPillGoogle: {
    backgroundColor: THEME.accentEmeraldSubtle,
    borderColor: THEME.accentEmerald,
  },
  accountPillGuest: {
    backgroundColor: THEME.bgInset,
    borderColor: THEME.borderStrong,
  },
  accountPillPlay: {
    backgroundColor: THEME.coachSubtle,
    borderColor: THEME.coachTeal,
  },
  accountPillText: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.7,
  },
  accountPillTextGoogle: {
    color: THEME.accentEmeraldText,
  },
  accountPillTextGuest: {
    color: THEME.textSecondary,
  },
  accountPillTextPlay: {
    color: THEME.coachTealText,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.7,
  },
  nameInput: {
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderInteractive,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 7,
    color: THEME.textPrimary,
    fontSize: 17,
    fontWeight: '800',
    maxWidth: 280,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  ratingText: {
    color: THEME.gold,
    fontSize: 12.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  emailText: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  metaMuted: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  savedMatchStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: THEME.bgFelt,
    borderTopWidth: 1,
    borderTopColor: THEME.feltBorder,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  savedMatchInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: THEME.accentEmeraldText,
  },
  savedMatchText: {
    flex: 1,
    color: THEME.textPrimary,
    fontSize: 12.5,
    fontWeight: '700',
  },
  inlineResumeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    backgroundColor: THEME.actionPrimary,
  },
  inlineResumeText: {
    color: THEME.textOnAccent,
    fontSize: 12,
    fontWeight: '900',
  },
  grid: {
    gap: 14,
  },
  gridWide: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  col: {
    gap: 14,
  },
  colFlex: {
    flex: 1,
  },
  card: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 14,
    padding: 16,
    gap: 10,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardKicker: {
    color: THEME.gold,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.0,
  },
  cardTitle: {
    color: THEME.textPrimary,
    fontSize: 18,
    fontWeight: '900',
  },
  cardSub: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  ctaStack: {
    gap: 10,
    marginTop: 4,
  },
  authPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 11,
    minHeight: 50,
    backgroundColor: THEME.authSheetPillBg,
    borderWidth: 1,
    borderColor: THEME.authSheetPillBorder,
    borderRadius: 999,
    paddingVertical: 12,
    paddingHorizontal: 18,
  },
  authPillBtnText: {
    color: THEME.authSheetPillText,
    fontSize: 15,
    fontWeight: '700',
  },
  primaryProviderIconBg: {
    backgroundColor: THEME.authSheetPillBg,
    borderWidth: 1,
    borderColor: THEME.authSheetPillBorder,
  },
  configNotice: {
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    borderRadius: 10,
    padding: 11,
    gap: 6,
    marginTop: 4,
  },
  configHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  configTitle: {
    color: THEME.goldLight,
    fontSize: 12,
    fontWeight: '800',
  },
  configBody: {
    color: THEME.textSecondary,
    fontSize: 11.5,
    lineHeight: 16,
  },
  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 11,
    padding: 11,
  },
  providerIcon: {
    width: 36,
    height: 36,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleIconBg: {
    backgroundColor: THEME.brandGoogleBg,
  },
  playIconBg: {
    backgroundColor: THEME.brandPlayBg,
  },
  playIconText: {
    color: THEME.textOnAccent,
    fontSize: 15,
    fontWeight: '900',
  },
  providerInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  providerName: {
    color: THEME.textPrimary,
    fontSize: 13.5,
    fontWeight: '800',
  },
  providerSub: {
    color: THEME.textSecondary,
    fontSize: 11.5,
    lineHeight: 15,
  },
  linkPlayBtn: {
    backgroundColor: THEME.brandPlayBg,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  linkPlayBtnText: {
    color: THEME.textOnAccent,
    fontSize: 12,
    fontWeight: '800',
  },
  outlineBtn: {
    backgroundColor: THEME.bgCardElevated,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
  },
  outlineBtnText: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  dangerOutlineBtn: {
    backgroundColor: THEME.dangerSubtle,
    borderWidth: 1,
    borderColor: THEME.dangerAction,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
  },
  dangerOutlineBtnText: {
    color: THEME.dangerText,
    fontSize: 12,
    fontWeight: '800',
  },
  dangerSolidBtn: {
    backgroundColor: THEME.dangerAction,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  dangerSolidBtnText: {
    color: THEME.textOnAccent,
    fontSize: 12,
    fontWeight: '800',
  },
  inlineConfirmBox: {
    backgroundColor: THEME.dangerSubtle,
    borderWidth: 1,
    borderColor: THEME.dangerBorder,
    borderRadius: 10,
    padding: 11,
    gap: 8,
  },
  inlineConfirmText: {
    color: THEME.textPrimary,
    fontSize: 12,
    lineHeight: 17,
  },
  inlineConfirmActions: {
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'flex-end',
  },
  playNote: {
    color: THEME.textMuted,
    fontSize: 11.5,
    lineHeight: 16,
  },
  securityList: {
    gap: 7,
  },
  securityItem: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
  },
  securityBulletWrap: {
    marginTop: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  securityText: {
    flex: 1,
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  securityBold: {
    color: THEME.textPrimary,
    fontWeight: '800',
  },
  switcherWrap: {
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
    paddingTop: 10,
    gap: 7,
  },
  subLabel: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  profileRowActive: {
    borderColor: THEME.accentEmerald,
    backgroundColor: THEME.accentEmeraldSubtle,
  },
  profileRowLeft: {
    gap: 2,
  },
  profileRowName: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '800',
  },
  profileRowMeta: {
    color: THEME.textMuted,
    fontSize: 12,
  },
  activeTag: {
    color: THEME.accentEmeraldText,
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  switchTag: {
    color: THEME.goldLight,
    fontSize: 11.5,
    fontWeight: '800',
  },
  dangerZone: {
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
    paddingTop: 10,
    alignItems: 'flex-start',
  },
  deleteLinkBtn: {
    paddingVertical: 4,
  },
  deleteLinkText: {
    color: THEME.dangerText,
    fontSize: 12,
    fontWeight: '700',
  },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 9,
    marginTop: 2,
  },
  statTile: {
    flexBasis: '47%',
    flexGrow: 1,
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    padding: 12,
    gap: 2,
  },
  statValue: {
    color: THEME.textPrimary,
    fontSize: 20,
    fontFamily: FONT_FAMILY.display,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  statLabel: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  profileLinksRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  btnPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.99 }],
  },
  btnDisabled: {
    opacity: 0.6,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: THEME.backdrop,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 430,
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 16,
    padding: 18,
    gap: 10,
  },
  modalTitle: {
    color: THEME.textPrimary,
    fontSize: 20,
    fontWeight: '900',
  },
  modalBody: {
    color: THEME.textSecondary,
    fontSize: 13.5,
    lineHeight: 19,
  },
  importSummaryBox: {
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    padding: 12,
    gap: 4,
  },
  importSummaryLine: {
    color: THEME.goldLight,
    fontSize: 12.5,
    fontWeight: '700',
  },
  modalActions: {
    gap: 9,
    marginTop: 6,
  },
});
