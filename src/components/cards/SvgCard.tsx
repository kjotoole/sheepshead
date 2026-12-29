import React, { useCallback, useId } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Polygon,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import { getSuitColors } from '../../engine/cards';
import { Card, CardId, DeckColorMode, DeckStyleId, Rank, Suit } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { getDeckStyleMeta } from './deckStyles';
import { getSuitPath } from './SuitIcon';

export interface SvgCardProps {
  card?: Card;
  deckStyle?: DeckStyleId;
  colorMode?: DeckColorMode;
  width?: number;
  faceDown?: boolean;
  selected?: boolean;
  highlighted?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  showTrumpBadge?: boolean;
  showPointBadge?: boolean;
  leftAlignedIndices?: boolean;
  selectedLift?: number;
  highlightedLift?: number;
  onPress?: () => void;
  onPressCard?: (cardId: CardId) => void;
  onDisabledPressCard?: (cardId: CardId) => void;
}

/**
 * Pure vector SVG suit pip paths centered at (0,0) inside a [-10..10, -10..10] box.
 * Supports crisp 4-color rendering:
 * - Spades: Black (#14181F)
 * - Clubs: Green (#15803D)
 * - Hearts: Red (#DC2626)
 * - Diamonds: Blue (#2563EB)
 */
function SuitPip({
  suit,
  x,
  y,
  scale = 1,
  inverted = false,
  geometric = false,
  colorMode = '4-color',
  colorOverride,
}: {
  suit: Suit;
  x: number;
  y: number;
  scale?: number;
  inverted?: boolean;
  geometric?: boolean;
  colorMode?: DeckColorMode;
  colorOverride?: string;
}) {
  const fill = colorOverride ?? getSuitColors(colorMode)[suit].primary;
  const transform = `translate(${x}, ${y}) rotate(${inverted ? 180 : 0}) scale(${scale})`;
  const d = getSuitPath(suit, geometric);

  return (
    <G transform={transform}>
      <Path d={d} fill={fill} />
    </G>
  );
}

/** Traditional playing-card pip positions inside viewBox 0..100 x 0..140 */
const CLASSIC_PIPS: Record<'7' | '8' | '9' | '10', { x: number; y: number; inv?: boolean }[]> = {
  '7': [
    { x: 35, y: 36 },
    { x: 65, y: 36 },
    { x: 50, y: 54 },
    { x: 35, y: 70 },
    { x: 65, y: 70 },
    { x: 35, y: 104, inv: true },
    { x: 65, y: 104, inv: true },
  ],
  '8': [
    { x: 35, y: 34 },
    { x: 65, y: 34 },
    { x: 50, y: 52 },
    { x: 35, y: 70 },
    { x: 65, y: 70 },
    { x: 50, y: 88, inv: true },
    { x: 35, y: 106, inv: true },
    { x: 65, y: 106, inv: true },
  ],
  '9': [
    { x: 34, y: 32 },
    { x: 66, y: 32 },
    { x: 34, y: 57 },
    { x: 66, y: 57 },
    { x: 50, y: 70 },
    { x: 34, y: 83, inv: true },
    { x: 66, y: 83, inv: true },
    { x: 34, y: 108, inv: true },
    { x: 66, y: 108, inv: true },
  ],
  '10': [
    { x: 34, y: 30 },
    { x: 66, y: 30 },
    { x: 50, y: 44 },
    { x: 34, y: 57 },
    { x: 66, y: 57 },
    { x: 34, y: 83, inv: true },
    { x: 66, y: 83, inv: true },
    { x: 50, y: 96, inv: true },
    { x: 34, y: 110, inv: true },
    { x: 66, y: 110, inv: true },
  ],
};

