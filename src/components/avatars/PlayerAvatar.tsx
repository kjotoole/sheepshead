import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Ellipse, G, Path, Polygon, Rect } from 'react-native-svg';
import { AvatarId, ConnectionStatus } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';

interface PlayerAvatarProps {
  avatarId?: AvatarId;
  size?: number;
  active?: boolean;
  activeColor?: string;
  badge?: 'BOT' | 'COACH' | 'YOU' | 'HUMAN' | 'HOST' | 'PLAY';
  connectionStatus?: ConnectionStatus;
}

interface PortraitSpec {
  bg: string;
  bgAccent: string;
  shirt: string;
  skin: string;
  hair: string;
  hairStyle: 'short' | 'bob' | 'crown' | 'cap' | 'bald' | 'parted' | 'bun' | 'slick';
  glasses?: boolean;
  sunglasses?: boolean;
  beard?: boolean;
  mustache?: boolean;
  hat?: 'cap' | 'crown' | 'visor' | 'headset' | 'beret';
  hatColor?: string;
  suitSymbol?: 'clubs' | 'diamonds' | 'hearts' | 'spades';
}

const PORTRAITS: Record<AvatarId, PortraitSpec> = {
  'human-classic': {
    bg: '#3A5A40',
    bgAccent: '#588157',
    shirt: '#81B64C',
    skin: '#F3C6A5',
    hair: '#3B2F2F',
    hairStyle: 'parted',
  },
  'human-cap': {
    bg: '#1E3A5F',
    bgAccent: '#2B5488',
    shirt: '#E58F2A',
    skin: '#E0AC8B',
    hair: '#4A3728',
    hairStyle: 'short',
    hat: 'cap',
    hatColor: '#81B64C',
  },
  'human-glasses': {
    bg: '#3B3456',
    bgAccent: '#544B7A',
    shirt: '#1BADA6',
    skin: '#F7D3BA',
    hair: '#2B2B2B',
    hairStyle: 'short',
    glasses: true,
  },
  'human-crown': {
    bg: '#4A3616',
    bgAccent: '#705121',
    shirt: '#CA3431',
    skin: '#D49A74',
    hair: '#1F1B18',
    hairStyle: 'slick',
    hat: 'crown',
    hatColor: '#F7C631',
  },
  coach: {
    bg: '#1B5E63',
    bgAccent: '#1BADA6',
    shirt: '#81B64C',
    skin: '#F4C9A8',
    hair: '#5A4636',
    hairStyle: 'parted',
    glasses: true,
    mustache: true,
    hat: 'headset',
    hatColor: '#262421',
  },
  'bot-fritz': {
    bg: '#33536E',
    bgAccent: '#5C8BB0',
    shirt: '#5C8BB0',
    skin: '#F5CBB0',
    hair: '#8D5B4C',
    hairStyle: 'short',
    mustache: true,
  },
  'bot-merlin': {
    bg: '#3F5A32',
    bgAccent: '#658D50',
    shirt: '#B5881A',
    skin: '#F2C19E',
    hair: '#D1D5DB',
    hairStyle: 'bald',
    glasses: true,
    beard: true,
  },
  'bot-klara': {
    bg: '#165B57',
    bgAccent: '#1BADA6',
    shirt: '#1BADA6',
    skin: '#F6CDB4',
    hair: '#4A2C2A',
    hairStyle: 'bob',
    glasses: true,
  },
  'bot-danny': {
    bg: '#5B3A18',
    bgAccent: '#E58F2A',
    shirt: '#45753C',
    skin: '#E6AE8A',
    hair: '#6B3E26',
    hairStyle: 'short',
    hat: 'cap',
    hatColor: '#F7C631',
    beard: true,
  },
  'bot-otto': {
    bg: '#4A4035',
    bgAccent: '#7B6955',
    shirt: '#6B7280',
    skin: '#EEC0A0',
    hair: '#E5E7EB',
    hairStyle: 'bald',
    mustache: true,
    glasses: true,
  },
  'bot-greta': {
    bg: '#652321',
    bgAccent: '#CA3431',
    shirt: '#CA3431',
    skin: '#F4C8AC',
    hair: '#B45309',
    hairStyle: 'bun',
    hat: 'beret',
    hatColor: '#991B1B',
  },
  'bot-loren': {
    bg: '#334C27',
    bgAccent: '#6D9A43',
    shirt: '#27272A',
    skin: '#D99F79',
    hair: '#18181B',
    hairStyle: 'slick',
    sunglasses: true,
  },
  'bot-heidi': {
    bg: '#4B286D',
    bgAccent: '#8B5CF6',
    shirt: '#6D28D9',
    skin: '#F7D2BC',
    hair: '#1E1B4B',
    hairStyle: 'bob',
  },
  'bot-tim': {
    bg: '#5A4414',
    bgAccent: '#D99B1C',
    shirt: '#1E293B',
    skin: '#E5AE87',
    hair: '#292524',
    hairStyle: 'parted',
    sunglasses: true,
    hat: 'visor',
    hatColor: '#F7C631',
  },
  'bot-karl': {
    bg: '#164663',
    bgAccent: '#38BDF8',
    shirt: '#0F172A',
    skin: '#F3C7A9',
    hair: '#6B4F35',
    hairStyle: 'parted',
    hat: 'crown',
    hatColor: '#F7C631',
  },
  'bot-liesl': {
    bg: '#134E4A',
    bgAccent: '#2DD4BF',
    shirt: '#0F766E',
    skin: '#F5CBB0',
    hair: '#1E293B',
    hairStyle: 'bob',
    glasses: true,
    hat: 'beret',
    hatColor: '#F7C631',
  },
};

