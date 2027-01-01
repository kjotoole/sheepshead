import { router } from 'expo-router';
import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AbandonMatchModal } from '../components/game/AbandonMatchModal';
import { ChessButton } from '../components/ui/ChessButton';
import { Heading } from '../components/ui/Heading';
import { SheepsheadIcon } from '../components/ui/SheepsheadIcon';
import { SuitText } from '../components/ui/SuitText';
import {
  ACADEMY_LESSON_SUMMARIES,
  normalizeCompletedLessonIds,
} from '../engine/academyMeta';
import { describeActiveMatch } from '../engine/matchSession';
import type { CoachAssistMode } from '../engine/types';
import { useActiveMatch } from '../state/ActiveMatchContext';
import { useGameSettings } from '../state/GameSettingsContext';
import type { ThemePalette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import {
  getPrefetchPressProps,
  pushRoute,
  replaceRoute,
  useWarmRoutes,
} from '../utils/appNavigation';
import { triggerLightHaptic } from '../utils/haptics';
import {
  formatPresetDetail,
  formatPresetSummary,
} from '../utils/newGamePreset';
import { getCoachModeIconName, type SheepsheadIconName } from '../utils/sheepsheadIcons';
import { armSoloBackGuard } from '../utils/soloBackGuard';
import { preloadCardSounds } from '../utils/sounds';
import { formatAccessibleSuitText } from '../utils/suitText';
import { usePageTitle } from '../utils/usePageTitle';

interface ModeRowProps {
  testID?: string;
  icon: SheepsheadIconName;
  iconColor: string;
  iconBg: string;
  iconBorder: string;
  title: string;
  subtitle: string;
  accessibilityLabel: string;
  prefetchHref?: string;
  onPress: () => void;
}

function ModeRow({
  testID,
  icon,
  iconColor,
  iconBg,
  iconBorder,
  title,
  subtitle,
  accessibilityLabel,
  prefetchHref,
  onPress,
}: ModeRowProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      testID={testID}
      {...(prefetchHref ? getPrefetchPressProps(prefetchHref) : {})}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.modeRow, pressed && styles.btnPressed]}
    >
      <View
        style={[
          styles.modeIconTile,
          { backgroundColor: iconBg, borderColor: iconBorder },
        ]}
      >
        <SheepsheadIcon name={icon} size={20} color={iconColor} decorative />
      </View>
      <View style={styles.modeTextWrap}>
        <Text style={styles.modeTitle} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.modeSubtitle} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      <SheepsheadIcon
        name="chevron-right"
        size={18}
        color={THEME.textMuted}
        decorative
      />
    </Pressable>
  );
}