function CourtEmblem({
  rank,
  suit,
  deckStyle,
  colorMode,
}: {
  rank: 'J' | 'Q' | 'K';
  suit: Suit;
  deckStyle: DeckStyleId;
  colorMode: DeckColorMode;
}) {
  const palette = getSuitColors(colorMode)[suit];
  const color = palette.primary;
  const tint = palette.tint;
  const gold = '#D97706';
  const goldLight = '#FDE68A';

  if (deckStyle === 'modern') {
    return (
      <G>
        <Circle cx={52} cy={72} r={24} fill={tint} stroke={color} strokeWidth={1.8} />
        <SuitPip suit={suit} x={52} y={76} scale={1.3} geometric colorMode={colorMode} />
        <SvgText
          x={52}
          y={59}
          textAnchor="middle"
          fontSize={12}
          fontWeight="800"
          fill={color}
        >
          {rank === 'Q' ? 'QUEEN' : rank === 'K' ? 'KING' : 'JACK'}
        </SvgText>
      </G>
    );
  }

  return (
    <G>
      {/* Ornate court frame */}
      <Rect
        x={23}
        y={26}
        width={54}
        height={88}
        rx={5}
        fill={tint}
        fillOpacity={deckStyle === 'heritage' ? 0.55 : 0.35}
        stroke={deckStyle === 'heritage' ? '#B48838' : color}
        strokeWidth={1.3}
      />
      <Rect
        x={26}
        y={29}
        width={48}
        height={82}
        rx={3}
        fill="none"
        stroke={gold}
        strokeOpacity={0.55}
        strokeWidth={0.8}
        strokeDasharray={deckStyle === 'heritage' ? '3,2' : undefined}
      />

      {/* Crown / Halberd crest for Q, K, J */}
      {rank === 'Q' && (
        <G transform="translate(50, 50)">
          <Polygon
            points="-16,8 -19,-7 -8,0 0,-12 8,0 19,-7 16,8"
            fill={goldLight}
            stroke={gold}
            strokeWidth={1.6}
          />
          <Circle cx={0} cy={-13} r={2.3} fill={color} />
          <Circle cx={-19} cy={-8} r={2} fill={color} />
          <Circle cx={19} cy={-8} r={2} fill={color} />
          <Rect x={-16} y={8} width={32} height={4.5} rx={1.5} fill={gold} />
        </G>
      )}

      {rank === 'K' && (
        <G transform="translate(50, 50)">
          <Path
            d="M -16 8 L -18 -5 L -8 1 L 0 -10 L 8 1 L 18 -5 L 16 8 Z"
            fill={goldLight}
            stroke={gold}
            strokeWidth={1.6}
          />
          <Line x1={0} y1={-16} x2={0} y2={-9} stroke={gold} strokeWidth={2.2} />
          <Line x1={-4} y1={-13} x2={4} y2={-13} stroke={gold} strokeWidth={2} />
          <Rect x={-17} y={8} width={34} height={5} rx={1.5} fill={color} />
        </G>
      )}

      {rank === 'J' && (
        <G transform="translate(50, 49)">
          {/* Shield + Knight chevron */}
          <Path
            d="M -14 -10 L 14 -10 L 14 2 C 14 11 0 16 0 16 C 0 16 -14 11 -14 2 Z"
            fill={goldLight}
            stroke={gold}
            strokeWidth={1.6}
          />
          <Path d="M -8 -2 L 0 -8 L 8 -2 L 0 7 Z" fill={color} />
        </G>
      )}

      {/* Center Suit Medallion */}
      <Circle cx={50} cy={83} r={14} fill="#FFFFFF" stroke={color} strokeWidth={1.2} />
      <SuitPip suit={suit} x={50} y={83} scale={0.95} colorMode={colorMode} />

      {/* Subtle role ribbon */}
      <SvgText
        x={50}
        y={107}
        textAnchor="middle"
        fontSize={8}
        fontWeight="700"
        letterSpacing={1}
        fill={color}
      >
        {rank === 'Q' ? 'QUEEN' : rank === 'K' ? 'KING' : 'JACK'}
      </SvgText>
    </G>
  );
}

