import React from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { getCard, getSuitColors, TRUMP_RANKING } from '../../engine/cards';
import { DeckColorMode, DeckStyleId } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useThemedStyles } from '../../theme/ThemeContext';
import { isGeometricDeckStyle, SuitIcon } from '../cards/SuitIcon';
import { SvgCard } from '../cards/SvgCard';
import { AppModal } from '../ui/AppModal';
import { ChessButton } from '../ui/ChessButton';
import { Heading } from '../ui/Heading';

interface QuickRulesModalProps {
  visible: boolean;
  deckStyle: DeckStyleId;
  colorMode?: DeckColorMode;
  onClose: () => void;
  onOpenAcademy?: () => void;
}

const TRUMP_CARDS = TRUMP_RANKING.map(getCard);

export const QuickRulesModal = React.memo(function QuickRulesModal({
  visible,
  deckStyle,
  colorMode = '4-color',
  onClose,
  onOpenAcademy,
}: QuickRulesModalProps) {
  const styles = useThemedStyles(createStyles);
  if (!visible) return null;
  const suitColors = getSuitColors(colorMode);
  return (
    <AppModal
      visible={visible}
      title="Sheepshead Quick Reference"
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close quick rules"
        />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Heading level={1} style={styles.title}>Sheepshead Quick Reference</Heading>
            <ChessButton title="Done" onPress={onClose} size="sm" variant="primary" />
          </View>
          <ScrollView
            bounces={false}
            overScrollMode="never"
            contentContainerStyle={styles.content}
          >
            <Text style={styles.sectionTitle}>
              {colorMode === '2-color' ? '1. 2-Color Classic Suit Key' : '1. 4-Color Suit Key'}
            </Text>
            <View style={styles.suitRow}>
              {(['spades', 'clubs', 'hearts', 'diamonds'] as const).map((s) => (
                <View key={s} style={[styles.suitChip, { borderColor: suitColors[s].primary }]}>
                  <SuitIcon
                    suit={s}
                    size={16}
                    colorMode={colorMode}
                    geometric={isGeometricDeckStyle(deckStyle)}
                    decorative
                  />
                  <Text style={styles.suitLabel}>{suitColors[s].label}</Text>
                </View>
              ))}
            </View>

            <Text style={styles.sectionTitle}>2. All 14 Trumps (Highest → Lowest)</Text>
            <Text style={styles.bodyText}>
              {colorMode === '2-color'
                ? 'All Queens, all Jacks, and all Diamonds are ALWAYS trump — never fail!'
                : 'All Queens, all Jacks, and all Diamonds (blue) are ALWAYS trump — never fail!'}
            </Text>
            <ScrollView
              horizontal
              bounces={false}
              overScrollMode="never"
              showsHorizontalScrollIndicator={false}
              style={[
                styles.cardStrip,
                Platform.OS === 'web'
                  ? ({ touchAction: 'pan-x', overscrollBehavior: 'none' } as any)
                  : null,
              ]}
            >
              <View style={styles.cardRow}>
                {TRUMP_CARDS.map((card) => (
                  <SvgCard
                    key={card.id}
                    card={card}
                    deckStyle={deckStyle}
                    colorMode={colorMode}
                    width={54}
                    showPointBadge
                  />
                ))}
              </View>
            </ScrollView>

            <Text style={styles.sectionTitle}>3. Fail Suit Order & Point Values (120 Total)</Text>
            <Text style={styles.bodyText}>
              Fail suits (Clubs, Spades, Hearts without Q & J) rank: A (11) &gt; 10 (10) &gt; K (4) &gt; 9 (0) &gt; 8 (0) &gt; 7 (0).{'\n'}
              Queens = 3 pts each · Jacks = 2 pts each.
            </Text>

            <Text style={styles.sectionTitle}>4. Winning a Hand</Text>
            <Text style={styles.bodyText}>
              • The Picker side needs 61+ points (tricks + 2 buried cards) to win.{'\n'}
              • Jack of Diamonds (J♦ mode): the J♦ holder is automatically the secret partner—no call or announcement. If the Picker holds or buries J♦, they play alone secretly until J♦ is played or the hand ends.{'\n'}
              • Call-10 fallback (optional): only when the Picker holds all 3 fail Aces.{'\n'}
              • Unknown / Card Under (optional): in Called Ace mode when void in an unheld Ace suit (and not holding all 3 fail Aces), call that Ace with 1 face-down Card Under that cannot win when that suit is led.{'\n'}
              • Schneider (losing side &lt; 31 pts) doubles the stakes (2x).{'\n'}
              • No-Tricker / Schwarz (0 tricks for the losing side) triples the stakes (3x).{'\n'}
              • Double on the Bump (optional): doubles the stakes (2x) whenever the Picker side loses.{'\n'}
              • Leasters (all pass): take at least 1 trick with the fewest points; the blind goes to the last trick winner.
            </Text>

            {Platform.OS === 'web' && (
              <>
                <Text style={styles.sectionTitle}>5. Keyboard Shortcuts</Text>
                <Text style={styles.bodyText}>
                  1–9 / 0 play card · Space / Enter continue · P Pick · X Pass · H Hint · L Last Trick · R Rules · M Mute · Esc Pause
                </Text>
              </>
            )}

            {onOpenAcademy && (
              <View style={styles.academyCtaWrap}>
                <ChessButton
                  icon="academy"
                  title="Learn in Coach Academy (15 Live Deals)"
                  onPress={() => {
                    onClose();
                    onOpenAcademy();
                  }}
                  size="sm"
                  variant="secondary"
                />
              </View>
            )}
          </ScrollView>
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
    maxWidth: 620,
    maxHeight: '88%',
    backgroundColor: THEME.bgCard,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 18,
    fontWeight: '900',
  },
  content: {
    padding: 18,
    gap: 10,
  },
  sectionTitle: {
    color: THEME.goldLight,
    fontSize: 14,
    fontWeight: '800',
    marginTop: 6,
  },
  bodyText: {
    color: THEME.textSecondary,
    fontSize: 14,
    lineHeight: 21,
  },
  suitRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  suitChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: THEME.neutralTintBg,
    borderWidth: 1.2,
  },
  suitLabel: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  cardStrip: {
    marginVertical: 6,
  },
  cardRow: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 4,
  },
  academyCtaWrap: {
    marginTop: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
  },
});
