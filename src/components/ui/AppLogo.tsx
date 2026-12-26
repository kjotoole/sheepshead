import React, { useId } from 'react';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import { DeckColorMode } from '../../engine/types';

export const APP_NAME = 'The Sheepshead Fold';
export const APP_SUBTITLE = 'WISCONSIN TRICK-TAKING';

// Matches CLUB_PATH trefoil geometry from src/components/cards/SvgCard.tsx
const CLUB_PATH =
  'M 0 -9.8 A 4.4 4.4 0 1 1 0 -1.0 A 4.4 4.4 0 1 1 0 -9.8 Z ' +
  'M -5.1 -2.8 A 4.3 4.3 0 1 1 -5.1 5.8 A 4.3 4.3 0 1 1 -5.1 -2.8 Z ' +
  'M 5.1 -2.8 A 4.3 4.3 0 1 1 5.1 5.8 A 4.3 4.3 0 1 1 5.1 -2.8 Z ' +
  'M -2.2 1.2 L 2.2 1.2 L 1.2 6.5 C 1.8 8.5 3 9.7 4.4 10.5 L -4.4 10.5 C -3 9.7 -1.8 8.5 -1.2 6.5 Z';

export interface AppLogoProps {
  size?: number;
  colorMode?: DeckColorMode;
  variant?: 'badge' | 'emblem';
}

