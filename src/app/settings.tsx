import { useLocalSearchParams } from 'expo-router';
import React, { useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PlayerAvatar } from '../components/avatars/PlayerAvatar';
import { DECK_STYLES } from '../components/cards/deckStyles';
import { SvgCard } from '../components/cards/SvgCard';
import { Heading } from '../components/ui/Heading';
import { PrimaryBottomNav } from '../components/ui/PrimaryBottomNav';
import { SheepsheadIcon } from '../components/ui/SheepsheadIcon';
import { SuitText } from '../components/ui/SuitText';
import { TraitSlider } from '../components/ui/TraitSlider';
import { VersionInfoCard } from '../components/ui/VersionInfoCard';
import { HUMAN_AVATAR_OPTIONS } from '../engine/bots';
import { getCard } from '../engine/cards';
import { describeActiveMatch } from '../engine/matchSession';
import { RULE_REMINDER_CATALOG } from '../engine/ruleReminders';
import {
  ANIMATION_SPEED_ORDER,
  formatAnimationSpeedLabel,
  formatTrickPauseLabel,
} from '../engine/tablePace';
import { CoachAssistMode, DeckColorMode } from '../engine/types';
import { getAuthProviderLabel, getLinkedAccount, getPrimaryAuthProvider } from '../engine/profiles';
import { useActiveMatch } from '../state/ActiveMatchContext';
import { useAuth } from '../state/AuthContext';
import { AnimationSpeed, useGameSettings } from '../state/GameSettingsContext';
import type { ThemePalette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import { getPrefetchPressProps, pushRoute, useWarmRoutes } from '../utils/appNavigation';
import { getCoachModeIconName, type SheepsheadIconName } from '../utils/sheepsheadIcons';
import { triggerLightHaptic } from '../utils/haptics';
import { playShuffleAndDeal, playSound } from '../utils/sounds';
import { formatAccessibleSuitText } from '../utils/suitText';
import { usePageTitle } from '../utils/usePageTitle';
import { createTabListKeyDownHandler } from '../utils/webA11y';

type TabId = 'profile' | 'decks' | 'rules';

const PREVIEW_CARDS = [
  getCard('Q-clubs'),
  getCard('J-spades'),
  getCard('10-hearts'),
  getCard('A-diamonds'),
];

export default function SettingsScreen() {
  usePageTitle('Settings | The Sheepshead Fold');
  const { theme: THEME, systemTheme, resolvedTheme, setThemeMode } = useTheme();
  const styles = useThemedStyles(createStyles);
  useWarmRoutes(['settings'], ['profile', 'home']);
  const params = useLocalSearchParams<{ tab?: string }>();
  const { width } = useWindowDimensions();
  const isMobile = width < 520;
  const resolvedParamTab: TabId =
    params.tab === 'decks' ? 'decks' : params.tab === 'rules' ? 'rules' : 'profile';
  const [tabState, setTabState] = useState<{ param: TabId; active: TabId }>({
    param: resolvedParamTab,
    active: resolvedParamTab,
  });
  const activeTab: TabId =
    tabState.param === resolvedParamTab ? tabState.active : resolvedParamTab;
  const setActiveTab = (next: TabId) => setTabState({ param: resolvedParamTab, active: next });

  const { activeMatch } = useActiveMatch();
  const { activeProfile, isAuthenticated, isGuest, updateProfileDisplayName } = useAuth();
  const playLinked = Boolean(getLinkedAccount(activeProfile, 'google-play'));
  const primaryProvider = getPrimaryAuthProvider(activeProfile);
  const providerLabel = primaryProvider ? getAuthProviderLabel(primaryProvider) : 'Account';
  const activeSummary = activeMatch ? describeActiveMatch(activeMatch) : null;

  const {
    settings,
    setDeckStyle,
    setDeckColorMode,
    setPlayerCount,
    updateRules,
    setCoachMode,
    setShowBotBanter,
    setHumanAvatarId,
    setShowTrumpBadges,
    setShowPointBadges,
    setConfirmSoloBury,
    setRuleReminderEnabled,
    resetRuleReminders,
    setSoundEnabled,
    setSoundVolume,
    setAnimationSpeed,
    setAutoAdvanceTricks,
    updatePlayerName,
    resetDefaults,
  } = useGameSettings();

  const humanPlayer = settings.players[0];
  const [confirmReset, setConfirmReset] = useState(false);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      {/* Header */}
      <View role="banner" style={styles.header}>
        <View style={styles.headerTitleWrap}>
          <SheepsheadIcon
            name="settings"
            size={20}
            color={THEME.accentEmeraldText}
            decorative
          />
          <Heading level={1} style={styles.headerTitle} numberOfLines={1}>
            {isMobile ? 'Settings' : 'Profile, Decks & Rules'}
          </Heading>
        </View>
      </View>

      {/* Tabs */}
      <View
        style={styles.tabRow}
        accessibilityRole="tablist"
        {...({
          onKeyDown: createTabListKeyDownHandler(
            ['profile', 'decks', 'rules'] as const,
            activeTab,
            setActiveTab,
          ),
        } as Record<string, unknown>)}
      >
        {(
          [
            { id: 'profile', icon: 'seats' as SheepsheadIconName, label: 'Profile' },
            { id: 'decks', icon: 'deck' as SheepsheadIconName, label: isMobile ? 'Decks' : 'Card Decks' },
            { id: 'rules', icon: 'house-rules' as SheepsheadIconName, label: isMobile ? 'Rules' : 'Rules & Coach' },
          ] as const
        ).map((t) => (
          <Pressable
            key={t.id}
            onPress={() => {
              triggerLightHaptic();
              setActiveTab(t.id);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === t.id }}
            aria-selected={activeTab === t.id}
            style={[styles.tabBtn, activeTab === t.id && styles.tabBtnActive]}
          >
            <SheepsheadIcon
              name={t.icon}
              size={15}
              color={activeTab === t.id ? THEME.textOnAccent : THEME.textSecondary}
              decorative
            />
            <Text style={[styles.tabText, activeTab === t.id && styles.tabTextActive]}>
              {t.label}
            </Text>
          </Pressable>
        ))}
      </View>

      <View role="main" style={{ flex: 1 }}>
      <ScrollView
        ref={scrollRef}
        bounces={false}
        overScrollMode="never"
        contentContainerStyle={styles.scroll}
      >
        <View style={styles.container}>
          {/* TAB 1: HUMAN PROFILE */}
          {activeTab === 'profile' && (
            <View style={styles.sectionStack}>
              {/* Human Profile Card */}
              <View style={styles.card}>
                <View style={styles.profileTop}>
                  <PlayerAvatar
                    avatarId={settings.humanAvatarId}
                    size={54}
                    badge="YOU"
                    connectionStatus="connected"
                  />
                  <View style={{ flex: 1, gap: 6 }}>
                    <View style={styles.profileTitleRow}>
                      <Heading level={2} style={styles.cardTitle}>Your Player Profile</Heading>
                    </View>
                    <Text style={styles.rankSubline}>
                      Choose your display name and portrait for Solo and Online tables.
                    </Text>
                    <TextInput
                      id="human-player-name"
                      value={humanPlayer?.name ?? 'You'}
                      onChangeText={(txt) => {
                        updatePlayerName(0, txt);
                        updateProfileDisplayName(txt);
                      }}
                      autoComplete="nickname"
                      enterKeyHint="done"
                      accessibilityLabel="Your display name"
                      style={styles.nameInput}
                      maxLength={16}
                      placeholder="Your Name"
                      placeholderTextColor={THEME.textMuted}
                    />
                  </View>
                </View>

                <Text style={styles.subLabel}>Choose Your Portrait</Text>
                <View style={styles.avatarPickerRow}>
                  {HUMAN_AVATAR_OPTIONS.map((opt) => {
                    const selected = settings.humanAvatarId === opt.id;
                    return (
                      <Pressable
                        key={opt.id}
                        onPress={() => {
                          triggerLightHaptic();
                          setHumanAvatarId(opt.id);
                        }}
                        style={[
                          styles.avatarOption,
                          selected && styles.avatarOptionActive,
                        ]}
                      >
                        <PlayerAvatar avatarId={opt.id} size={40} active={selected} />
                        <Text style={styles.avatarOptionLabel} numberOfLines={1}>
                          {isMobile ? opt.label.split(' ').slice(-1)[0] : opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Pressable
                  {...getPrefetchPressProps('/profile')}
                  onPress={() => {
                    triggerLightHaptic();
                    pushRoute('/profile');
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Manage Google account and Google Play linking"
                  style={({ pressed }) => [
                    {
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      marginTop: 12,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      borderRadius: 10,
                      backgroundColor: THEME.bgInset,
                      borderWidth: 1,
                      borderColor: isAuthenticated ? THEME.accentEmerald : THEME.borderStrong,
                    },
                    pressed && { opacity: 0.88 },
                  ]}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: THEME.textPrimary, fontSize: 13, fontWeight: '800' }}>
                      {isGuest
                        ? 'Sign in with Google or Apple'
                        : `Signed in as ${activeProfile.displayName}`}
                    </Text>
                    <Text style={{ color: THEME.textSecondary, fontSize: 11.5 }}>
                      {isGuest
                        ? 'Save your stats, lessons & paused games (guest play always stays open)'
                        : playLinked
                          ? `${providerLabel} Verified · Google Play Games Linked · Career Stats`
                          : `${providerLabel} Verified · Tap to manage your account or view Career Stats`}
                    </Text>
                  </View>
                  <Text style={{ color: THEME.goldLight, fontSize: 12, fontWeight: '900' }}>
                    {isGuest ? 'Account →' : 'Manage →'}
                  </Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* TAB 2: THEME, OPEN-SOURCE SVG CARD DECKS & COLOR SCHEMA */}
          {activeTab === 'decks' && (
            <View style={styles.sectionStack}>
              <View style={styles.card}>
                <Heading level={2} style={styles.cardTitle}>App Theme</Heading>
                <Text style={styles.cardSub}>
                  {settings.themeMode === 'system'
                    ? `Matching your device or browser appearance (currently ${resolvedTheme === 'light' ? 'Light' : 'Dark'}).`
                    : `Manually locked to ${settings.themeMode === 'light' ? 'Light' : 'Dark'} mode. Turn on Match System Theme to follow your device.`}
                </Text>
                <ToggleRow
                  label="Match System Theme"
                  sub={`Automatically switch between Light and Dark to match your device (currently ${systemTheme === 'light' ? 'Light' : 'Dark'}).`}
                  value={settings.themeMode === 'system'}
                  onValueChange={(match) => {
                    triggerLightHaptic();
                    setThemeMode(match ? 'system' : resolvedTheme);
                  }}
                />
                <View style={styles.chipRow}>
                  {(
                    [
                      { id: 'light', icon: 'theme-light' as SheepsheadIconName, label: 'Light' },
                      { id: 'dark', icon: 'theme-dark' as SheepsheadIconName, label: 'Dark' },
                    ] as const
                  ).map((opt) => {
                    const isSelected = resolvedTheme === opt.id;
                    const isManual = settings.themeMode === opt.id;
                    return (
                      <Pressable
                        key={opt.id}
                        onPress={() => {
                          triggerLightHaptic();
                          playSound('select', { pitchJitter: 0.06 });
                          setThemeMode(opt.id);
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                        accessibilityLabel={`${opt.id === 'light' ? 'Light' : 'Dark'} theme${settings.themeMode === 'system' && isSelected ? ' (active via system)' : isManual ? ' (selected)' : ''}`}
                        style={[styles.pillBtn, isSelected && styles.pillBtnActive]}
                      >
                        <SheepsheadIcon
                          name={opt.icon}
                          size={15}
                          color={isSelected ? THEME.textOnAccent : THEME.textSecondary}
                          decorative
                        />
                        <Text style={[styles.pillBtnText, isSelected && styles.pillBtnTextActive]}>
                          {opt.label}
                          {settings.themeMode === 'system' && isSelected ? ' (System)' : ''}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <View style={styles.card}>
                <Heading level={2} style={styles.cardTitle}>Suit Colors</Heading>
                <Text style={styles.cardSub}>
                  {settings.deckColorMode === '4-color'
                    ? '4-Color (Default): Spades (Black), Clubs (Green), Hearts (Red), Diamonds (Blue) — prevents Diamond vs. Heart misreads.'
                    : '2-Color Classic: Spades & Clubs (Black), Hearts & Diamonds (Red) — traditional kitchen-table deck.'}
                </Text>
                <View style={styles.chipRow}>
                  {(
                    [
                      { id: '4-color', label: '4-Color (Recommended)' },
                      { id: '2-color', label: '2-Color Classic' },
                    ] as { id: DeckColorMode; label: string }[]
                  ).map((mode) => {
                    const active = settings.deckColorMode === mode.id;
                    return (
                      <Pressable
                        key={mode.id}
                        testID={`settings-color-mode-${mode.id}`}
                        onPress={() => {
                          triggerLightHaptic();
                          playSound('select', { pitchJitter: 0.06 });
                          setDeckColorMode(mode.id);
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        style={[styles.pillBtn, active && styles.pillBtnActive]}
                      >
                        <Text style={[styles.pillBtnText, active && styles.pillBtnTextActive]}>
                          {mode.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {DECK_STYLES.map((deck) => {
                const selected = settings.deckStyle === deck.id;
                return (
                  <Pressable
                    key={deck.id}
                    onPress={() => {
                      triggerLightHaptic();
                      playSound('shuffle', { volumeScale: 0.72 });
                      setDeckStyle(deck.id);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${deck.name} deck style`}
                    style={[styles.card, selected && styles.selectedDeckCard]}
                  >
                    <View style={styles.deckHeader}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cardTitle}>{deck.name}</Text>
                        <Text style={styles.cardSub}>{deck.subtitle}</Text>
                      </View>
                      <View style={[styles.radioBadge, selected && styles.radioBadgeActive]}>
                        <Text style={[styles.radioText, selected && styles.radioTextActive]}>
                          {selected ? 'Active ✓' : 'Select'}
                        </Text>
                      </View>
                    </View>

                    <ScrollView
                      horizontal
                      bounces={false}
                      overScrollMode="never"
                      showsHorizontalScrollIndicator={false}
                      style={
                        Platform.OS === 'web'
                          ? ({ touchAction: 'pan-x', overscrollBehavior: 'none' } as any)
                          : undefined
                      }
                      contentContainerStyle={styles.deckPreviewRow}
                    >
                      {PREVIEW_CARDS.map((card) => (
                        <SvgCard
                          key={card.id}
                          card={card}
                          deckStyle={deck.id}
                          colorMode={settings.deckColorMode}
                          width={68}
                          showTrumpBadge={settings.showTrumpBadges}
                          showPointBadge={settings.showPointBadges}
                        />
                      ))}
                      <SvgCard faceDown deckStyle={deck.id} width={68} />
                    </ScrollView>
                  </Pressable>
                );
              })}

              <Text style={styles.deckFooterNote}>
                All card decks are custom-illustrated, high-contrast playing card designs.
              </Text>
            </View>
          )}

          {/* TAB 3: HOUSE RULES & COACH ASSISTS */}
          {activeTab === 'rules' && (
            <View style={styles.sectionStack}>
              <View style={styles.card}>
                <Heading level={2} style={styles.cardTitle}>Coach Assist Mode</Heading>
                <Text style={styles.cardSub}>
                  Choose how Coach feedback behaves during a live hand. Post-hand Game Review is always available.
                </Text>
                <View style={styles.chipRow}>
                  {(
                    [
                      { id: 'coach', label: 'Coach (Live Advice)' },
                      { id: 'hints', label: 'Hints (Ask Coach)' },
                      { id: 'challenge', label: 'Challenge (Review Only)' },
                    ] as { id: CoachAssistMode; label: string }[]
                  ).map((m) => {
                    const active = settings.coachMode === m.id;
                    return (
                      <Pressable
                        key={m.id}
                        onPress={() => {
                          triggerLightHaptic();
                          setCoachMode(m.id);
                        }}
                        style={[styles.pillBtn, active && styles.pillBtnActive]}
                      >
                        <SheepsheadIcon
                          name={getCoachModeIconName(m.id)}
                          size={15}
                          color={active ? THEME.textOnAccent : THEME.textSecondary}
                          decorative
                        />
                        <Text style={[styles.pillBtnText, active && styles.pillBtnTextActive]}>
                          {m.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <ToggleRow
                  label="Table Talk"
                  sub="Show bot chat and banter bubbles on picks, cracks, reveals, and big tricks. Turn off to disable all table talk."
                  value={settings.showBotBanter}
                  onValueChange={setShowBotBanter}
                />
                <ToggleRow
                  label="Trump Badge (T) on Cards"
                  sub="Adds a golden T badge to Queens, Jacks, and Diamonds."
                  value={settings.showTrumpBadges}
                  onValueChange={setShowTrumpBadges}
                />
                <ToggleRow
                  label="Point Badges (11p, 10p, 4p…) on Cards"
                  sub="Shows point values on scoring cards (A=11, 10=10, K=4, Q=3, J=2). Zero-point cards stay unmarked."
                  value={settings.showPointBadges}
                  onValueChange={setShowPointBadges}
                />
                <ToggleRow
                  label="Confirm Solo Pick & Bury"
                  sub="Warn before picking or burying when no callable partner is available, risking or forcing Going It Alone (4x)."
                  value={settings.confirmSoloBury}
                  onValueChange={setConfirmSoloBury}
                />
              </View>

              <View style={styles.card}>
                <View style={styles.reminderHeaderRow}>
                  <Heading level={2} style={styles.cardTitle}>Rule Clarification Reminders</Heading>
                  {settings.disabledRuleReminders.length > 0 && (
                    <Pressable
                      onPress={() => {
                        triggerLightHaptic();
                        resetRuleReminders();
                      }}
                      style={[styles.pillBtn, styles.pillBtnActive, styles.resetRemindersBtn]}
                      accessibilityRole="button"
                      accessibilityLabel="Show all rule reminders again"
                    >
                      <Text style={[styles.pillBtnText, styles.pillBtnTextActive, styles.resetRemindersText]}>
                        Show All Again
                      </Text>
                    </Pressable>
                  )}
                </View>
                <Text style={styles.cardSub}>
                  Show a quick rules tip when rare situations come up. Turn any off to skip them.
                </Text>
                {RULE_REMINDER_CATALOG.map((item) => {
                  const enabled = !settings.disabledRuleReminders.includes(item.id);
                  return (
                    <ToggleRow
                      key={item.id}
                      label={item.label}
                      sub={item.description}
                      value={enabled}
                      onValueChange={(next) => setRuleReminderEnabled(item.id, next)}
                    />
                  );
                })}
              </View>

              <View style={styles.card}>
                <Heading level={2} style={styles.cardTitle}>Player Count & Variant</Heading>
                {activeSummary && (
                  <View style={styles.activeMatchNotice}>
                    <Text style={styles.activeMatchNoticeTitle}>
                      Active Match Locked ({activeSummary.rulesSummary})
                    </Text>
                    <Text style={styles.activeMatchNoticeSub}>
                      Changes to seat count, partner rule, all-pass behavior, cracking, blitz, or misdeal rules will apply to your next new match without interrupting {activeSummary.handLabel}.
                    </Text>
                  </View>
                )}
                <View style={styles.chipRow}>
                  {([5, 3] as const).map((cnt) => (
                    <Pressable
                      key={cnt}
                      onPress={() => {
                        triggerLightHaptic();
                        setPlayerCount(cnt);
                      }}
                      style={[
                        styles.pillBtn,
                        settings.rules.playerCount === cnt && styles.pillBtnActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.pillBtnText,
                          settings.rules.playerCount === cnt && styles.pillBtnTextActive,
                        ]}
                      >
                        {cnt === 5 ? '5-Player Wisconsin' : '3-Player Sheepshead'}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                {settings.rules.playerCount === 5 && (
                  <>
                    <Text style={styles.subLabel}>5-Player Partner Rule</Text>
                    <View style={styles.chipRow}>
                      <Pressable
                        onPress={() => updateRules({ partnerRule: 'called-ace' })}
                        style={[
                          styles.pillBtn,
                          settings.rules.partnerRule === 'called-ace' && styles.pillBtnActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.pillBtnText,
                            settings.rules.partnerRule === 'called-ace' &&
                              styles.pillBtnTextActive,
                          ]}
                        >
                          Called Ace (Standard)
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => updateRules({ partnerRule: 'jack-of-diamonds' })}
                        accessibilityRole="button"
                        accessibilityLabel="Jack of Diamonds (J of Diamonds)"
                        accessibilityState={{ selected: settings.rules.partnerRule === 'jack-of-diamonds' }}
                        style={[
                          styles.pillBtn,
                          settings.rules.partnerRule === 'jack-of-diamonds' &&
                            styles.pillBtnActive,
                        ]}
                      >
                        <SuitText
                          text="Jack of Diamonds (J♦)"
                          colorMode={settings.deckColorMode}
                          surface={
                            settings.rules.partnerRule === 'jack-of-diamonds'
                              ? 'inherit'
                              : 'dark'
                          }
                          style={[
                            styles.pillBtnText,
                            settings.rules.partnerRule === 'jack-of-diamonds' &&
                              styles.pillBtnTextActive,
                          ]}
                        />
                      </Pressable>
                    </View>
                  </>
                )}

                <Text style={styles.subLabel}>When Everyone Passes</Text>
                <View style={styles.chipRow}>
                  <Pressable
                    onPress={() => updateRules({ allPassRule: 'leasters' })}
                    style={[
                      styles.pillBtn,
                      settings.rules.allPassRule === 'leasters' && styles.pillBtnActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.pillBtnText,
                        settings.rules.allPassRule === 'leasters' && styles.pillBtnTextActive,
                      ]}
                    >
                      Leasters (Lowest Total Wins)
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => updateRules({ allPassRule: 'doublers' })}
                    style={[
                      styles.pillBtn,
                      settings.rules.allPassRule === 'doublers' && styles.pillBtnActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.pillBtnText,
                        settings.rules.allPassRule === 'doublers' && styles.pillBtnTextActive,
                      ]}
                    >
                      Doublers (2x Redeal)
                    </Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.card}>
                <Heading level={2} style={styles.cardTitle}>Stakes & Scoring Rules</Heading>

                <ToggleRow
                  label="Allow Cracking & Recracking"
                  sub="Defenders who haven't passed can double the stakes (2x) and the Picker can recrack (4x)."
                  value={settings.rules.allowCracking}
                  onValueChange={(v) => updateRules({ allowCracking: v })}
                />
                <ToggleRow
                  label="Call a 10 Fallback"
                  sub="If the Picker holds all 3 fail Aces, allow calling a 10 as partner."
                  value={settings.rules.allowCallTen}
                  onValueChange={(v) => updateRules({ allowCallTen: v })}
                />
                <ToggleRow
                  label="Call Unknown (Card Under)"
                  sub="Called Ace only: when void in an unheld fail Ace suit (not holding all 3 fail Aces) and holding at least 1 fail card, call that Ace and place 1 fail card face-down that cannot win that trick."
                  value={settings.rules.allowUnknown}
                  onValueChange={(v) => updateRules({ allowUnknown: v })}
                />
                <ToggleRow
                  label="Schneider Bonus (2x)"
                  sub="Double points when the losing side scores under 31 points."
                  value={settings.rules.schneiderBonus}
                  onValueChange={(v) => updateRules({ schneiderBonus: v })}
                />
                <ToggleRow
                  label="No-Tricker / Schwarz Bonus (3x)"
                  sub="Triple points when the losing side takes zero tricks."
                  value={settings.rules.noTrickerBonus}
                  onValueChange={(v) => updateRules({ noTrickerBonus: v })}
                />
                <ToggleRow
                  label="Double on the Bump (2x)"
                  sub="Double stakes whenever the Picker side loses (under 61 points)."
                  value={settings.rules.doubleOnTheBump}
                  onValueChange={(v) => updateRules({ doubleOnTheBump: v })}
                />
                <Text style={styles.subLabel}>Blitz (2x Stakes on Pick)</Text>
                <Text style={styles.cardSub}>
                  Show a matching Queen pair right when picking the blind (before seeing it) to double stakes. Named for 4-color deck clarity: High Queens (Q♣ Q♠) are traditionally &ldquo;Black Queens&rdquo;, and Low Queens (Q♥ Q♦) are &ldquo;Red Queens&rdquo;.
                </Text>
                <View style={styles.chipRow}>
                  {(
                    [
                      { id: 'none', label: 'Off' },
                      { id: 'high-queens', label: 'High Queens (Q♣ Q♠)' },
                      { id: 'both-queens', label: 'High & Low (Q♣ Q♠ / Q♥ Q♦)' },
                    ] as const
                  ).map((opt) => {
                    const active = settings.rules.blitzRule === opt.id;
                    return (
                      <Pressable
                        key={opt.id}
                        onPress={() => {
                          triggerLightHaptic();
                          updateRules({ blitzRule: opt.id });
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        style={[styles.pillBtn, active && styles.pillBtnActive]}
                      >
                        <SuitText
                          text={opt.label}
                          colorMode={settings.deckColorMode}
                          surface={active ? 'inherit' : 'dark'}
                          style={[styles.pillBtnText, active && styles.pillBtnTextActive]}
                        />
                      </Pressable>
                    );
                  })}
                </View>
                <ToggleRow
                  label="No Ace, No Face, No Trump (Misdeal)"
                  sub="Automatically redeal with no score change if any player is dealt only fail 7, 8, 9, or 10 cards (no Aces, Kings, Queens, Jacks, or Diamonds)."
                  value={settings.rules.allowNoAceNoFaceNoTrump}
                  onValueChange={(v) => updateRules({ allowNoAceNoFaceNoTrump: v })}
                />
              </View>

              <View style={styles.card}>
                <Heading level={2} style={styles.cardTitle}>Sound & Table Pace</Heading>

                <ToggleRow
                  label="Card Sound Effects"
                  sub="Riffle shuffles, card dealing, snaps, bury slides, trick sweeps & pass knocks."
                  value={settings.soundEnabled}
                  onValueChange={(v) => {
                    setSoundEnabled(v);
                    if (v) {
                      setTimeout(() => playSound('play'), 30);
                    }
                  }}
                />
                {settings.soundEnabled && (
                  <View style={{ marginBottom: 8 }}>
                    <TraitSlider
                      label="Sound Volume"
                      lowLabel="Quiet"
                      highLabel="Full"
                      value={settings.soundVolume}
                      onChange={(v) => {
                        setSoundVolume(v);
                        setTimeout(() => playSound('deal'), 20);
                      }}
                    />
                    <Pressable
                      onPress={() => {
                        triggerLightHaptic();
                        playShuffleAndDeal(5);
                      }}
                      style={[styles.pillBtn, styles.testSoundBtn]}
                    >
                      <SheepsheadIcon name="sound-on" size={15} color={THEME.textSecondary} decorative />
                      <Text style={styles.pillBtnText}>Test Shuffle & Deal Sound</Text>
                    </Pressable>
                  </View>
                )}

                <ToggleRow
                  label="Auto-Advance Tricks"
                  sub="Pause briefly so you can see each trick, then continue automatically. Turn off to tap before moving on. Applies to Solo vs. Bots; online tables always advance automatically."
                  value={settings.autoAdvanceTricks}
                  onValueChange={setAutoAdvanceTricks}
                />

                <Text style={styles.subLabel}>Table Pace</Text>
                <Text style={styles.cardSub}>
                  Trick pause: {formatTrickPauseLabel(settings.animationSpeed)} · Also sets how fast bots play in Solo vs. Bots (online tables always use the standard pace).
                </Text>
                <View style={styles.chipRow}>
                  {ANIMATION_SPEED_ORDER.map((spd: AnimationSpeed) => (
                    <Pressable
                      key={spd}
                      onPress={() => {
                        triggerLightHaptic();
                        setAnimationSpeed(spd);
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: settings.animationSpeed === spd }}
                      accessibilityLabel={`${formatAnimationSpeedLabel(spd)} table pace (${formatTrickPauseLabel(spd)} trick pause)`}
                      style={[
                        styles.pillBtn,
                        settings.animationSpeed === spd && styles.pillBtnActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.pillBtnText,
                          settings.animationSpeed === spd && styles.pillBtnTextActive,
                        ]}
                      >
                        {formatAnimationSpeedLabel(spd)}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              {confirmReset ? (
                <View style={{ gap: 8 }}>
                  <Text style={[styles.toggleSub, { color: THEME.dangerText }]}>
                    This resets house rules, deck preferences, profile options, and completed lessons. Are you sure?
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <Pressable
                      onPress={() => {
                        resetDefaults();
                        setConfirmReset(false);
                      }}
                      accessibilityRole="button"
                      style={[styles.resetBtn, { flex: 1 }]}
                    >
                      <Text style={styles.resetText}>Confirm Reset</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setConfirmReset(false)}
                      accessibilityRole="button"
                      style={[styles.resetBtn, { flex: 1, borderColor: THEME.borderStrong }]}
                    >
                      <Text style={[styles.resetText, { color: THEME.textPrimary }]}>Cancel</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <Pressable
                  onPress={() => setConfirmReset(true)}
                  accessibilityRole="button"
                  style={styles.resetBtn}
                >
                  <Text style={styles.resetText}>Reset All Settings to Defaults</Text>
                </Pressable>
              )}
            </View>
          )}

          <VersionInfoCard />
        </View>
      </ScrollView>
      </View>
      <PrimaryBottomNav
        activeTab="settings"
        onActiveTabPress={() => scrollRef.current?.scrollTo({ y: 0, animated: true })}
      />
    </SafeAreaView>
  );
}

function ToggleRow({
  label,
  sub,
  value,
  onValueChange,
}: {
  label: string;
  sub: string;
  value: boolean;
  onValueChange: (val: boolean) => void;
}) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      onPress={() => onValueChange(!value)}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      aria-checked={value}
      accessibilityLabel={formatAccessibleSuitText(`${label}. ${sub}`)}
      style={({ pressed }) => [styles.toggleRow, pressed && { opacity: 0.85 }]}
    >
      <View style={{ flex: 1, paddingRight: 12 }}>
        <SuitText text={label} style={styles.toggleLabel} />
        <SuitText text={sub} style={styles.toggleSub} />
      </View>
      {Platform.OS === 'web' ? (
        <View
          aria-hidden
          pointerEvents="none"
          style={[
            styles.webSwitchTrack,
            value ? styles.webSwitchTrackOn : styles.webSwitchTrackOff,
          ]}
        >
          <View
            style={[
              styles.webSwitchThumb,
              value ? styles.webSwitchThumbOn : styles.webSwitchThumbOff,
            ]}
          />
        </View>
      ) : (
        <View
          pointerEvents="none"
          accessible={false}
          importantForAccessibility="no-hide-descendants"
        >
          <Switch
            value={value}
            onValueChange={onValueChange}
            accessible={false}
            focusable={false}
            trackColor={{ false: THEME.borderStrong, true: THEME.actionPrimary }}
            thumbColor={value ? THEME.surfaceLight : THEME.switchThumbOff}
          />
        </View>
      )}
    </Pressable>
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
    paddingHorizontal: 16,
    paddingVertical: 12,
    minHeight: 51,
    backgroundColor: THEME.bgInset,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
    gap: 10,
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  headerTitle: {
    color: THEME.textPrimary,
    fontSize: 18,
    fontWeight: '900',
  },
  tabRow: {
    flexDirection: 'row',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
    justifyContent: 'center',
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    maxWidth: 240,
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: 'center',
  },
  tabBtnActive: {
    backgroundColor: THEME.accentEmeraldSubtle,
    borderColor: THEME.accentEmerald,
  },
  tabText: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    fontWeight: '700',
  },
  tabTextActive: {
    color: THEME.accentEmeraldText,
    fontWeight: '900',
  },
  scroll: {
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingBottom: 36,
  },
  container: {
    width: '100%',
    maxWidth: 780,
  },
  sectionStack: {
    gap: 14,
  },
  card: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 14,
    padding: 15,
  },
  selectedDeckCard: {
    borderColor: THEME.accentEmerald,
    borderWidth: 2,
    backgroundColor: THEME.bgCardElevated,
  },
  cardTitle: {
    color: THEME.textPrimary,
    fontSize: 16,
    fontWeight: '800',
  },
  cardSub: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    lineHeight: 18.5,
    marginTop: 3,
  },
  reminderHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  resetRemindersBtn: {
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  resetRemindersText: {
    fontSize: 11.5,
  },
  deckFooterNote: {
    color: THEME.textMuted,
    fontSize: 11.5,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 2,
  },
  profileTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  profileTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  rankSubline: {
    color: THEME.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  avatarPickerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  avatarOption: {
    flex: 1,
    minWidth: 74,
    alignItems: 'center',
    backgroundColor: THEME.bgInset,
    borderWidth: 1.5,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 6,
    gap: 4,
  },
  avatarOptionActive: {
    borderColor: THEME.accentEmerald,
    backgroundColor: THEME.accentEmeraldSubtle,
  },
  avatarOptionLabel: {
    color: THEME.textSecondary,
    fontSize: 11.5,
    fontWeight: '700',
  },
  subLabel: {
    color: THEME.goldLight,
    fontSize: 11.5,
    fontWeight: '800',
    marginTop: 14,
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  pillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 9,
  },
  pillBtnActive: {
    backgroundColor: THEME.actionPrimary,
    borderColor: THEME.accentEmerald,
  },
  pillBtnText: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  pillBtnTextActive: {
    color: THEME.textOnAccent,
    fontWeight: '900',
  },
  nameInput: {
    color: THEME.textPrimary,
    fontSize: 16,
    fontWeight: '800',
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderInteractive,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minWidth: 120,
  },
  deckHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 12,
  },
  radioBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: THEME.bgInset,
  },
  radioBadgeActive: {
    backgroundColor: THEME.actionPrimary,
  },
  radioText: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '800',
  },
  radioTextActive: {
    color: THEME.textOnAccent,
  },
  deckPreviewRow: {
    gap: 10,
    paddingVertical: 4,
  },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 48,
    paddingVertical: 11,
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
    marginTop: 6,
  },
  webSwitchTrack: {
    width: 40,
    height: 22,
    borderRadius: 11,
    padding: 2,
    justifyContent: 'center',
  },
  webSwitchTrackOn: {
    backgroundColor: THEME.actionPrimary,
    borderWidth: 1,
    borderColor: THEME.accentEmerald,
  },
  webSwitchTrackOff: {
    backgroundColor: THEME.switchTrackOff,
    borderWidth: 1,
    borderColor: THEME.borderInteractive,
  },
  webSwitchThumb: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  webSwitchThumbOn: {
    backgroundColor: THEME.accentEmeraldText,
    alignSelf: 'flex-end',
  },
  webSwitchThumbOff: {
    backgroundColor: THEME.switchThumbOff,
    alignSelf: 'flex-start',
  },
  toggleLabel: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  toggleSub: {
    color: THEME.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  resetBtn: {
    backgroundColor: THEME.dangerSubtle,
    borderWidth: 1,
    borderColor: THEME.dangerBorder,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  resetText: {
    color: THEME.dangerText,
    fontSize: 14,
    fontWeight: '800',
  },
  testSoundBtn: {
    alignSelf: 'flex-start',
    marginTop: 10,
    backgroundColor: THEME.accentEmeraldSubtle,
    borderColor: THEME.accentEmerald,
  },
  activeMatchNotice: {
    backgroundColor: THEME.goldSubtle,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
    marginTop: 8,
    marginBottom: 4,
    gap: 2,
  },
  activeMatchNoticeTitle: {
    color: THEME.goldLight,
    fontSize: 12,
    fontWeight: '800',
  },
  activeMatchNoticeSub: {
    color: THEME.textSecondary,
    fontSize: 11.5,
    lineHeight: 16.5,
  },
});