export default function NewGameScreen() {
  usePageTitle('New Game | The Sheepshead Fold');
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  useWarmRoutes(['new-game'], ['play', 'multiplayer', 'settings', 'academy-bundle']);
  const {
    settings,
    setPlayerCount,
    updateRules,
    setCoachMode,
  } = useGameSettings();
  const { activeMatch, hydrated: matchHydrated, clearActiveMatch } = useActiveMatch();

  const [presetExpanded, setPresetExpanded] = useState(false);
  const [abandonIntent, setAbandonIntent] = useState<'start-new' | null>(null);

  const activeSummary = activeMatch ? describeActiveMatch(activeMatch) : null;
  const presetSummary = formatPresetSummary(settings.rules);
  const presetDetail = formatPresetDetail(settings.rules, settings.coachMode);
  const completedCount = normalizeCompletedLessonIds(settings.completedLessons).length;
  const totalLessons = ACADEMY_LESSON_SUMMARIES.length;

  const handleStartSolo = () => {
    triggerLightHaptic();
    if (activeMatch) {
      setAbandonIntent('start-new');
      return;
    }
    preloadCardSounds();
    pushRoute('/play?mode=solo-bots', {
      onAfterNavigate: () => armSoloBackGuard('/play?mode=solo-bots'),
    });
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      {/* Header */}
      <View role="banner" style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : replaceRoute('/'))}
          style={({ pressed }) => [styles.backBtn, pressed && styles.btnPressed]}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Text style={styles.backText}>← Back</Text>
        </Pressable>
        <View style={styles.headerTitleWrap}>
          <SheepsheadIcon
            name="play-cards"
            size={20}
            color={THEME.accentEmeraldText}
            decorative
          />
          <Heading level={1} style={styles.headerTitle} numberOfLines={1}>
            New Game
          </Heading>
        </View>
        <View style={styles.headerSpacer} />
      </View>

      <View role="main" style={styles.main}>
        <ScrollView
          bounces={false}
          overScrollMode="never"
          contentContainerStyle={styles.scroll}
        >
          <View style={styles.container}>
            {/* Resume Active Match Banner */}
            {matchHydrated && activeMatch && activeSummary && (
              <View testID="new-game-resume-card" style={styles.resumeCard}>
                <View style={styles.resumeInfo}>
                  <View style={styles.resumeKickerWrap}>
                    <View style={styles.resumeLiveDot} />
                    <Text style={styles.resumeKicker}>
                      MATCH IN PROGRESS
                    </Text>
                  </View>
                  <Text style={styles.resumeTitle}>
                    {activeSummary.handLabel} · {activeSummary.phaseLabel}
                  </Text>
                  <Text style={styles.resumeSub}>
                    {activeSummary.scoreSummary}
                  </Text>
                </View>
                <ChessButton
                  testID="new-game-resume-btn"
                  title="Resume Match"
                  variant="secondary"
                  size="md"
                  {...getPrefetchPressProps(`/play?mode=${activeMatch.mode}&resume=1`)}
                  onPress={() => {
                    triggerLightHaptic();
                    preloadCardSounds();
                    const target = `/play?mode=${activeMatch.mode}&resume=1`;
                    pushRoute(target, {
                      onAfterNavigate:
                        activeMatch.mode === 'solo-bots'
                          ? () => armSoloBackGuard(target)
                          : undefined,
                    });
                  }}
                />
              </View>
            )}

            {/* Chess.com-style Quick-Start Preset Selector */}
            <Pressable
              testID="new-game-preset-toggle"
              onPress={() => {
                triggerLightHaptic();
                setPresetExpanded((prev) => !prev);
              }}
              accessibilityRole="button"
              accessibilityState={{ expanded: presetExpanded }}
              aria-expanded={presetExpanded}
              accessibilityLabel={`Table setup: ${formatAccessibleSuitText(presetSummary)}, ${presetDetail}. Tap to ${presetExpanded ? 'collapse' : 'customize'}`}
              style={({ pressed }) => [
                styles.presetPill,
                presetExpanded && styles.presetPillExpanded,
                pressed && styles.btnPressed,
              ]}
            >
              <View style={styles.presetIconWrap}>
                <SheepsheadIcon
                  name="seats"
                  size={18}
                  color={THEME.goldLight}
                  decorative
                />
              </View>
              <View style={styles.presetTextWrap}>
                <SuitText
                  text={presetSummary}
                  colorMode={settings.deckColorMode}
                  surface="inherit"
                  style={styles.presetTitle}
                />
                <SuitText
                  text={presetDetail}
                  colorMode={settings.deckColorMode}
                  surface="inherit"
                  style={styles.presetSub}
                  numberOfLines={2}
                />
              </View>
              <View
                style={[
                  styles.chevronWrap,
                  presetExpanded && styles.chevronRotated,
                ]}
              >
                <SheepsheadIcon
                  name="chevron-down"
                  size={18}
                  color={THEME.textSecondary}
                  decorative
                />
              </View>
            </Pressable>

            {presetExpanded && (
              <View testID="new-game-preset-panel" style={styles.presetPanel}>
                <Heading level={2} style={styles.presetPanelTitle}>
                  Quick Table Setup
                </Heading>

                <Text style={styles.groupLabel}>Seats</Text>
                <View style={styles.chipRow}>
                  {([5, 3] as const).map((cnt) => {
                    const active = settings.rules.playerCount === cnt;
                    return (
                      <Pressable
                        key={`ng-seats-${cnt}`}
                        onPress={() => {
                          triggerLightHaptic();
                          setPlayerCount(cnt);
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        aria-pressed={active}
                        style={[styles.chipBtn, active && styles.chipBtnActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {cnt}-Player
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {settings.rules.playerCount === 5 && (
                  <>
                    <Text style={styles.groupLabel}>Partner Rule</Text>
                    <View style={styles.chipRow}>
                      <Pressable
                        onPress={() => {
                          triggerLightHaptic();
                          updateRules({ partnerRule: 'called-ace' });
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: settings.rules.partnerRule === 'called-ace' }}
                        aria-pressed={settings.rules.partnerRule === 'called-ace'}
                        style={[
                          styles.chipBtn,
                          settings.rules.partnerRule === 'called-ace' && styles.chipBtnActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            settings.rules.partnerRule === 'called-ace' && styles.chipTextActive,
                          ]}
                        >
                          Called Ace
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          triggerLightHaptic();
                          updateRules({ partnerRule: 'jack-of-diamonds' });
                        }}
                        accessibilityRole="button"
                        accessibilityLabel="Jack of Diamonds (J of Diamonds)"
                        accessibilityState={{ selected: settings.rules.partnerRule === 'jack-of-diamonds' }}
                        aria-pressed={settings.rules.partnerRule === 'jack-of-diamonds'}
                        style={[
                          styles.chipBtn,
                          settings.rules.partnerRule === 'jack-of-diamonds' && styles.chipBtnActive,
                        ]}
                      >
                        <SuitText
                          text="Jack of Diamonds (J♦)"
                          colorMode={settings.deckColorMode}
                          surface="inherit"
                          style={[
                            styles.chipText,
                            settings.rules.partnerRule === 'jack-of-diamonds' && styles.chipTextActive,
                          ]}
                        />
                      </Pressable>
                    </View>
                  </>
                )}

                <Text style={styles.groupLabel}>When Everyone Passes</Text>
                <View style={styles.chipRow}>
                  {([
                    { id: 'leasters', label: 'Leasters' },
                    { id: 'doublers', label: 'Doublers' },
                  ] as const).map((opt) => {
                    const active = settings.rules.allPassRule === opt.id;
                    return (
                      <Pressable
                        key={`ng-pass-${opt.id}`}
                        onPress={() => {
                          triggerLightHaptic();
                          updateRules({ allPassRule: opt.id });
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        aria-pressed={active}
                        style={[styles.chipBtn, active && styles.chipBtnActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={styles.groupLabel}>Blitz (2× Stakes on Pick)</Text>
                <View style={styles.chipRow}>
                  {([
                    { id: 'none', label: 'Off' },
                    { id: 'high-queens', label: 'High (Q♣ Q♠)' },
                    { id: 'both-queens', label: 'High & Low' },
                  ] as const).map((opt) => {
                    const active = settings.rules.blitzRule === opt.id;
                    return (
                      <Pressable
                        key={`ng-blitz-${opt.id}`}
                        onPress={() => {
                          triggerLightHaptic();
                          updateRules({ blitzRule: opt.id });
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        aria-pressed={active}
                        style={[styles.chipBtn, active && styles.chipBtnActive]}
                      >
                        <SuitText
                          text={opt.label}
                          colorMode={settings.deckColorMode}
                          surface="inherit"
                          style={[styles.chipText, active && styles.chipTextActive]}
                        />
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={styles.groupLabel}>Misdeal Rule</Text>
                <View style={styles.chipRow}>
                  {([
                    { id: false, label: 'Off' },
                    { id: true, label: 'No Ace, No Face, No Trump' },
                  ] as const).map((opt) => {
                    const active = settings.rules.allowNoAceNoFaceNoTrump === opt.id;
                    return (
                      <Pressable
                        key={`ng-misdeal-${String(opt.id)}`}
                        onPress={() => {
                          triggerLightHaptic();
                          updateRules({ allowNoAceNoFaceNoTrump: opt.id });
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        aria-pressed={active}
                        style={[styles.chipBtn, active && styles.chipBtnActive]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={styles.groupLabel}>Assist Mode</Text>
                <View style={styles.chipRow}>
                  {([
                    { id: 'coach', label: 'Coach' },
                    { id: 'hints', label: 'Hints' },
                    { id: 'challenge', label: 'Challenge' },
                  ] as { id: CoachAssistMode; label: string }[]).map((m) => {
                    const active = settings.coachMode === m.id;
                    return (
                      <Pressable
                        key={`ng-assist-${m.id}`}
                        onPress={() => {
                          triggerLightHaptic();
                          setCoachMode(m.id);
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        aria-pressed={active}
                        style={[styles.chipBtn, active && styles.chipBtnActive]}
                      >
                        <SheepsheadIcon
                          name={getCoachModeIconName(m.id)}
                          size={14}
                          color={active ? THEME.accentEmeraldText : THEME.textSecondary}
                          decorative
                        />
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>
                          {m.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            {/* Primary Full-Width Start Game Button */}
            <ChessButton
              testID="new-game-start-btn"
              title="Start Game"
              variant="primary"
              size="lg"
              {...getPrefetchPressProps('/play?mode=solo-bots')}
              onPress={handleStartSolo}
              style={styles.startGameBtn}
            />

            {/* Uniform Vertical Stack of Play Modes */}
            <View style={styles.modeStack}>
              <ModeRow
                testID="new-game-online-btn"
                icon="invite-link"
                iconColor={THEME.accentEmeraldText}
                iconBg={THEME.accentEmeraldSubtle}
                iconBorder={THEME.accentEmeraldBorder}
                title="Play Online"
                subtitle="Private invite-link tables with friends & bots"
                accessibilityLabel="Play Online: Private invite-link tables with friends and bots"
                prefetchHref="/multiplayer"
                onPress={() => {
                  triggerLightHaptic();
                  pushRoute('/multiplayer');
                }}
              />

              <ModeRow
                testID="new-game-bots-btn"
                icon="bots"
                iconColor={THEME.turnActiveText}
                iconBg={THEME.turnActiveSubtle}
                iconBorder={THEME.turnActiveBorder}
                title="Play vs. Bots"
                subtitle="Solo table with top-level play-style bots"
                accessibilityLabel="Play vs. Bots: Solo table with top-level play-style bots"
                prefetchHref="/play?mode=solo-bots"
                onPress={handleStartSolo}
              />

              <ModeRow
                testID="new-game-academy-btn"
                icon="academy"
                iconColor={THEME.goldLight}
                iconBg={THEME.goldSubtle}
                iconBorder={THEME.borderGold}
                title="Coach Academy"
                subtitle={`${completedCount}/${totalLessons} Lessons · Live-table coaching`}
                accessibilityLabel={`Coach Academy: ${completedCount} of ${totalLessons} lessons completed`}
                prefetchHref="/play?mode=academy"
                onPress={() => {
                  triggerLightHaptic();
                  pushRoute('/play?mode=academy');
                }}
              />

              <ModeRow
                testID="new-game-rules-btn"
                icon="house-rules"
                iconColor={THEME.textSecondary}
                iconBg={THEME.bgInset}
                iconBorder={THEME.borderDefault}
                title="House Rules & Setup"
                subtitle="Customize rules, decks, sound & table pace"
                accessibilityLabel="House Rules and Setup: Customize rules, decks, sound and table pace"
                prefetchHref="/settings?tab=rules"
                onPress={() => {
                  triggerLightHaptic();
                  pushRoute('/settings?tab=rules');
                }}
              />
            </View>
          </View>
        </ScrollView>
      </View>

      <AbandonMatchModal
        visible={abandonIntent !== null && activeSummary !== null}
        intent={abandonIntent ?? 'start-new'}
        newMatchLabel="Solo vs. Bots"
        summary={activeSummary}
        onCancel={() => setAbandonIntent(null)}
        onResumeSaved={() => {
          if (!activeMatch) return;
          setAbandonIntent(null);
          preloadCardSounds();
          const target = `/play?mode=${activeMatch.mode}&resume=1`;
          pushRoute(target, {
            onAfterNavigate:
              activeMatch.mode === 'solo-bots'
                ? () => armSoloBackGuard(target)
                : undefined,
          });
        }}
        onConfirmAbandon={() => {
          const intent = abandonIntent;
          setAbandonIntent(null);
          clearActiveMatch();
          if (intent === 'start-new') {
            preloadCardSounds();
            const target = `/play?mode=solo-bots&fresh=1&nonce=${Date.now()}`;
            pushRoute(target, {
              onAfterNavigate: () => armSoloBackGuard(target),
            });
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
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
  },
  backBtn: {
    minWidth: 72,
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: THEME.bgCard,
    justifyContent: 'center',
    alignItems: 'center',
  },
  backText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  headerTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginHorizontal: 8,
  },
  headerTitle: {
    color: THEME.textPrimary,
    fontSize: 18,
    fontWeight: '900',
  },
  headerSpacer: {
    width: 72,
  },
  main: {
    flex: 1,
  },
  scroll: {
    flexGrow: 1,
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 18,
  },
  container: {
    width: '100%',
    maxWidth: 520,
    gap: 12,
  },
  resumeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.accentEmerald,
    borderRadius: 14,
    padding: 13,
  },
  resumeInfo: {
    flex: 1,
    minWidth: 160,
    gap: 2,
  },
  resumeKickerWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  resumeLiveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: THEME.accentEmeraldText,
  },
  resumeKicker: {
    color: THEME.accentEmeraldText,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  resumeTitle: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '800',
  },
  resumeSub: {
    color: THEME.goldLight,
    fontSize: 12.5,
    fontWeight: '700',
  },
  presetPill: {
    width: '100%',
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  presetPillExpanded: {
    borderColor: THEME.accentEmerald,
    backgroundColor: THEME.bgCardElevated,
  },
  presetIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: THEME.goldSubtle,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetTextWrap: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  presetTitle: {
    color: THEME.textPrimary,
    fontSize: 15.5,
    fontWeight: '900',
    textAlign: 'center',
  },
  presetSub: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  chevronWrap: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chevronRotated: {
    transform: [{ rotate: '180deg' }],
  },
  presetPanel: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderDefault,
    borderRadius: 12,
    padding: 14,
    gap: 8,
  },
  presetPanelTitle: {
    color: THEME.textPrimary,
    fontSize: 14.5,
    fontWeight: '800',
    marginBottom: 2,
  },
  groupLabel: {
    color: THEME.textMuted,
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: 4,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 38,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 9,
    backgroundColor: THEME.bgInset,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
  },
  chipBtnActive: {
    backgroundColor: THEME.accentEmeraldSubtle,
    borderColor: THEME.accentEmerald,
  },
  chipText: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    fontWeight: '700',
  },
  chipTextActive: {
    color: THEME.accentEmeraldText,
    fontWeight: '900',
  },
  startGameBtn: {
    width: '100%',
    minHeight: 54,
    borderRadius: 14,
  },
  modeStack: {
    gap: 10,
    marginTop: 4,
  },
  modeRow: {
    width: '100%',
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  modeIconTile: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  modeTitle: {
    color: THEME.textPrimary,
    fontSize: 15,
    fontWeight: '800',
  },
  modeSubtitle: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  btnPressed: {
    opacity: 0.88,
    transform: [{ scale: 0.99 }],
  },
});