export function AppLogo({
  size = 44,
  colorMode = '4-color',
  variant = 'badge',
}: AppLogoProps) {
  const uid = useId().replace(/:/g, '');
  const feltGradId = `logoFelt-${uid}`;
  const goldGradId = `logoGold-${uid}`;
  const faceGradId = `logoFace-${uid}`;

  const isFourColor = colorMode === '4-color';
  const jewelClubColor = isFourColor ? '#15803D' : '#18181B';
  const cornerClubColor = isFourColor ? '#6EE7A8' : '#FAF6EC';

  const sheepTransform =
    variant === 'badge'
      ? 'translate(63, 70) scale(0.92)'
      : 'translate(60, 67) scale(1.06)';

  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role="img"
      focusable={false}
      accessibilityLabel="The Sheepshead Fold logo"
    >
      <Defs>
        <RadialGradient id={feltGradId} cx="50%" cy="46%" r="62%">
          <Stop offset="0%" stopColor="#264831" />
          <Stop offset="65%" stopColor="#182C1E" />
          <Stop offset="100%" stopColor="#101E14" />
        </RadialGradient>
        <LinearGradient id={goldGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop offset="0%" stopColor="#FBE094" />
          <Stop offset="50%" stopColor="#F2C14E" />
          <Stop offset="100%" stopColor="#C98A16" />
        </LinearGradient>
        <LinearGradient id={faceGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop offset="0%" stopColor="#564C45" />
          <Stop offset="100%" stopColor="#38322E" />
        </LinearGradient>
      </Defs>

      {variant === 'badge' && (
        <G>
          {/* Tournament felt crest */}
          <Rect
            x={2}
            y={2}
            width={116}
            height={116}
            rx={26}
            fill={`url(#${feltGradId})`}
            stroke="#34B872"
            strokeWidth={2}
          />
          {/* Inner playing-card gold frame */}
          <Rect
            x={7}
            y={7}
            width={106}
            height={106}
            rx={21}
            fill="none"
            stroke="#F2C14E"
            strokeOpacity={0.78}
            strokeWidth={1.8}
          />
          {/* Top-left Q♣ card corner index */}
          <SvgText
            x={19}
            y={26}
            textAnchor="middle"
            fontSize={16}
            fontWeight="900"
            fill="#FAF6EC"
          >
            Q
          </SvgText>
          <G transform="translate(19, 35.5) scale(0.56)">
            <Path d={CLUB_PATH} fill={cornerClubColor} />
          </G>
        </G>
      )}

      {/* Cute literal sheep's head wearing the Queen of Clubs crown */}
      <G transform={sheepTransform}>
        {/* Floppy sheep ears */}
        <Path
          d="M -21 -7 C -34 -7, -43 2, -41 11 C -39 17, -29 16, -23 7 Z"
          fill="#3E3834"
          stroke="#1E1B18"
          strokeWidth={2.2}
          strokeLinejoin="round"
        />
        <Path
          d="M -24 -3 C -32 -3, -38 3, -37 9 C -35 13, -29 12, -24 5 Z"
          fill="#F2A7B0"
        />
        <Path
          d="M 21 -7 C 34 -7, 43 2, 41 11 C 39 17, 29 16, 23 7 Z"
          fill="#3E3834"
          stroke="#1E1B18"
          strokeWidth={2.2}
          strokeLinejoin="round"
        />
        <Path
          d="M 24 -3 C 32 -3, 38 3, 37 9 C 35 13, 29 12, 24 5 Z"
          fill="#F2A7B0"
        />

        {/* Fluffy cream wool head & cheeks */}
        <Path
          d={
            'M -12 -22 ' +
            'C -8 -30, 8 -30, 12 -22 ' +
            'C 20 -26, 28 -20, 26 -11 ' +
            'C 33 -7, 34 4, 28 10 ' +
            'C 31 18, 24 26, 15 24 ' +
            'C 12 31, 3 32, 0 28 ' +
            'C -3 32, -12 31, -15 24 ' +
            'C -24 26, -31 18, -28 10 ' +
            'C -34 4, -33 -7, -26 -11 ' +
            'C -28 -20, -20 -26, -12 -22 Z'
          }
          fill="#FAF6EC"
          stroke="#1E1B18"
          strokeWidth={2.2}
          strokeLinejoin="round"
        />
        {/* Soft lower wool shadow */}
        <Path
          d="M -24 14 C -21 23, -12 29, 0 27 C 12 29, 21 23, 24 14 C 19 21, 10 24, 0 23 C -10 24, -19 21, -24 14 Z"
          fill="#E5DCC7"
        />

        {/* Sheep face */}
        <Path
          d="M -19 -2 C -19 -14, -10 -18, 0 -18 C 10 -18, 19 -14, 19 -2 C 21 11, 14 22, 0 22 C -14 22, -21 11, -19 -2 Z"
          fill={`url(#${faceGradId})`}
          stroke="#1E1B18"
          strokeWidth={2}
        />

        {/* Cute forehead wool curls */}
        <Path
          d="M -18 -9 C -18 -17, -9 -19, -5 -14 C -2 -19, 6 -19, 8 -14 C 12 -18, 19 -16, 18 -9 C 14 -5, 9 -7, 6 -9 C 2 -5, -3 -5, -6 -9 C -10 -6, -15 -6, -18 -9 Z"
          fill="#FAF6EC"
          stroke="#1E1B18"
          strokeWidth={1.8}
          strokeLinejoin="round"
        />

        {/* Glossy expressive eyes */}
        <Circle cx={-9.2} cy={1.5} r={4.8} fill="#FFFDF8" />
        <Circle cx={-8.8} cy={1.7} r={3.3} fill="#171513" />
        <Circle cx={-9.9} cy={0.3} r={1.3} fill="#FFFFFF" />
        <Circle cx={-7.5} cy={3.1} r={0.65} fill="#FFFFFF" />

        <Circle cx={9.2} cy={1.5} r={4.8} fill="#FFFDF8" />
        <Circle cx={8.8} cy={1.7} r={3.3} fill="#171513" />
        <Circle cx={7.7} cy={0.3} r={1.3} fill="#FFFFFF" />
        <Circle cx={10.1} cy={3.1} r={0.65} fill="#FFFFFF" />

        {/* Rosy cheeks */}
        <Ellipse cx={-13.2} cy={7.8} rx={3.3} ry={2.0} fill="#F48F9E" fillOpacity={0.78} />
        <Ellipse cx={13.2} cy={7.8} rx={3.3} ry={2.0} fill="#F48F9E" fillOpacity={0.78} />

        {/* Nose & sweet smile */}
        <Path
          d="M -3.2 8.2 Q 0 7.1 3.2 8.2 Q 2.6 11.4 0 11.8 Q -2.6 11.4 -3.2 8.2 Z"
          fill="#F4A6B2"
        />
        <Path
          d="M 0 11.8 L 0 13.4 M -4.6 13.4 Q -2.3 16.0 0 13.4 Q 2.3 16.0 4.6 13.4"
          fill="none"
          stroke="#FAF6EC"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Regal Queen's crown with Club jewel */}
        <Path
          d="M -16 -22 L -20 -38 L -8 -31 L 0 -44 L 8 -31 L 20 -38 L 16 -22 Z"
          fill={`url(#${goldGradId})`}
          stroke="#78350F"
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
        <Circle cx={0} cy={-45.5} r={2.8} fill="#FFFBEB" stroke="#92400E" strokeWidth={1.2} />
        <Circle cx={-20.5} cy={-39.2} r={2.3} fill="#FFFBEB" stroke="#92400E" strokeWidth={1.2} />
        <Circle cx={20.5} cy={-39.2} r={2.3} fill="#FFFBEB" stroke="#92400E" strokeWidth={1.2} />
        <Path
          d="M -17 -24 Q 0 -20.5 17 -24 L 16 -19 Q 0 -15.5 -16 -19 Z"
          fill="#D97706"
          stroke="#78350F"
          strokeWidth={1.4}
          strokeLinejoin="round"
        />

        {/* Center Club (♣) jewel */}
        <Circle cx={0} cy={-29.5} r={6.6} fill="#FFFDF5" stroke="#92400E" strokeWidth={1.3} />
        <G transform="translate(0, -29.5) scale(0.5)">
          <Path d={CLUB_PATH} fill={jewelClubColor} />
        </G>
      </G>
    </Svg>
  );
}
