import { router, useFocusEffect } from 'expo-router';
import React, { useState } from 'react';
import {
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PlayerAvatar } from '../components/avatars/PlayerAvatar';
import { DECK_STYLES } from '../components/cards/deckStyles';
import { isGeometricDeckStyle, SuitIcon } from '../components/cards/SuitIcon';
import { SvgCard } from '../components/cards/SvgCard';
import { AbandonMatchModal } from '../components/game/AbandonMatchModal';
import { APP_NAME, APP_SUBTITLE, AppLogo } from '../components/ui/AppLogo';
import { ChessButton } from '../components/ui/ChessButton';
import { Heading } from '../components/ui/Heading';
import { SheepsheadIcon } from '../components/ui/SheepsheadIcon';
import { VersionFooter } from '../components/ui/VersionInfoCard';
import {
  ACADEMY_LESSON_SUMMARIES,
  getFirstUncompletedLessonSummary,
  normalizeCompletedLessonIds,
} from '../engine/academyMeta';
import { getCard, getSuitColors } from '../engine/cards';
import { describeActiveMatch } from '../engine/matchSession';
import { getAuthProviderLabel, getLinkedAccount, getPrimaryAuthProvider } from '../engine/profiles';
import { useActiveMatch } from '../state/ActiveMatchContext';
import { useAppCompatibility } from '../state/AppCompatibilityContext';
import { useAuth } from '../state/AuthContext';
import { useGameSettings } from '../state/GameSettingsContext';
import type { ThemePalette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { armSoloBackGuard } from '../utils/soloBackGuard';
import { triggerLightHaptic } from '../utils/haptics';
import {
  getCoachModeIconName,
  getSoundIconName,
  getTalkIconName,
  getThemeIconName,
} from '../utils/sheepsheadIcons';
import { playSound, preloadCardSounds } from '../utils/sounds';
import { usePageTitle } from '../utils/usePageTitle';
import { loadLocalHandHistorySummaries } from '../utils/handHistoryStore';

const HERO_QUEENS = [
  getCard('Q-clubs'),
  getCard('Q-spades'),
  getCard('Q-hearts'),
  getCard('Q-diamonds'),
];

export default function HomeScreen() {
  usePageTitle('The Sheepshead Fold');
  const { theme: THEME, themeMode, resolvedTheme, cycleThemeMode } = useTheme();
  const styles = useThemedStyles(createStyles);
  const {
    settings,
    setPlayerCount,
    toggleTips,
    toggleSound,
    toggleBotBanter,
    setDeckStyle,
    toggleDeckColorMode,
  } = useGameSettings();
  const { activeMatch, hydrated: matchHydrated, clearActiveMatch } = useActiveMatch();
  const { activeProfile, isAuthenticated, isGuest, sessionExpired, refreshProfile, openAuthSheet } = useAuth();
  const { updateRecommended, updateRequired, recommendedDismissed, latestAppVersion, storeUrl, dismissRecommended } = useAppCompatibility();
  const playLinked = Boolean(getLinkedAccount(activeProfile, 'google-play'));
  const primaryProvider = getPrimaryAuthProvider(activeProfile);
  const providerLabel = primaryProvider ? getAuthProviderLabel(primaryProvider) : 'Account';

  const [historyMeta, setHistoryMeta] = useState<{ count: number; avgAccuracy: number | null }>({
    count: 0,
    avgAccuracy: null,
  });

  useFocusEffect(
    React.useCallback(() => {
      if (isAuthenticated) {
        refreshProfile().catch(() => {});
      }
      loadLocalHandHistorySummaries(activeProfile.id)
        .then((items) => {
          const scored = items.filter((i) => i.accuracy !== null && i.decisionCount > 0);
          const avg =
            scored.length > 0
              ? Math.round(scored.reduce((s, i) => s + (i.accuracy ?? 0), 0) / scored.length)
              : null;
          setHistoryMeta({ count: items.length, avgAccuracy: avg });
        })
        .catch(() => {});
    }, [activeProfile.id, isAuthenticated, refreshProfile]),
  );
  const [abandonIntent, setAbandonIntent] = useState<'start-new' | 'abandon-only' | null>(null);
  const activeSummary = activeMatch ? describeActiveMatch(activeMatch) : null;
  const suitColors = getSuitColors(settings.deckColorMode);
  const { width } = useWindowDimensions();
  const isWide = width >= 780;
  const isNarrow = width < 480;
  const isTiny = width < 380;
  const cardWidth = isWide ? 84 : Math.max(54, Math.min(74, Math.floor((width - 84) / 4)));

  const humanPlayer = settings.players[0];

  const currentDeck = DECK_STYLES.find((d) => d.id === settings.deckStyle) ?? DECK_STYLES[0];
  const coachLabel =
    settings.coachMode === 'coach'
      ? 'Coach ON'
      : settings.coachMode === 'hints'
        ? 'Hints Only'
        : 'Challenge';

  const normalizedLessons = normalizeCompletedLessonIds(settings.completedLessons);
  const completedCount = normalizedLessons.length;
  const totalLessons = ACADEMY_LESSON_SUMMARIES.length;
  const lessonPct = Math.round((completedCount / totalLessons) * 100);
  const nextAcademyLesson = getFirstUncompletedLessonSummary(normalizedLessons);

  const scrollRef = React.useRef<React.ComponentRef<typeof ScrollView>>(null);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView
        ref={scrollRef}
        bounces={false}
        overScrollMode="never"
        contentContainerStyle={styles.scroll}
      >
        <View style={styles.heroWrap}>
          {/* Chess.com-style Top Header Bar */}
          <View role="banner" style={styles.topBar}>
            <View style={styles.brandWrap}>
              <AppLogo
                size={isTiny ? 38 : isNarrow ? 42 : 46}
                colorMode={settings.deckColorMode}
              />
              <View style={styles.brandTextWrap}>
                <Heading
                  level={1}
                  style={[
                    styles.brandTitle,
                    isNarrow && styles.brandTitleCompact,
                    isTiny && styles.brandTitleTiny,
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                >
                  {APP_NAME}
                </Heading>
                <Text style={[styles.brandSub, isTiny && styles.brandSubTiny]} numberOfLines={1}>
                  {APP_SUBTITLE}
                </Text>
              </View>
            </View>

            {isGuest ? (
              <Pressable
                testID="lobby-login-btn"
                onPress={() => {
                  triggerLightHaptic();
                  openAuthSheet('/');
                }}
                accessibilityRole="button"
                accessibilityLabel="Log in or sign up"
                style={({ pressed }) => [styles.loginPillBtn, pressed && styles.btnPressed]}
              >
                <Text style={styles.loginPillText}>Log in</Text>
              </Pressable>
            ) : (
              <Pressable
                onPress={() => {
                  triggerLightHaptic();
                  router.push('/profile');
                }}
                accessibilityRole="button"
                accessibilityLabel={`Account: ${activeProfile.displayName}. Tap to manage profile`}
                style={({ pressed }) => [styles.profileChip, isNarrow && styles.profileChipCompact, pressed && styles.btnPressed]}
              >
                <PlayerAvatar
                  avatarId={settings.humanAvatarId}
                  size={isNarrow ? 30 : 34}
                  connectionStatus={
                    isAuthenticated ? (sessionExpired ? 'reconnecting' : 'connected') : undefined
                  }
                />
                {isNarrow ? null : (
                  <View>
                    <Text style={styles.profileName} numberOfLines={1}>
                      {activeProfile.displayName}
                    </Text>
                    <Text style={styles.profileRating}>
                      {isAuthenticated
                        ? sessionExpired
                          ? 'Sign In'
                          : playLinked
                            ? `${providerLabel} + Play`
                            : providerLabel
                        : humanPlayer?.name ?? 'Account'}
                    </Text>
                  </View>
                )}
              </Pressable>
            )}
          </View>

          {/* Optional non-blocking native update banner */}
          <View role="main" style={{ width: '100%', alignItems: 'center' }}>
          {Platform.OS !== 'web' && updateRecommended && !updateRequired && !recommendedDismissed && (
            <View style={[styles.resumeCard, { borderColor: THEME.gold }]}>
              <View style={styles.resumeBodyRow}>
                <Text style={styles.resumeScore}>
                  Update available{latestAppVersion ? ` (v${latestAppVersion})` : ''} on Google Play
                </Text>
                <View style={styles.resumeActions}>
                  <ChessButton
                    title="Update"
                    variant="secondary"
                    size="sm"
                    onPress={() => {
                      triggerLightHaptic();
                      Linking.openURL(storeUrl).catch(() => {});
                    }}
                  />
                  <Pressable onPress={dismissRecommended} accessibilityRole="button" accessibilityLabel="Dismiss update notice">
                    <Text style={styles.abandonBtnText}>Later</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          )}

          {/* Active Match Resume Card */}
          {matchHydrated && activeMatch && activeSummary && (
            <View testID="home-resume-card" style={styles.resumeCard}>
              <View style={styles.resumeTopRow}>
                <View style={styles.resumeKickerWrap}>
                  <View style={styles.resumeLiveDot} />
                  <Text style={styles.resumeKicker}>
                    MATCH IN PROGRESS · {activeSummary.modeLabel.toUpperCase()}
                  </Text>
                </View>
                <View testID="home-resume-rules-badge" style={styles.resumeRulesBadge}>
                  <Text style={styles.resumeRulesText}>{activeSummary.rulesSummary}</Text>
                </View>
              </View>

              <View style={styles.resumeBodyRow}>
                <View style={styles.resumeInfo}>
                  <Text style={styles.resumeTitle}>
                    {activeSummary.handLabel} · {activeSummary.phaseLabel}
                  </Text>
                  <Text style={styles.resumeScore}>{activeSummary.scoreSummary}</Text>
                </View>

                <View style={styles.resumeActions}>
                  <ChessButton
                    title="Resume Match"
                    variant="primary"
                    size="md"
                    onPress={() => {
                      triggerLightHaptic();
                      preloadCardSounds();
                      const target = `/play?mode=${activeMatch.mode}&resume=1`;
                      router.push(target);
                      if (activeMatch.mode === 'solo-bots') armSoloBackGuard(target);
                    }}
                  />
                  <Pressable
                    onPress={() => {
                      triggerLightHaptic();
                      setAbandonIntent('abandon-only');
                    }}
                    style={({ pressed }) => [
                      styles.abandonBtn,
                      pressed && styles.btnPressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Abandon saved match"
                  >
                    <Text style={styles.abandonBtnText}>Abandon</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          )}

          {/* Hero Tournament Felt Preview Card */}
          <View style={styles.heroCard}>
            <View style={styles.feltShowcase}>
              <View style={styles.fanRow}>
                {HERO_QUEENS.map((card, i) => {
                  const rot = (i - 1.5) * 6;
                  const lift = Math.abs(i - 1.5) * 5;
                  return (
                    <View
                      key={card.id}
                      style={{
                        transform: [{ rotate: `${rot}deg` }, { translateY: lift }],
                        marginHorizontal: isWide ? -5 : -7,
                      }}
                    >
                      <SvgCard
                        card={card}
                        deckStyle={settings.deckStyle}
                        colorMode={settings.deckColorMode}
                        width={cardWidth}
                        showTrumpBadge={settings.showTrumpBadges}
                        showPointBadge={settings.showPointBadges}
                        onPress={() => {
                          triggerLightHaptic();
                          playSound('select', { pitchJitter: 0.08 });
                        }}
                      />
                    </View>
                  );
                })}
              </View>

              {/* Suit Key */}
              <View style={styles.legendRow}>
                {(['clubs', 'spades', 'hearts', 'diamonds'] as const).map((suit) => (
                  <View key={suit} style={[styles.legendChip, isTiny && styles.legendChipTiny]}>
                    <SuitIcon
                      suit={suit}
                      size={isTiny ? 13 : 15}
                      colorMode={settings.deckColorMode}
                      geometric={isGeometricDeckStyle(settings.deckStyle)}
                      decorative
                    />
                    <Text style={[styles.legendText, isTiny && styles.legendTextTiny]}>
                      {suitColors[suit].label.split(' ')[0]}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          </View>

          {/* Quick Controls Strip */}
          <View style={styles.quickBar}>
            <Pressable
              onPress={() => {
                triggerLightHaptic();
                setPlayerCount(settings.rules.playerCount === 5 ? 3 : 5);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Table size: ${settings.rules.playerCount} players. Tap to switch`}
              style={styles.quickPill}
            >
              <SheepsheadIcon name="seats" size={13} color={THEME.textSecondary} decorative />
              <Text style={styles.quickPillLabel}>Seats:</Text>
              <Text style={styles.quickPillValue}>{settings.rules.playerCount}-Player ⇄</Text>
            </Pressable>

            <Pressable
              onPress={() => {
                triggerLightHaptic();
                toggleTips();
              }}
              accessibilityRole="button"
              accessibilityLabel={`Coach assist mode: ${coachLabel}. Tap to cycle`}
              style={[
                styles.quickPill,
                settings.coachMode !== 'challenge' && styles.quickPillActive,
              ]}
            >
              <SheepsheadIcon
                name={getCoachModeIconName(settings.coachMode)}
                size={13}
                color={
                  settings.coachMode !== 'challenge'
                    ? THEME.accentEmeraldText
                    : THEME.textSecondary
                }
                decorative
              />
              <Text style={styles.quickPillLabel}>Assist:</Text>
              <Text style={styles.quickPillValue}>{coachLabel} ⇄</Text>
            </Pressable>

            <Pressable
              onPress={() => {
                triggerLightHaptic();
                const turningOn = !settings.soundEnabled;
                toggleSound();
                if (turningOn) {
                  setTimeout(() => playSound('select'), 20);
                }
              }}
              accessibilityRole="switch"
              accessibilityState={{ checked: settings.soundEnabled }}
              aria-checked={settings.soundEnabled}
              accessibilityLabel={settings.soundEnabled ? 'Sound on. Tap to mute' : 'Sound off. Tap to enable'}
              style={[styles.quickPill, settings.soundEnabled && styles.quickPillActive]}
            >
              <SheepsheadIcon
                name={getSoundIconName(settings.soundEnabled)}
                size={13}
                color={settings.soundEnabled ? THEME.accentEmeraldText : THEME.textSecondary}
                decorative
              />
              <Text style={styles.quickPillLabel}>Sound:</Text>
              <Text style={styles.quickPillValue}>
                {settings.soundEnabled ? 'ON' : 'OFF'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                triggerLightHaptic();
                toggleBotBanter();
              }}
              accessibilityRole="switch"
              accessibilityState={{ checked: settings.showBotBanter }}
              aria-checked={settings.showBotBanter}
              accessibilityLabel={
                settings.showBotBanter
                  ? 'Table talk on. Tap to disable bot chat and banter'
                  : 'Table talk off. Tap to enable bot chat and banter'
              }
              style={[styles.quickPill, settings.showBotBanter && styles.quickPillActive]}
            >
              <SheepsheadIcon
                name={getTalkIconName(settings.showBotBanter)}
                size={13}
                color={settings.showBotBanter ? THEME.accentEmeraldText : THEME.textSecondary}
                decorative
              />
              <Text style={styles.quickPillLabel}>Talk:</Text>
              <Text style={styles.quickPillValue}>
                {settings.showBotBanter ? 'ON' : 'OFF'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                triggerLightHaptic();
                playSound('shuffle', { volumeScale: 0.65 });
                const idx = DECK_STYLES.findIndex((d) => d.id === settings.deckStyle);
                const next = DECK_STYLES[(idx + 1) % DECK_STYLES.length];
                setDeckStyle(next.id);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Card deck style: ${currentDeck.name}. Tap to cycle`}
              style={styles.quickPill}
            >
              <SheepsheadIcon name="deck" size={13} color={THEME.textSecondary} decorative />
              <Text style={styles.quickPillLabel}>Deck:</Text>
              <Text style={styles.quickPillValue}>{currentDeck.name} ⇄</Text>
            </Pressable>

            <Pressable
              onPress={() => {
                triggerLightHaptic();
                playSound('select', { pitchJitter: 0.06 });
                toggleDeckColorMode();
              }}
              accessibilityRole="button"
              accessibilityLabel={`Deck colors: ${settings.deckColorMode}. Tap to toggle`}
              style={[
                styles.quickPill,
                settings.deckColorMode === '4-color' && styles.quickPillActive,
              ]}
            >
              <SheepsheadIcon
                name="suit-colors"
                size={13}
                color={
                  settings.deckColorMode === '4-color'
                    ? THEME.accentEmeraldText
                    : THEME.textSecondary
                }
                decorative
              />
              <Text style={styles.quickPillLabel}>Colors:</Text>
              <Text style={styles.quickPillValue}>
                {settings.deckColorMode === '4-color' ? '4-Color ⇄' : '2-Color ⇄'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                triggerLightHaptic();
                cycleThemeMode();
              }}
              accessibilityRole="button"
              accessibilityLabel={`Theme: ${
                themeMode === 'system'
                  ? `Auto (${resolvedTheme === 'light' ? 'Light' : 'Dark'})`
                  : themeMode === 'light'
                    ? 'Light'
                    : 'Dark'
              }. Tap to switch theme`}
              style={[
                styles.quickPill,
                themeMode === 'system' && styles.quickPillActive,
              ]}
            >
              <SheepsheadIcon
                name={getThemeIconName(resolvedTheme)}
                size={13}
                color={themeMode === 'system' ? THEME.accentEmeraldText : THEME.textSecondary}
                decorative
              />
              <Text style={styles.quickPillLabel}>Theme:</Text>
              <Text style={styles.quickPillValue}>
                {themeMode === 'system'
                  ? `Auto (${resolvedTheme === 'light' ? 'Light' : 'Dark'}) ⇄`
                  : themeMode === 'light'
                    ? 'Light ⇄'
                    : 'Dark ⇄'}
              </Text>
            </Pressable>
          </View>

          {/* Mode & Feature Cards */}
          <View style={[styles.grid, isWide && styles.gridWide]}>
            <Pressable
              onPress={() => {
                triggerLightHaptic();
                router.push('/play?mode=academy');
              }}
              accessibilityRole="button"
              accessibilityLabel={`Coach Academy: ${completedCount} of ${totalLessons} lessons completed`}
              style={({ pressed }) => [styles.navCard, isWide && styles.navCardWide, pressed && styles.btnPressed]}
            >
              <View style={styles.navCardTop}>
                <PlayerAvatar avatarId="coach" size={34} badge="COACH" />
                <View style={styles.progressBadge}>
                  <Text style={styles.progressBadgeText}>
                    {completedCount}/{totalLessons} Lessons
                  </Text>
                </View>
              </View>
              <Heading level={2} style={styles.navTitle}>Coach Academy</Heading>
              <Text style={styles.navDesc}>
                {completedCount >= totalLessons
                  ? 'All 15 live-table deals mastered! Replay any rule, tactic, or house rule anytime.'
                  : `Live-table tutorial from first trick to house rules. Next: ${nextAcademyLesson.number}. ${nextAcademyLesson.shortTitle}.`}
              </Text>
              <View style={styles.lessonTrack}>
                <View style={[styles.lessonFill, { width: `${lessonPct}%` }]} />
              </View>
            </Pressable>

            <Pressable
              onPress={() => {
                triggerLightHaptic();
                router.push('/history');
              }}
              accessibilityRole="button"
              accessibilityLabel={`Game History and Review: ${historyMeta.count} archived hands`}
              style={({ pressed }) => [styles.navCard, isWide && styles.navCardWide, pressed && styles.btnPressed]}
            >
              <View style={styles.navCardTop}>
                <View style={styles.historyIconTile}>
                  <SheepsheadIcon name="history" size={20} color={THEME.goldLight} decorative />
                </View>
                <View style={styles.progressBadge}>
                  <Text style={styles.progressBadgeText}>
                    {historyMeta.count > 0
                      ? `${historyMeta.count} Hand${historyMeta.count === 1 ? '' : 's'}${
                          historyMeta.avgAccuracy !== null ? ` · ${historyMeta.avgAccuracy}%` : ''
                        }`
                      : 'Online & Solo'}
                  </Text>
                </View>
              </View>
              <Heading level={2} style={styles.navTitle}>Game History & Review</Heading>
              <Text style={styles.navDesc}>
                Replay every Online and Solo hand move-by-move with Coach accuracy, mistakes, and all-hands reveal.
              </Text>
            </Pressable>
          </View>
          </View>

          <View role="contentinfo" style={{ width: '100%', alignItems: 'center' }}>
            <VersionFooter />
          </View>
        </View>
      </ScrollView>

      {/* Chess.com-style Prominent Docked Play CTA & Bottom Navigation */}
      <View style={styles.bottomDock}>
        <View style={styles.bottomDockInner}>
          <ChessButton
            testID="home-play-cta"
            title="Play"
            icon="play-cards"
            variant="primary"
            size="lg"
            accessibilityLabel="Play — open New Game menu"
            onPress={() => {
              triggerLightHaptic();
              router.push('/new-game');
            }}
            style={[styles.playDockBtn, isWide && styles.playDockBtnWide]}
          />
          <View
            role="navigation"
            aria-label="Primary navigation"
            accessibilityLabel="Primary navigation"
            testID="home-bottom-nav"
            style={styles.bottomNavBar}
          >
            <Pressable
              onPress={() => {
                triggerLightHaptic();
                scrollRef.current?.scrollTo({ y: 0, animated: true });
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: true }}
              aria-current="page"
              accessibilityLabel="Home"
              style={({ pressed }) => [styles.bottomNavTab, pressed && styles.btnPressed]}
            >
              <SheepsheadIcon name="home" size={20} color={THEME.accentEmeraldText} decorative />
              <Text style={[styles.bottomNavLabel, styles.bottomNavLabelActive]} numberOfLines={1}>
                Home
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                triggerLightHaptic();
                router.push('/play?mode=academy');
              }}
              accessibilityRole="button"
              accessibilityLabel="Learn"
              style={({ pressed }) => [styles.bottomNavTab, pressed && styles.btnPressed]}
            >
              <SheepsheadIcon name="academy" size={20} color={THEME.textSecondary} decorative />
              <Text style={styles.bottomNavLabel} numberOfLines={1}>
                Learn
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                triggerLightHaptic();
                router.push('/history');
              }}
              accessibilityRole="button"
              accessibilityLabel="History"
              style={({ pressed }) => [styles.bottomNavTab, pressed && styles.btnPressed]}
            >
              <SheepsheadIcon name="history" size={20} color={THEME.textSecondary} decorative />
              <Text style={styles.bottomNavLabel} numberOfLines={1}>
                History
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                triggerLightHaptic();
                router.push('/settings?tab=profile');
              }}
              accessibilityRole="button"
              accessibilityLabel="Settings"
              style={({ pressed }) => [styles.bottomNavTab, pressed && styles.btnPressed]}
            >
              <SheepsheadIcon name="settings" size={20} color={THEME.textSecondary} decorative />
              <Text style={styles.bottomNavLabel} numberOfLines={1}>
                Settings
              </Text>
            </Pressable>
          </View>
        </View>
      </View>

      <AbandonMatchModal
        visible={abandonIntent !== null && activeSummary !== null}
        intent={abandonIntent ?? 'abandon-only'}
        newMatchLabel="Solo vs. Bots"
        summary={activeSummary}
        onCancel={() => setAbandonIntent(null)}
        onResumeSaved={() => {
          if (!activeMatch) return;
          setAbandonIntent(null);
          preloadCardSounds();
          const target = `/play?mode=${activeMatch.mode}&resume=1`;
          router.push(target);
          if (activeMatch.mode === 'solo-bots') armSoloBackGuard(target);
        }}
        onConfirmAbandon={() => {
          const intent = abandonIntent;
          setAbandonIntent(null);
          clearActiveMatch();
          if (intent === 'start-new') {
            preloadCardSounds();
            const target = `/play?mode=solo-bots&fresh=1&nonce=${Date.now()}`;
            router.push(target);
            armSoloBackGuard(target);
          }
        }}
      />
    </SafeAreaView>
  );
}

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: THEME.bgDeep,
  },
  scroll: {
    flexGrow: 1,
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  heroWrap: {
    width: '100%',
    maxWidth: 940,
    alignItems: 'center',
  },
  topBar: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
    gap: 10,
  },
  brandWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  brandTextWrap: {
    flexShrink: 1,
    minWidth: 0,
  },
  brandTitle: {
    color: THEME.textPrimary,
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: -0.3,
  },
  brandTitleCompact: {
    fontSize: 16.5,
  },
  brandTitleTiny: {
    fontSize: 15,
  },
  brandSub: {
    color: THEME.textMuted,
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 1.0,
  },
  brandSubTiny: {
    fontSize: 10,
    letterSpacing: 0.5,
  },
  profileChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  profileChipCompact: {
    gap: 5,
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: 10,
  },
  loginPillBtn: {
    minHeight: 38,
    backgroundColor: THEME.authSheetPillBg,
    borderWidth: 1,
    borderColor: THEME.authSheetPillBorder,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loginPillText: {
    color: THEME.authSheetPillText,
    fontSize: 13.5,
    fontWeight: '800',
  },
  profileName: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '800',
    maxWidth: 96,
  },
  profileRating: {
    color: THEME.gold,
    fontSize: 11,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  profileRatingCompact: {
    color: THEME.gold,
    fontSize: 12,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  heroCard: {
    width: '100%',
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 16,
    overflow: 'hidden',
  },
  feltShowcase: {
    backgroundColor: THEME.bgFelt,
    paddingTop: 18,
    paddingBottom: 16,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  fanRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 6,
    marginBottom: 12,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 7,
  },
  legendChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.overlaySurfaceSoft,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  legendChipTiny: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    gap: 4,
  },
  legendDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  legendDotOutline: {
    borderWidth: 1,
    borderColor: THEME.neutralTintBorder,
  },
  legendText: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    fontWeight: '700',
  },
  legendTextTiny: {
    fontSize: 11.5,
  },
  lineupBar: {
    padding: 16,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  lineupBarWide: {
    paddingHorizontal: 20,
  },
  heroCtaGroup: {
    width: '100%',
    gap: 10,
  },
  heroCtaGroupWide: {
    width: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 14,
    marginBottom: 16,
  },
  quickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 9,
  },
  quickPillActive: {
    borderColor: THEME.accentEmerald,
    backgroundColor: THEME.accentEmeraldSubtle,
  },
  quickPillLabel: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  quickPillValue: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '800',
  },
  grid: {
    width: '100%',
    gap: 12,
  },
  gridWide: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  navCard: {
    flex: 1,
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 14,
    padding: 15,
    minHeight: 146,
  },
  navCardWide: {
    flex: 0,
    flexBasis: '48.8%',
  },
  historyIconTile: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: THEME.goldSubtle,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  onlineNavCard: {
    borderColor: THEME.accentEmerald,
  },
  navCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    gap: 8,
  },
  navIconGroup: {
    flexDirection: 'row',
    gap: 5,
  },
  progressBadge: {
    backgroundColor: THEME.bgInset,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  progressBadgeText: {
    color: THEME.goldLight,
    fontSize: 11.5,
    fontWeight: '800',
  },
  badgeGreen: {
    backgroundColor: THEME.accentEmeraldSubtle,
    borderColor: THEME.accentEmerald,
  },
  badgeGreenText: {
    color: THEME.accentEmeraldText,
    fontSize: 11.5,
    fontWeight: '800',
  },
  navTitle: {
    color: THEME.textPrimary,
    fontSize: 17,
    fontWeight: '800',
    marginBottom: 5,
  },
  navDesc: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    lineHeight: 18,
  },
  lessonTrack: {
    height: 6,
    backgroundColor: THEME.bgInset,
    borderRadius: 3,
    overflow: 'hidden',
    marginTop: 12,
  },
  lessonFill: {
    height: '100%',
    backgroundColor: THEME.accentEmerald,
    borderRadius: 3,
  },
  btnPressed: {
    opacity: 0.88,
    transform: [{ scale: 0.99 }],
  },
  resumeCard: {
    width: '100%',
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.accentEmerald,
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
    gap: 8,
  },
  resumeTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  resumeKickerWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    maxWidth: '100%',
  },
  resumeLiveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: THEME.accentEmeraldText,
    flexShrink: 0,
  },
  resumeKicker: {
    color: THEME.accentEmeraldText,
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 0.9,
    flexShrink: 1,
  },
  resumeRulesBadge: {
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 12,
    paddingHorizontal: 9,
    paddingVertical: 4,
    maxWidth: '100%',
    flexShrink: 1,
  },
  resumeRulesText: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    flexShrink: 1,
  },
  resumeBodyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
  },
  resumeInfo: {
    flex: 1,
    minWidth: 180,
    gap: 2,
  },
  resumeTitle: {
    color: THEME.textPrimary,
    fontSize: 16.5,
    fontWeight: '900',
  },
  resumeScore: {
    color: THEME.goldLight,
    fontSize: 13,
    fontWeight: '800',
    flexShrink: 1,
  },
  resumeActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  abandonBtn: {
    backgroundColor: THEME.dangerSubtle,
    borderWidth: 1,
    borderColor: THEME.dangerBorder,
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  abandonBtnText: {
    color: THEME.dangerText,
    fontSize: 13,
    fontWeight: '800',
  },
  bottomDock: {
    width: '100%',
    backgroundColor: THEME.bgDeep,
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 6,
  },
  bottomDockInner: {
    width: '100%',
    maxWidth: 940,
    alignItems: 'center',
    gap: 8,
  },
  playDockBtn: {
    width: '100%',
    minHeight: 54,
    borderRadius: 14,
  },
  playDockBtnWide: {
    maxWidth: 520,
  },
  bottomNavBar: {
    width: '100%',
    maxWidth: 520,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  bottomNavTab: {
    flex: 1,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    borderRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  bottomNavLabel: {
    color: THEME.textSecondary,
    fontSize: 11.5,
    fontWeight: '700',
  },
  bottomNavLabelActive: {
    color: THEME.textPrimary,
    fontWeight: '900',
  },
});