export const PlayerAvatar = React.memo(function PlayerAvatar({
  avatarId = 'human-classic',
  size = 44,
  active = false,
  activeColor,
  badge,
  connectionStatus,
}: PlayerAvatarProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const spec = PORTRAITS[avatarId] ?? PORTRAITS['human-classic'];
  const radius = Math.max(8, Math.round(size * 0.2));
  const ringColor = activeColor ?? THEME.turnActive;

  return (
    <View
      style={[
        styles.wrap,
        {
          width: size,
          height: size,
          borderRadius: radius,
          borderColor: active ? ringColor : THEME.borderStrong,
        },
        active && [styles.activeGlow, { shadowColor: ringColor }],
      ]}
    >
      <View style={[styles.clip, { borderRadius: Math.max(6, radius - 2) }]}>
        <Svg width={size} height={size} viewBox="0 0 64 64" aria-hidden accessible={false} focusable={false}>
          {/* Backdrop */}
          <Rect x={0} y={0} width={64} height={64} fill={spec.bg} />
          <Circle cx={52} cy={14} r={24} fill={spec.bgAccent} opacity={0.35} />
          <Circle cx={10} cy={54} r={20} fill="#000000" opacity={0.14} />

          {/* Shoulders / Shirt */}
          <Path d="M 10 64 C 10 47 20 42 32 42 C 44 42 54 47 54 64 Z" fill={spec.shirt} />
          <Path d="M 25 42 L 32 50 L 39 42 Z" fill="#FFFFFF" opacity={0.22} />

          {/* Neck */}
          <Rect x={27} y={35} width={10} height={10} rx={4} fill={spec.skin} />

          {/* Back Hair for bob/bun */}
          {spec.hairStyle === 'bob' && (
            <Path
              d="M 17 30 C 17 16 23 11 32 11 C 41 11 47 16 47 30 L 46 41 L 18 41 Z"
              fill={spec.hair}
            />
          )}
          {spec.hairStyle === 'bun' && (
            <Circle cx={32} cy={10} r={8} fill={spec.hair} />
          )}

          {/* Head */}
          <Ellipse cx={32} cy={27} rx={13} ry={14} fill={spec.skin} />

          {/* Ears */}
          <Circle cx={19} cy={28} r={2.8} fill={spec.skin} />
          <Circle cx={45} cy={28} r={2.8} fill={spec.skin} />

          {/* Hair */}
          {spec.hairStyle === 'short' && (
            <Path
              d="M 19 25 C 19 14 25 11 32 11 C 39 11 45 14 45 25 C 42 19 37 18 32 18 C 27 18 22 19 19 25 Z"
              fill={spec.hair}
            />
          )}
          {spec.hairStyle === 'parted' && (
            <Path
              d="M 19 25 C 18 14 25 10 33 11 C 41 11 46 16 45 25 C 43 18 38 17 31 19 C 25 20 22 21 19 25 Z"
              fill={spec.hair}
            />
          )}
          {spec.hairStyle === 'slick' && (
            <Path
              d="M 19 24 C 19 12 27 10 35 11 C 42 12 45 17 45 24 C 41 17 24 17 19 24 Z"
              fill={spec.hair}
            />
          )}
          {spec.hairStyle === 'bob' && (
            <Path
              d="M 19 25 C 20 14 26 12 32 12 C 38 12 44 14 45 25 C 41 19 36 17 32 17 C 27 17 23 19 19 25 Z"
              fill={spec.hair}
            />
          )}
          {spec.hairStyle === 'bun' && (
            <Path
              d="M 19 25 C 20 15 26 12 32 12 C 38 12 44 15 45 25 C 41 20 36 19 32 19 C 27 19 23 20 19 25 Z"
              fill={spec.hair}
            />
          )}
          {spec.hairStyle === 'bald' && (
            <G>
              <Path d="M 19 25 C 19 22 21 21 21 24 Z" fill={spec.hair} />
              <Path d="M 45 25 C 45 22 43 21 43 24 Z" fill={spec.hair} />
              <Ellipse cx={28} cy={18} rx={4} ry={1.5} fill="#FFFFFF" opacity={0.28} />
            </G>
          )}

          {/* Eyes */}
          {spec.sunglasses ? (
            <G>
              <Rect x={20} y={23} width={10} height={6} rx={2} fill="#111827" />
              <Rect x={34} y={23} width={10} height={6} rx={2} fill="#111827" />
              <Rect x={30} y={25} width={4} height={1.6} fill="#111827" />
            </G>
          ) : (
            <G>
              <Circle cx={26.5} cy={26.5} r={1.8} fill="#1F2937" />
              <Circle cx={37.5} cy={26.5} r={1.8} fill="#1F2937" />
              {spec.glasses && (
                <G>
                  <Circle
                    cx={26.5}
                    cy={26.5}
                    r={4.5}
                    fill="none"
                    stroke="#E5E7EB"
                    strokeWidth={1.4}
                  />
                  <Circle
                    cx={37.5}
                    cy={26.5}
                    r={4.5}
                    fill="none"
                    stroke="#E5E7EB"
                    strokeWidth={1.4}
                  />
                  <Rect x={31} y={25.8} width={2} height={1.2} fill="#E5E7EB" />
                </G>
              )}
            </G>
          )}

          {/* Beard / Mustache / Smile */}
          {spec.beard && (
            <Path
              d="M 20 30 C 20 39 26 42 32 42 C 38 42 44 39 44 30 C 41 34 37 35 32 35 C 27 35 23 34 20 30 Z"
              fill={spec.hair}
              opacity={0.92}
            />
          )}
          {spec.mustache && (
            <Path
              d="M 25 32.5 Q 28.5 30.5 32 32 Q 35.5 30.5 39 32.5 Q 35.5 34.5 32 33.2 Q 28.5 34.5 25 32.5 Z"
              fill={spec.hair}
            />
          )}
          <Path
            d="M 28 34.5 Q 32 37.5 36 34.5"
            fill="none"
            stroke={spec.beard ? '#FFFFFF' : '#7C2D12'}
            strokeWidth={1.6}
            strokeLinecap="round"
            opacity={spec.beard ? 0.75 : 0.85}
          />

          {/* Hats & Accessories */}
          {spec.hat === 'cap' && (
            <G>
              <Path
                d="M 18 21 C 19 11 25 8 32 8 C 39 8 45 11 46 21 Z"
                fill={spec.hatColor ?? '#81B64C'}
              />
              <Path
                d="M 17 20 L 49 20 C 51 20 51 22.5 47 23 L 18 22 Z"
                fill="#1F2937"
              />
            </G>
          )}
          {spec.hat === 'visor' && (
            <G>
              <Rect x={18} y={17} width={28} height={4} rx={2} fill={spec.hatColor ?? '#F7C631'} />
              <Path d="M 19 20 L 47 20 L 44 23 L 20 22 Z" fill="#111827" opacity={0.8} />
            </G>
          )}
          {spec.hat === 'beret' && (
            <Ellipse cx={30} cy={13} rx={15} ry={6} fill={spec.hatColor ?? '#991B1B'} />
          )}
          {spec.hat === 'crown' && (
            <Polygon
              points="20,16 21,6 27,12 32,4 37,12 43,6 44,16"
              fill={spec.hatColor ?? '#F7C631'}
              stroke="#B5881A"
              strokeWidth={1.2}
            />
          )}
          {spec.hat === 'headset' && (
            <G>
              <Path
                d="M 18 27 C 18 14 24 10 32 10 C 40 10 46 14 46 27"
                fill="none"
                stroke={spec.hatColor ?? '#262421'}
                strokeWidth={2.5}
              />
              <Rect x={16} y={24} width={4} height={8} rx={2} fill="#1BADA6" />
              <Rect x={44} y={24} width={4} height={8} rx={2} fill="#1BADA6" />
              <Path d="M 18 30 L 26 35" stroke="#262421" strokeWidth={1.8} />
            </G>
          )}
        </Svg>
      </View>

      {badge && size >= 34 && (
        <View
          style={[
            styles.badge,
            badge === 'COACH'
              ? styles.badgeCoach
              : badge === 'HOST'
                ? styles.badgeHost
                : badge === 'PLAY'
                  ? styles.badgePlay
                  : badge === 'YOU' || badge === 'HUMAN'
                    ? styles.badgeHuman
                    : styles.badgeBot,
          ]}
        >
          <Text style={styles.badgeText}>{badge}</Text>
        </View>
      )}

      {connectionStatus && badge !== 'BOT' && badge !== 'COACH' && (
        <View
          style={[
            styles.statusDot,
            {
              backgroundColor:
                connectionStatus === 'connected' || connectionStatus === 'ready'
                  ? THEME.accentEmerald
                  : connectionStatus === 'reconnecting'
                    ? THEME.gold
                    : THEME.dangerAction,
            },
          ]}
        />
      )}
    </View>
  );
});

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  wrap: {
    borderWidth: 2,
    backgroundColor: THEME.bgInset,
    position: 'relative',
  },
  clip: {
    flex: 1,
    overflow: 'hidden',
  },
  activeGlow: {
    shadowColor: THEME.turnActive,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.65,
    shadowRadius: 6,
    elevation: 6,
  },
  badge: {
    position: 'absolute',
    bottom: -4,
    right: -4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: THEME.bgDeep,
  },
  badgeBot: {
    backgroundColor: THEME.badgeNeutral,
  },
  badgeCoach: {
    backgroundColor: THEME.coachAction,
  },
  badgeHuman: {
    backgroundColor: THEME.actionPrimary,
  },
  badgeHost: {
    backgroundColor: THEME.badgeHostBg,
  },
  badgePlay: {
    backgroundColor: THEME.badgePlayBg,
  },
  badgeText: {
    color: THEME.textOnAccent,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  statusDot: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: THEME.bgDeep,
  },
});
