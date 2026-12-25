import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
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
import { ChessButton } from '../components/ui/ChessButton';
import { getTierForRating } from '../engine/bots';
import { describeActiveMatch } from '../engine/matchSession';
import {
  getLinkedAccount,
  GUEST_PROFILE_ID,
  maskEmailForDisplay,
  sanitizeGoogleAvatarUrl,
} from '../engine/profiles';
import { useActiveMatch } from '../state/ActiveMatchContext';
import { useAuth } from '../state/AuthContext';
import { useGameSettings } from '../state/GameSettingsContext';
import { THEME } from '../theme/colors';
import { triggerLightHaptic } from '../utils/haptics';
import { preloadCardSounds } from '../utils/sounds';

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
    authBusy,
    authError,
    syncStatus,
    lastSyncedAt,
    hasUnsyncedChanges,
    canImportGuest,
    pendingGuestImport,
    clearAuthError,
    signInWithGoogle,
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
  const [showSetupInfo, setShowSetupInfo] = useState(false);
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

  const googleAccount = getLinkedAccount(activeProfile, 'google');
  const playAccount = getLinkedAccount(activeProfile, 'google-play');
  const humanTier = getTierForRating(settings.humanRating);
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
          ? 'Session expired (sign in again to resume sync)'
          : syncStatus === 'offline'
            ? hasUnsyncedChanges
              ? 'Offline (changes queued locally)'
              : 'Offline (saved locally)'
            : syncStatus === 'error'
              ? 'Sync retry pending'
              : syncStatus === 'local-only'
                ? 'Stored locally on device'
                : 'Ready to sync';

  const handleGoogleSignIn = async () => {
    triggerLightHaptic();
    setStatusNotice(null);
    clearAuthError();
    const res = await signInWithGoogle('/profile');
    if (res.ok && !res.redirected) {
      setStatusNotice('Signed in with Google. Your profile and game state are now remembered.');
    }
  };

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
          ? `Signed out ${count} other active session${count === 1 ? '' : 's'}.`
          : 'No other active sessions were found.',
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
      <View style={styles.header}>
        <Pressable
          onPress={() => {
            triggerLightHaptic();
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/');
            }
          }}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Back to Lobby"
        >
          <Text style={styles.backText}>← Back</Text>
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {isMobile ? 'Account' : 'Player Profile & Accounts'}
        </Text>
        <ChessButton
          title={activeMatch ? 'Resume →' : 'Play Bots →'}
          variant="primary"
          size="sm"
          onPress={() => {
            triggerLightHaptic();
            preloadCardSounds();
            if (activeMatch) {
              router.push(`/play?mode=${activeMatch.mode}&resume=1`);
            } else {
              router.push('/play?mode=solo-bots');
            }
          }}
        />
      </View>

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
                <Text style={styles.errorTitle}>Session Expired — Not Syncing</Text>
                <Text style={styles.errorBody}>
                  Your Google session on this browser ended or was signed out. Games played here are
                  only saved locally until you sign in again.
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
            <View style={styles.noticeBanner}>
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
                          ? '⚠ SIGN IN TO SYNC'
                          : '✓ GOOGLE VERIFIED'
                        : 'GUEST SESSION'}
                    </Text>
                  </View>
                  {playAccount ? (
                    <View style={[styles.accountPill, styles.accountPillPlay]}>
                      <Text style={styles.accountPillTextPlay}>🎮 PLAY LINKED</Text>
                    </View>
                  ) : null}
                </View>

                <TextInput
                  id="profile-display-name"
                  value={activeProfile.displayName}
                  onChangeText={handleNameChange}
                  onBlur={handleNameBlur}
                  maxLength={16}
                  style={styles.nameInput}
                  placeholder="Your display name"
                  placeholderTextColor={THEME.textMuted}
                  accessibilityLabel="Display name"
                />

                <View style={styles.metaRow}>
                  <Text style={styles.ratingText}>
                    {humanTier.label} · {settings.humanRating}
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
                  onPress={() => {
                    triggerLightHaptic();
                    preloadCardSounds();
                    router.push(`/play?mode=${activeMatch!.mode}&resume=1`);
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
              {/* Google Sign-In Card (Guest view) */}
              {isGuest ? (
                <View style={styles.card}>
                  <Text style={styles.cardKicker}>SAVE & REMEMBER PROGRESS</Text>
                  <Text style={styles.cardTitle}>Sign in with Google</Text>
                  <Text style={styles.cardSub}>
                    Create your player profile using Google OAuth 2.0 to remember your rating,
                    adaptive bot memory, career stats, deck preferences, and paused games across
                    sessions and devices.
                  </Text>

                  <View style={styles.ctaStack}>
                    <Pressable
                      onPress={handleGoogleSignIn}
                      disabled={authBusy}
                      accessibilityRole="button"
                      accessibilityLabel="Continue with Google OAuth"
                      style={({ pressed }) => [
                        styles.googleBtn,
                        authBusy && styles.btnDisabled,
                        pressed && styles.btnPressed,
                      ]}
                    >
                      {authBusy ? (
                        <ActivityIndicator size="small" color="#1F2937" />
                      ) : (
                        <View style={styles.googleLogoBadge}>
                          <Text style={styles.googleLogoText}>G</Text>
                        </View>
                      )}
                      <Text style={styles.googleBtnText}>
                        {authBusy ? 'Connecting to Google…' : 'Continue with Google'}
                      </Text>
                    </Pressable>

                    <ChessButton
                      title="Play Bots as Guest"
                      subtitle="No login required · Saved on this device"
                      variant="primary"
                      size="md"
                      onPress={() => {
                        triggerLightHaptic();
                        preloadCardSounds();
                        router.push('/play?mode=solo-bots');
                      }}
                    />
                  </View>

                  {!authConfig.isGoogleOAuthConfigured || !authConfig.isBackendConfigured ? (
                    <View style={styles.configNotice}>
                      <View style={styles.configHeaderRow}>
                        <Text style={styles.configTitle}>OAuth Configuration Pending</Text>
                        <Pressable onPress={() => setShowSetupInfo((v) => !v)}>
                          <Text style={styles.configToggle}>
                            {showSetupInfo ? 'Hide details' : 'Setup steps'}
                          </Text>
                        </Pressable>
                      </View>
                      <Text style={styles.configBody}>
                        Live Google OAuth is disabled until client credentials and the Auth API
                        URL are configured. Guest bot play works immediately offline.
                      </Text>
                      {showSetupInfo ? (
                        <View style={styles.configChecklist}>
                          <Text style={styles.configCode}>
                            Missing: {authConfig.missingConfigKeys.join(', ')}
                          </Text>
                          <Text style={styles.configStep}>
                            1. Copy .env.example → .env.local and add your Google OAuth Client ID.
                          </Text>
                          <Text style={styles.configStep}>
                            2. Start the Auth API (npm run server) with GOOGLE_CLIENT_SECRET &amp; SESSION_SECRET kept strictly server-side.
                          </Text>
                          <Text style={styles.configStep}>
                            3. See docs/auth-and-profiles.md for redirect URIs &amp; Play Games setup.
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ) : (
                /* Signed-In Linked Accounts Card */
                <View style={styles.card}>
                  <Text style={styles.cardKicker}>CONNECTED ACCOUNTS</Text>
                  <Text style={styles.cardTitle}>Identity &amp; Linking</Text>

                  {/* Google Primary Account */}
                  <View style={styles.providerRow}>
                    <View style={[styles.providerIcon, styles.googleIconBg]}>
                      <Text style={styles.googleLogoText}>G</Text>
                    </View>
                    <View style={styles.providerInfo}>
                      <Text style={styles.providerName}>Google Account</Text>
                      <Text style={styles.providerSub} numberOfLines={1}>
                        {googleAccount?.verified ? 'Verified OAuth 2.0' : 'Unverified'}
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
                      <Text style={styles.playIconText}>▶</Text>
                    </View>
                    <View style={styles.providerInfo}>
                      <Text style={styles.providerName}>Google Play Games</Text>
                      <Text style={styles.providerSub} numberOfLines={2}>
                        {playAccount
                          ? `Linked as ${playAccount.gamerTag ?? playAccount.displayName} (ID: ${playAccount.providerAccountId.slice(0, 12)}…)`
                          : Platform.OS === 'android'
                            ? 'Link your Play Games gamer tag & cross-device identity'
                            : 'Link via Google Play Games OAuth (games_lite scope)'}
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
                        Unlink Google Play from this profile? Your Sheepshead ratings and saved games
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
                    Your Google account is your unified cross-platform identity across Android, Web,
                    and iOS. Linking Google Play Games optionally attaches your Play Games player ID
                    and gamer tag using the least-privilege <Text style={styles.mono}>games_lite</Text>{' '}
                    OAuth scope.
                  </Text>
                </View>
              )}

              {/* Sync & Saved Profiles */}
              <View style={styles.card}>
                <View style={styles.cardHeaderRow}>
                  <View>
                    <Text style={styles.cardKicker}>PERSISTENCE &amp; PRIVACY</Text>
                    <Text style={styles.cardTitle}>Sync &amp; Security</Text>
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
                    <Text style={styles.securityBullet}>●</Text>
                    <Text style={styles.securityText}>
                      <Text style={styles.securityBold}>Status:</Text> {syncLabel}
                    </Text>
                  </View>
                  <View style={styles.securityItem}>
                    <Text style={styles.securityBullet}>●</Text>
                    <Text style={styles.securityText}>
                      <Text style={styles.securityBold}>OAuth 2.0 + PKCE (S256):</Text> CSRF state,
                      replay nonce, and server-side RS256 JWKS verification. No client secrets in the
                      app bundle.
                    </Text>
                  </View>
                  <View style={styles.securityItem}>
                    <Text style={styles.securityBullet}>●</Text>
                    <Text style={styles.securityText}>
                      <Text style={styles.securityBold}>Safe Storage:</Text>{' '}
                      {Platform.OS === 'web'
                        ? 'Web sessions use HttpOnly, SameSite=Lax cookies—never localStorage tokens.'
                        : 'Native session tokens are encrypted in iOS Keychain / Android Keystore.'}
                    </Text>
                  </View>
                  <View style={styles.securityItem}>
                    <Text style={styles.securityBullet}>●</Text>
                    <Text style={styles.securityText}>
                      <Text style={styles.securityBold}>Multi-Device Sync:</Text> Hands, rating, and
                      lessons automatically reconcile across browsers and tabs without losing
                      progress.
                    </Text>
                  </View>
                </View>

                {!isGuest && canImportGuest ? (
                  <View style={styles.inlineConfirmBox}>
                    <Text style={styles.inlineConfirmText}>
                      Guest progress is saved on this device. You can copy your guest rating,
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
                          style={styles.outlineBtn}
                        >
                          <Text style={styles.outlineBtnText}>Cancel</Text>
                        </Pressable>
                        <Pressable
                          onPress={handleRevokeOtherSessions}
                          disabled={authBusy}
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
                          Permanently delete this profile, linked Google Play reference, rating, and
                          all saved game data? This cannot be undone.
                        </Text>
                        <View style={styles.inlineConfirmActions}>
                          <Pressable
                            onPress={() => setConfirmDelete(false)}
                            style={styles.outlineBtn}
                          >
                            <Text style={styles.outlineBtnText}>Keep Account</Text>
                          </Pressable>
                          <Pressable
                            onPress={handleDeleteAccount}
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
                <Text style={styles.cardTitle}>Career Stats</Text>
                <Text style={styles.cardSub}>
                  Tracked in Solo vs. Bots matches (Auto-Sim excluded) and saved with your active
                  profile.
                </Text>

                <View style={styles.statGrid}>
                  <View style={styles.statTile}>
                    <Text style={styles.statValue}>{stats.handsPlayed}</Text>
                    <Text style={styles.statLabel}>Hands Played</Text>
                  </View>
                  <View style={styles.statTile}>
                    <Text style={[styles.statValue, { color: THEME.chessGreenLight }]}>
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
                    title="Customize Bots & Rules"
                    variant="secondary"
                    size="sm"
                    onPress={() => router.push('/settings?tab=cpu')}
                    style={{ flex: 1 }}
                  />
                  <ChessButton
                    title="Coach Academy"
                    variant="secondary"
                    size="sm"
                    onPress={() => router.push('/training')}
                    style={{ flex: 1 }}
                  />
                </View>
              </View>
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Guest Progress Import Modal */}
      <Modal
        visible={pendingGuestImport !== null}
        transparent
        animationType="fade"
        onRequestClose={() => resolveGuestImport(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.cardKicker}>WELCOME, {pendingGuestImport?.targetProfileName.toUpperCase()}</Text>
            <Text style={styles.modalTitle}>Import Your Guest Progress?</Text>
            <Text style={styles.modalBody}>
              {pendingGuestImport && pendingGuestImport.targetHandsPlayed > 0
                ? 'We found existing progress played as Guest on this device. Importing will add those guest hands to your profile and copy your guest rating and lessons.'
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
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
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
    backgroundColor: 'rgba(202, 52, 49, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(202, 52, 49, 0.7)',
    borderRadius: 12,
    padding: 12,
  },
  bannerTextWrap: {
    flex: 1,
    gap: 2,
  },
  errorTitle: {
    color: '#FCA5A5',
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
    backgroundColor: 'rgba(129, 182, 76, 0.16)',
    borderWidth: 1,
    borderColor: THEME.chessGreen,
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
    borderColor: THEME.chessGreen,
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
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  accountPillGoogle: {
    backgroundColor: 'rgba(129, 182, 76, 0.16)',
    borderColor: THEME.chessGreen,
  },
  accountPillGuest: {
    backgroundColor: THEME.bgInset,
    borderColor: THEME.borderStrong,
  },
  accountPillPlay: {
    backgroundColor: 'rgba(27, 173, 166, 0.18)',
    borderColor: THEME.coachTeal,
  },
  accountPillText: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.7,
  },
  accountPillTextGoogle: {
    color: THEME.chessGreenLight,
  },
  accountPillTextGuest: {
    color: THEME.textSecondary,
  },
  accountPillTextPlay: {
    color: '#5EEAD4',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.7,
  },
  nameInput: {
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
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
    backgroundColor: THEME.chessGreenLight,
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
    backgroundColor: THEME.chessGreen,
  },
  inlineResumeText: {
    color: '#FFFFFF',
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
  googleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderBottomWidth: 3,
    borderBottomColor: '#CBD5E1',
  },
  googleLogoBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleLogoText: {
    color: '#2563EB',
    fontSize: 15,
    fontWeight: '900',
  },
  googleBtnText: {
    color: '#1F2937',
    fontSize: 15,
    fontWeight: '800',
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
  configToggle: {
    color: THEME.chessGreenLight,
    fontSize: 11.5,
    fontWeight: '800',
  },
  configBody: {
    color: THEME.textSecondary,
    fontSize: 11.5,
    lineHeight: 16,
  },
  configChecklist: {
    gap: 4,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
  },
  configCode: {
    color: '#FDE68A',
    fontSize: 11,
    fontWeight: '700',
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
  },
  configStep: {
    color: THEME.textMuted,
    fontSize: 11,
    lineHeight: 15.5,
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
    backgroundColor: '#FFFFFF',
  },
  playIconBg: {
    backgroundColor: '#01875F',
  },
  playIconText: {
    color: '#FFFFFF',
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
    backgroundColor: '#01875F',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  linkPlayBtnText: {
    color: '#FFFFFF',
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
    backgroundColor: 'rgba(202, 52, 49, 0.12)',
    borderWidth: 1,
    borderColor: THEME.crimson,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
  },
  dangerOutlineBtnText: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '800',
  },
  dangerSolidBtn: {
    backgroundColor: THEME.crimson,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  dangerSolidBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  inlineConfirmBox: {
    backgroundColor: 'rgba(202, 52, 49, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(202, 52, 49, 0.6)',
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
  mono: {
    color: THEME.textSecondary,
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
  },
  securityList: {
    gap: 7,
  },
  securityItem: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
  },
  securityBullet: {
    color: THEME.chessGreenLight,
    fontSize: 9,
    marginTop: 4,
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
    fontSize: 11,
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
    borderColor: THEME.chessGreen,
    backgroundColor: 'rgba(129, 182, 76, 0.12)',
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
    fontSize: 11,
  },
  activeTag: {
    color: THEME.chessGreenLight,
    fontSize: 10.5,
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
    color: '#F87171',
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
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  statLabel: {
    color: THEME.textMuted,
    fontSize: 11,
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
    backgroundColor: 'rgba(18, 17, 15, 0.85)',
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