const CardBackSvg = React.memo(function CardBackSvg({
  deckStyle,
  width,
  height,
}: {
  deckStyle: DeckStyleId;
  width: number;
  height: number;
}) {
  const meta = getDeckStyleMeta(deckStyle);
  const gradId = useId();
  return (
    <Svg width={width} height={height} viewBox="0 0 100 140" aria-hidden accessible={false} focusable={false}>
      <Defs>
        <LinearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={meta.backPrimary} />
          <Stop offset="1" stopColor={meta.backSecondary} />
        </LinearGradient>
      </Defs>
      <Rect x={1} y={1} width={98} height={138} rx={9} fill="#FFFFFF" stroke="#94A3B8" strokeWidth={1.4} />
      <Rect x={6} y={6} width={88} height={128} rx={6} fill={`url(#${gradId})`} />
      <Rect
        x={11}
        y={11}
        width={78}
        height={118}
        rx={4}
        fill="none"
        stroke={meta.backPatternColor}
        strokeWidth={1.2}
        strokeOpacity={0.75}
      />
      {/* Diamond lattice pattern */}
      {[30, 50, 70, 90, 110].map((cy) => (
        <G key={cy} opacity={0.28}>
          <Polygon
            points={`30,${cy - 9} 40,${cy} 30,${cy + 9} 20,${cy}`}
            fill="none"
            stroke={meta.backPatternColor}
            strokeWidth={1}
          />
          <Polygon
            points={`70,${cy - 9} 80,${cy} 70,${cy + 9} 60,${cy}`}
            fill="none"
            stroke={meta.backPatternColor}
            strokeWidth={1}
          />
        </G>
      ))}
      {/* Center Sheepshead crest */}
      <Circle
        cx={50}
        cy={70}
        r={20}
        fill={meta.backSecondary}
        stroke={meta.backPatternColor}
        strokeWidth={1.5}
      />
      <SuitPip suit="clubs" x={50} y={59} scale={0.55} colorOverride={meta.backPatternColor} />
      <SuitPip suit="spades" x={61} y={70} scale={0.55} colorOverride={meta.backPatternColor} />
      <SuitPip suit="hearts" x={50} y={81} scale={0.55} colorOverride={meta.backPatternColor} />
      <SuitPip suit="diamonds" x={39} y={70} scale={0.55} colorOverride={meta.backPatternColor} />
    </Svg>
  );
});

export const SvgCard = React.memo(function SvgCard({
  card,
  deckStyle = 'classic',
  colorMode = '4-color',
  width = 86,
  faceDown = false,
  selected = false,
  highlighted = false,
  disabled = false,
  disabledReason,
  showTrumpBadge = false,
  showPointBadge = false,
  leftAlignedIndices = false,
  selectedLift = -14,
  highlightedLift = -8,
  onPress,
  onPressCard,
  onDisabledPressCard,
}: SvgCardProps) {
  const styles = useThemedStyles(createStyles);
  const height = Math.round(width * 1.4);
  const meta = getDeckStyleMeta(deckStyle);

  const canClickWhenDisabled = Boolean(disabled && onDisabledPressCard);

  const handlePress = useCallback(() => {
    if (disabled) {
      if (onDisabledPressCard && card) {
        onDisabledPressCard(card.id);
      }
      return;
    }
    if (onPressCard && card) {
      onPressCard(card.id);
    } else {
      onPress?.();
    }
  }, [disabled, onDisabledPressCard, onPressCard, card, onPress]);

  const handleDisabledKeyDown = useCallback(
    (e: { key?: string; preventDefault?: () => void }) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault?.();
        handlePress();
      }
    },
    [handlePress],
  );

  const interactive = Boolean(onPress || onPressCard || canClickWhenDisabled);

  const content = faceDown || !card ? (
    <CardBackSvg deckStyle={deckStyle} width={width} height={height} />
  ) : (
    <CardFaceSvg
      card={card}
      deckStyle={deckStyle}
      colorMode={colorMode}
      width={width}
      height={height}
      stockColor={meta.stockColor}
      borderColor={meta.borderColor}
      showTrumpBadge={showTrumpBadge}
      showPointBadge={showPointBadge}
      leftAlignedIndices={leftAlignedIndices}
      selected={selected}
      highlighted={highlighted}
    />
  );

  const cardNode = (
    <View style={[styles.cardBase, { width, height }]}>
      {content}
      {disabled && <View pointerEvents="none" style={styles.disabledScrim} />}
    </View>
  );

  const containerStyle = [
    styles.cardWrap,
    { width, height },
    selected && styles.selectedCard,
    selected && selectedLift !== 0 && { transform: [{ translateY: selectedLift }] },
    highlighted && !selected && styles.highlightedCard,
    highlighted && !selected && highlightedLift !== 0 && { transform: [{ translateY: highlightedLift }] },
  ];

  const cardLabel =
    faceDown || !card
      ? 'Face down card'
      : `${card.rank} of ${card.suit}${card.isTrump ? ', trump' : ''}${card.points > 0 ? `, ${card.points} points` : ''}`;

  if (!interactive) {
    return (
      <View style={containerStyle} role="img" accessibilityLabel={cardLabel}>
        {cardNode}
      </View>
    );
  }

  if (canClickWhenDisabled) {
    if (Platform.OS === 'web') {
      return React.createElement(
        'div',
        {
          role: 'button',
          tabIndex: 0,
          'aria-disabled': 'true',
          'aria-pressed': selected ? 'true' : 'false',
          'aria-label': cardLabel,
          'aria-description': disabledReason,
          onClick: handlePress,
          onKeyDown: handleDisabledKeyDown,
          style: {
            width,
            height,
            position: 'relative',
            display: 'flex',
            cursor: 'not-allowed',
            outlineOffset: 2,
            borderRadius: 8,
            userSelect: 'none',
            WebkitUserSelect: 'none',
          },
        },
        cardNode,
      );
    }
    return (
      <View
        style={containerStyle}
        accessibilityRole="button"
        accessibilityState={{ disabled: true }}
        accessibilityLabel={cardLabel}
        accessibilityHint={disabledReason}
        onStartShouldSetResponder={() => true}
        onResponderRelease={handlePress}
      >
        {cardNode}
      </View>
    );
  }

  return (
    <Pressable
      onPress={disabled ? undefined : handlePress}
      disabled={disabled}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        ...containerStyle,
        hovered && !disabled && !selected && !highlighted && styles.hoveredCard,
        pressed && !disabled && styles.pressedCard,
      ]}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      aria-disabled={disabled}
      aria-pressed={selected}
      accessibilityLabel={cardLabel}
      accessibilityHint={disabled && disabledReason ? disabledReason : undefined}
    >
      {cardNode}
    </Pressable>
  );
});

const CardFaceSvg = React.memo(function CardFaceSvg({
  card,
  deckStyle,
  colorMode,
  width,
  height,
  stockColor,
  borderColor,
  showTrumpBadge,
  showPointBadge,
  leftAlignedIndices,
  selected,
  highlighted,
}: {
  card: Card;
  deckStyle: DeckStyleId;
  colorMode: DeckColorMode;
  width: number;
  height: number;
  stockColor: string;
  borderColor: string;
  showTrumpBadge: boolean;
  showPointBadge: boolean;
  leftAlignedIndices: boolean;
  selected: boolean;
  highlighted: boolean;
}) {
  const { theme: THEME } = useTheme();
  const suitPalette = getSuitColors(colorMode)[card.suit];
  const suitColor = suitPalette.primary;
  const suitTint = suitPalette.tint;
  const isJumbo = deckStyle === 'jumbo';
  const isModern = deckStyle === 'modern';
  const isHeritage = deckStyle === 'heritage';

  const strokeColor = selected
    ? THEME.gold
    : highlighted
      ? THEME.accentEmerald
      : borderColor;
  const strokeWidth = selected || highlighted ? 2.8 : 1.4;

  const isCourt = card.rank === 'J' || card.rank === 'Q' || card.rank === 'K';
  const isAce = card.rank === 'A';
  const isPipNumber =
    card.rank === '7' || card.rank === '8' || card.rank === '9' || card.rank === '10';
  const hasPointBadge = showPointBadge && card.points > 0;
  const isHighPointCard = card.points >= 10;
  const pointPillW = isHighPointCard ? 33 : isJumbo && isCourt ? 23.5 : 27;
  const pointPillH = 20;
  const pointBadgeX = isJumbo && isCourt ? 15 : 3.5 + pointPillW / 2;
  const pointBadgeY = isJumbo ? 122 : 123;
  const coachStarY = hasPointBadge ? pointBadgeY - 22 : 123;

  return (
    <Svg width={width} height={height} viewBox="0 0 100 140" aria-hidden accessible={false} focusable={false}>
      {/* Card stock */}
      <Rect
        x={1.5}
        y={1.5}
        width={97}
        height={137}
        rx={9}
        fill={stockColor}
        stroke={strokeColor}
        strokeWidth={strokeWidth}
      />

      {/* Heritage inner gilded frame */}
      {isHeritage && (
        <Rect
          x={5.5}
          y={5.5}
          width={89}
          height={129}
          rx={6}
          fill="none"
          stroke="#D4AF6A"
          strokeWidth={0.9}
        />
      )}

      {/* Modern color-coded left edge bar for ultra-fast 4-color suit scanning */}
      {isModern && (
        <Rect x={2.5} y={10} width={5.5} height={120} rx={2.5} fill={suitColor} opacity={0.9} />
      )}

      {/* Jumbo high-contrast tinted header strip */}
      {isJumbo && (
        <Rect x={4} y={4} width={92} height={36} rx={6} fill={suitTint} opacity={0.9} />
      )}

      {/* Top-Left Corner Index */}
      {isJumbo ? (
        <G>
          <SvgText
            x={leftAlignedIndices ? (card.rank === '10' ? 21 : 19) : card.rank === '10' ? 24 : 20}
            y={leftAlignedIndices ? 29 : 31}
            textAnchor="middle"
            fontSize={leftAlignedIndices ? (card.rank === '10' ? 21 : 24) : card.rank === '10' ? 24 : 27}
            fontWeight="900"
            fill={suitColor}
          >
            {card.rank}
          </SvgText>
          {leftAlignedIndices ? (
            <SuitPip suit={card.suit} x={17} y={49} scale={0.82} geometric colorMode={colorMode} />
          ) : (
            <SuitPip suit={card.suit} x={77} y={22} scale={1.15} geometric colorMode={colorMode} />
          )}
        </G>
      ) : (
        <G>
          <SvgText
            x={isModern ? 19 : 14}
            y={23}
            textAnchor="middle"
            fontSize={card.rank === '10' ? 14.5 : 17}
            fontWeight={isHeritage ? '700' : '800'}
            fill={suitColor}
          >
            {card.rank}
          </SvgText>
          <SuitPip
            suit={card.suit}
            x={isModern ? 19 : 14}
            y={35}
            scale={0.62}
            geometric={isModern}
            colorMode={colorMode}
          />
        </G>
      )}

      {/* Bottom-Right Mirrored Corner Index (classic, heritage, modern) */}
      {!isJumbo && (
        <G transform="rotate(180 50 70)">
          <SvgText
            x={isModern ? 14 : 14}
            y={23}
            textAnchor="middle"
            fontSize={card.rank === '10' ? 14.5 : 17}
            fontWeight={isHeritage ? '700' : '800'}
            fill={suitColor}
          >
            {card.rank}
          </SvgText>
          <SuitPip
            suit={card.suit}
            x={14}
            y={35}
            scale={0.62}
            geometric={isModern}
            colorMode={colorMode}
          />
        </G>
      )}

      {/* Center Artwork by Deck Style */}
      {isJumbo ? (
        <G>
          <SuitPip suit={card.suit} x={50} y={84} scale={2.85} geometric colorMode={colorMode} />
          {isCourt && (
            <G>
              <Rect
                x={hasPointBadge ? 27.5 : 21}
                y={113}
                width={hasPointBadge ? 46.5 : 58}
                height={18}
                rx={9}
                fill={suitColor}
              />
              <SvgText
                x={hasPointBadge ? 50.75 : 50}
                y={125.2}
                textAnchor="middle"
                fontSize={card.rank === 'Q' && hasPointBadge ? 9.2 : hasPointBadge ? 10 : 11}
                fontWeight="800"
                fill="#FFFFFF"
              >
                {card.rank === 'Q' ? 'QUEEN' : card.rank === 'K' ? 'KING' : 'JACK'}
              </SvgText>
            </G>
          )}
        </G>
      ) : isAce ? (
        <G>
          {(isClassicOrHeritage(deckStyle)) && (
            <Circle
              cx={50}
              cy={70}
              r={24}
              fill={suitTint}
              fillOpacity={0.45}
              stroke={isHeritage ? '#C8A96E' : suitColor}
              strokeWidth={1.2}
              strokeDasharray="3,2"
            />
          )}
          <SuitPip
            suit={card.suit}
            x={isModern ? 53 : 50}
            y={70}
            scale={2.25}
            geometric={isModern}
            colorMode={colorMode}
          />
        </G>
      ) : isCourt ? (
        <CourtEmblem
          rank={card.rank as 'J' | 'Q' | 'K'}
          suit={card.suit}
          deckStyle={deckStyle}
          colorMode={colorMode}
        />
      ) : isPipNumber && isModern ? (
        <G>
          <SuitPip suit={card.suit} x={53} y={70} scale={2.1} geometric colorMode={colorMode} />
          {!hasPointBadge && card.points > 0 && (
            <SvgText
              x={53}
              y={109}
              textAnchor="middle"
              fontSize={11}
              fontWeight="700"
              fill={suitColor}
              opacity={0.75}
            >
              {`${card.points} PTS`}
            </SvgText>
          )}
        </G>
      ) : isPipNumber ? (
        <G>
          {CLASSIC_PIPS[card.rank as '7' | '8' | '9' | '10'].map((pip, idx) => (
            <SuitPip
              key={idx}
              suit={card.suit}
              x={pip.x}
              y={pip.y}
              scale={0.86}
              inverted={pip.inv}
              colorMode={colorMode}
            />
          ))}
        </G>
      ) : null}

      {/* Optional Trump Badge for Learning / Tips Mode */}
      {showTrumpBadge && card.isTrump && (
        leftAlignedIndices ? (
          <G transform={isJumbo ? 'translate(17, 71)' : isModern ? 'translate(19, 53)' : 'translate(13.5, 53)'}>
            <Circle
              cx={0}
              cy={0}
              r={isJumbo ? 8.2 : 7.6}
              fill={THEME.gold}
              stroke={THEME.bgDeep}
              strokeWidth={1.2}
            />
            <SvgText
              x={0}
              y={isJumbo ? 3.6 : 3.3}
              textAnchor="middle"
              fontSize={isJumbo ? 10.5 : 9.6}
              fontWeight="900"
              fill={THEME.textOnGold}
            >
              T
            </SvgText>
          </G>
        ) : (
          <G transform={isJumbo ? 'translate(82.5, 122)' : 'translate(82.5, 17.5)'}>
            <Circle cx={0} cy={0} r={9.8} fill={THEME.gold} stroke={THEME.bgDeep} strokeWidth={1.4} />
            <SvgText
              x={0}
              y={4}
              textAnchor="middle"
              fontSize={11.5}
              fontWeight="900"
              fill={THEME.textOnGold}
            >
              T
            </SvgText>
          </G>
        )
      )}

      {/* Optional Point Value Badge (A=11p, 10=10p, K=4p, Q=3p, J=2p; 9/8/7 unmarked) */}
      {hasPointBadge && (
        <G transform={`translate(${pointBadgeX}, ${pointBadgeY})`}>
          <Rect
            x={-pointPillW / 2}
            y={-pointPillH / 2}
            width={pointPillW}
            height={pointPillH}
            rx={pointPillH / 2}
            fill={isHighPointCard ? '#1F1E1C' : '#57534E'}
            stroke={isHighPointCard ? '#D4AF37' : '#FFFFFF'}
            strokeWidth={isHighPointCard ? 1.3 : 1}
          />
          <SvgText
            x={0}
            y={4}
            textAnchor="middle"
            fontSize={isJumbo && isCourt ? 10.5 : 12}
            fontWeight="900"
            fill={isHighPointCard ? '#FDE68A' : '#FFFFFF'}
          >
            {`${card.points}p`}
          </SvgText>
        </G>
      )}

      {/* Coach Recommended Star Badge */}
      {highlighted && !selected && (
        <G transform={`translate(17, ${coachStarY})`}>
          <Circle cx={0} cy={0} r={9.5} fill={THEME.actionPrimary} stroke={THEME.textOnAccent} strokeWidth={1.4} />
          <SvgText
            x={0}
            y={3.8}
            textAnchor="middle"
            fontSize={11}
            fontWeight="900"
            fill={THEME.textOnAccent}
          >
            ★
          </SvgText>
        </G>
      )}
    </Svg>
  );
});

function isClassicOrHeritage(style: DeckStyleId): boolean {
  return style === 'classic' || style === 'heritage';
}

export function getRankDisplay(rank: Rank): string {
  return rank;
}

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  cardWrap: {
    borderRadius: 10,
    shadowColor: THEME.shadowColor,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.28,
    shadowRadius: 5,
    elevation: 4,
  },
  selectedCard: {
    shadowColor: THEME.gold,
    shadowOpacity: 0.55,
    shadowRadius: 10,
    elevation: 8,
  },
  highlightedCard: {
    shadowColor: THEME.accentEmerald,
    shadowOpacity: 0.55,
    shadowRadius: 9,
    elevation: 7,
  },
  cardBase: {
    borderRadius: 9,
    overflow: 'hidden',
  },
  disabledScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    borderRadius: 9,
  },
  hoveredCard: {
    transform: [{ translateY: -8 }],
  },
  pressedCard: {
    transform: [{ translateY: -6 }, { scale: 0.98 }],
  },
});
