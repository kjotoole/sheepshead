import React from 'react';
import Svg, { Circle, G, Line, Path, Polygon, Rect } from 'react-native-svg';
import { useTheme } from '../../theme/ThemeContext';
import type { ThemePalette } from '../../theme/colors';
import {
  type IconTone,
  resolveIconToneColor,
  SHEEPSHEAD_ICON_METADATA,
  type SheepsheadIconName,
} from '../../utils/sheepsheadIcons';

export interface SheepsheadIconProps {
  name: SheepsheadIconName;
  size?: number;
  tone?: IconTone;
  color?: string;
  strokeWidth?: number;
  decorative?: boolean;
  accessibilityLabel?: string;
}

// Compact 3-lobe Eichel / Club trefoil centered at (0, 0), ~8px wide
const MINI_CLUB =
  'M 0 -4.2 A 2.1 2.1 0 1 1 0 -0.2 A 2.1 2.1 0 1 1 0 -4.2 Z ' +
  'M -2.5 -1.1 A 2 2 0 1 1 -2.5 2.7 A 2 2 0 1 1 -2.5 -1.1 Z ' +
  'M 2.5 -1.1 A 2 2 0 1 1 2.5 2.7 A 2 2 0 1 1 2.5 -1.1 Z ' +
  'M -1 1 L 1 1 L 1.6 4.5 L -1.6 4.5 Z';

// Compact 4-point Bavarian / Trump Diamond Star centered at (12, 12)
const TRUMP_STAR_24 =
  'M 12 2.6 L 14.8 9.2 L 21.4 12 L 14.8 14.8 L 12 21.4 L 9.2 14.8 L 2.6 12 L 9.2 9.2 Z';

function renderGlyph(
  name: SheepsheadIconName,
  ink: string,
  sw: number,
  theme: ThemePalette,
): React.ReactNode {
  switch (name) {
    case 'sound-on':
      return (
        <>
          <Path
            d="M4 9.5H7.8L12.6 5.5V18.5L7.8 14.5H4V9.5Z"
            fill={ink}
            fillOpacity={0.2}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Path
            d="M15.8 9.2A4 4 0 0 1 15.8 14.8"
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <Path
            d="M18.3 6.8A7.4 7.4 0 0 1 18.3 17.2"
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
          />
        </>
      );

    case 'sound-off':
      return (
        <>
          <Path
            d="M4 9.5H7.8L12.6 5.5V18.5L7.8 14.5H4V9.5Z"
            fill={ink}
            fillOpacity={0.14}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Line x1={16} y1={9.2} x2={20.5} y2={14.8} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Line x1={20.5} y1={9.2} x2={16} y2={14.8} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
        </>
      );

    case 'table-talk':
      return (
        <>
          <Path
            d="M4 6.5A2.5 2.5 0 0 1 6.5 4H17.5A2.5 2.5 0 0 1 20 6.5V14.5A2.5 2.5 0 0 1 17.5 17H10.5L6.2 20.4V17H6.5A2.5 2.5 0 0 1 4 14.5V6.5Z"
            fill={ink}
            fillOpacity={0.18}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <G transform="translate(12, 10.6) scale(0.82)">
            <Path d={MINI_CLUB} fill={ink} />
          </G>
        </>
      );

    case 'table-talk-off':
      return (
        <>
          <Path
            d="M4 6.5A2.5 2.5 0 0 1 6.5 4H17.5A2.5 2.5 0 0 1 20 6.5V14.5A2.5 2.5 0 0 1 17.5 17H10.5L6.2 20.4V17H6.5A2.5 2.5 0 0 1 4 14.5V6.5Z"
            fill={ink}
            fillOpacity={0.1}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Line x1={4.2} y1={4.2} x2={19.8} y2={19.8} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
        </>
      );

    case 'deck':
      return (
        <>
          <G transform="rotate(-10 8.5 13)">
            <Rect
              x={3.6}
              y={5.2}
              width={10.2}
              height={14.6}
              rx={2}
              fill={ink}
              fillOpacity={0.12}
              stroke={ink}
              strokeWidth={sw}
            />
          </G>
          <Rect
            x={9.2}
            y={4.2}
            width={11.2}
            height={15.6}
            rx={2.1}
            fill={ink}
            fillOpacity={0.18}
            stroke={ink}
            strokeWidth={sw}
          />
          <Polygon points="14.8,8.8 17.4,12 14.8,15.2 12.2,12" fill={ink} />
        </>
      );

    case 'suit-colors':
      return (
        <>
          <Polygon points="12,3.4 15.6,7.4 12,11.4 8.4,7.4" fill={ink} fillOpacity={0.85} />
          <Polygon points="12,12.6 15.6,16.6 12,20.6 8.4,16.6" fill={ink} fillOpacity={0.28} stroke={ink} strokeWidth={1.3} strokeLinejoin="round" />
          <Polygon points="6.6,8 10.2,12 6.6,16 3,12" fill={ink} fillOpacity={0.22} stroke={ink} strokeWidth={1.3} strokeLinejoin="round" />
          <Polygon points="17.4,8 21,12 17.4,16 13.8,12" fill={ink} fillOpacity={0.62} />
        </>
      );

    case 'seats':
      return (
        <>
          <Path
            d="M4.5 17A7.5 7.5 0 0 1 19.5 17"
            fill={ink}
            fillOpacity={0.16}
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <Circle cx={12} cy={5.8} r={2.3} fill={ink} />
          <Circle cx={4.8} cy={11.2} r={2.1} fill={ink} fillOpacity={0.85} />
          <Circle cx={19.2} cy={11.2} r={2.1} fill={ink} fillOpacity={0.85} />
          <Line x1={3.5} y1={18.5} x2={20.5} y2={18.5} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
        </>
      );

    case 'rules':
      return (
        <>
          <Path
            d="M3.2 6.2C3.2 5.1 4.1 4.2 5.2 4.2H10.5C11.3 4.2 12 4.9 12 5.7V19.2C11.2 18.4 10 18 8.8 18H4.6C3.8 18 3.2 17.4 3.2 16.6V6.2Z"
            fill={ink}
            fillOpacity={0.14}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Path
            d="M20.8 6.2C20.8 5.1 19.9 4.2 18.8 4.2H13.5C12.7 4.2 12 4.9 12 5.7V19.2C12.8 18.4 14 18 15.2 18H19.4C20.2 18 20.8 17.4 20.8 16.6V6.2Z"
            fill={ink}
            fillOpacity={0.2}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Line x1={6} y1={9} x2={9.4} y2={9} stroke={ink} strokeWidth={1.6} strokeLinecap="round" />
          <Line x1={6} y1={12.4} x2={9.4} y2={12.4} stroke={ink} strokeWidth={1.6} strokeLinecap="round" />
          <Polygon points="16.4,8.2 18.5,11 16.4,13.8 14.3,11" fill={ink} />
        </>
      );

    case 'house-rules':
      return (
        <>
          <Line x1={12} y1={4} x2={12} y2={19.8} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Line x1={5} y1={7.2} x2={19} y2={7.2} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Path
            d="M5.2 7.2L3 13.5H7.4L5.2 7.2ZM18.8 7.2L16.6 13.5H21L18.8 7.2Z"
            fill={ink}
            fillOpacity={0.2}
            stroke={ink}
            strokeWidth={1.6}
            strokeLinejoin="round"
          />
          <Polygon points="12,17.2 15.2,20.2 8.8,20.2" fill={ink} />
          <Polygon points="12,3.4 14.2,6 12,8.6 9.8,6" fill={ink} />
        </>
      );

    case 'settings':
      return (
        <>
          <Path
            d="M12 3L13.7 5.2L16.4 4.8L16.9 7.5L19.4 8.6L18.4 11.2L20.1 13.3L18.1 15.2L18.4 17.9L15.7 18.2L14.4 20.6L12 19.3L9.6 20.6L8.3 18.2L5.6 17.9L5.9 15.2L3.9 13.3L5.6 11.2L4.6 8.6L7.1 7.5L7.6 4.8L10.3 5.2Z"
            fill={ink}
            fillOpacity={0.18}
            stroke={ink}
            strokeWidth={1.65}
            strokeLinejoin="round"
          />
          <Polygon
            points="12,8.4 15.1,12 12,15.6 8.9,12"
            fill={ink}
            fillOpacity={0.25}
            stroke={ink}
            strokeWidth={1.7}
            strokeLinejoin="round"
          />
        </>
      );

    case 'more-menu':
      return (
        <>
          <Polygon points="5.2,9.3 7.9,12 5.2,14.7 2.5,12" fill={ink} />
          <Polygon points="12,9.3 14.7,12 12,14.7 9.3,12" fill={ink} />
          <Polygon points="18.8,9.3 21.5,12 18.8,14.7 16.1,12" fill={ink} />
        </>
      );

    case 'bots':
      return (
        <>
          <Path d="M8.5 7.4L7.8 4L10.3 5.7L12 3.2L13.7 5.7L16.2 4L15.5 7.4Z" fill={ink} />
          <Rect
            x={4.8}
            y={7.8}
            width={14.4}
            height={12.4}
            rx={3}
            fill={ink}
            fillOpacity={0.18}
            stroke={ink}
            strokeWidth={sw}
          />
          <Circle cx={9.4} cy={13.2} r={1.4} fill={ink} />
          <Circle cx={14.6} cy={13.2} r={1.4} fill={ink} />
          <Line x1={9.4} y1={16.9} x2={14.6} y2={16.9} stroke={ink} strokeWidth={1.65} strokeLinecap="round" />
        </>
      );

    case 'academy':
      return (
        <>
          <Polygon
            points="12,4.4 2.6,9.2 12,14 21.4,9.2"
            fill={ink}
            fillOpacity={0.22}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Path
            d="M6.4 11.4V16C6.4 17.8 8.9 19.2 12 19.2C15.1 19.2 17.6 17.8 17.6 16V11.4"
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <Line x1={20.2} y1={9.8} x2={20.2} y2={16} stroke={ink} strokeWidth={1.6} strokeLinecap="round" />
          <Polygon points="20.2,15.6 21.9,17.8 20.2,20 18.5,17.8" fill={ink} />
        </>
      );

    case 'guide':
      return (
        <>
          <Rect
            x={4.6}
            y={3.6}
            width={14.8}
            height={16.8}
            rx={2.3}
            fill={ink}
            fillOpacity={0.18}
            stroke={ink}
            strokeWidth={sw}
          />
          <Line x1={8.2} y1={3.6} x2={8.2} y2={20.4} stroke={ink} strokeWidth={1.6} />
          <G transform="translate(13.8, 11.8) scale(0.76)">
            <Path d={MINI_CLUB} fill={ink} />
          </G>
        </>
      );

    case 'guided-compass':
      return (
        <>
          <Circle cx={12} cy={12} r={8.6} fill={ink} fillOpacity={0.14} stroke={ink} strokeWidth={sw} />
          <Polygon points="15.8,8.2 13.6,13.6 8.2,15.8 10.4,10.4" fill={ink} fillOpacity={0.85} />
          <Circle cx={12} cy={12} r={1.2} fill={ink} />
        </>
      );

    case 'coach-live':
      return (
        <>
          <Path
            d="M8.5 14.5C7 13.3 6.2 11.6 6.2 9.8A5.8 5.8 0 0 1 17.8 9.8C17.8 11.6 17 13.3 15.5 14.5V16.8H8.5V14.5Z"
            fill={ink}
            fillOpacity={0.2}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Polygon points="12,7.2 14,9.8 12,12.4 10,9.8" fill={ink} />
          <Line x1={9.4} y1={19.4} x2={14.6} y2={19.4} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Line x1={12} y1={2} x2={12} y2={3.2} stroke={ink} strokeWidth={1.7} strokeLinecap="round" />
        </>
      );

    case 'coach-hints':
      return (
        <>
          <G transform="rotate(-4 12 12)">
            <Rect
              x={5.4}
              y={3.4}
              width={13.2}
              height={17.2}
              rx={2.3}
              fill={ink}
              fillOpacity={0.16}
              stroke={ink}
              strokeWidth={sw}
            />
          </G>
          <Path
            d="M9.6 9.2A2.5 2.5 0 1 1 12.6 12.2C11.9 12.7 11.7 13.2 11.7 14"
            stroke={ink}
            strokeWidth={1.9}
            strokeLinecap="round"
          />
          <Circle cx={11.8} cy={16.9} r={1.15} fill={ink} />
        </>
      );

    case 'coach-challenge':
      return (
        <>
          <Circle cx={12} cy={12} r={8.6} fill={ink} fillOpacity={0.12} stroke={ink} strokeWidth={sw} />
          <Circle cx={12} cy={12} r={4.8} stroke={ink} strokeWidth={1.6} />
          <Polygon points="12,9.2 14.5,12 12,14.8 9.5,12" fill={ink} />
        </>
      );

    case 'theme-light':
      return (
        <>
          <Circle cx={12} cy={12} r={4.4} fill={ink} fillOpacity={0.28} stroke={ink} strokeWidth={sw} />
          <Line x1={12} y1={2.6} x2={12} y2={5.1} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Line x1={12} y1={18.9} x2={12} y2={21.4} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Line x1={2.6} y1={12} x2={5.1} y2={12} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Line x1={18.9} y1={12} x2={21.4} y2={12} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Line x1={5.4} y1={5.4} x2={7.1} y2={7.1} stroke={ink} strokeWidth={1.7} strokeLinecap="round" />
          <Line x1={16.9} y1={16.9} x2={18.6} y2={18.6} stroke={ink} strokeWidth={1.7} strokeLinecap="round" />
          <Line x1={18.6} y1={5.4} x2={16.9} y2={7.1} stroke={ink} strokeWidth={1.7} strokeLinecap="round" />
          <Line x1={7.1} y1={16.9} x2={5.4} y2={18.6} stroke={ink} strokeWidth={1.7} strokeLinecap="round" />
        </>
      );

    case 'theme-dark':
      return (
        <>
          <Path
            d="M15.2 4.2A8 8 0 1 0 19.8 16.4A6.5 6.5 0 0 1 15.2 4.2Z"
            fill={ink}
            fillOpacity={0.24}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Polygon points="17.8,4.2 19,6.8 21.6,8 19,9.2 17.8,11.8 16.6,9.2 14,8 16.6,6.8" fill={ink} />
        </>
      );

    case 'auto-advance':
      return (
        <>
          <Polygon points="5,5.8 14.2,12 5,18.2" fill={ink} fillOpacity={0.24} stroke={ink} strokeWidth={sw} strokeLinejoin="round" />
          <Path d="M14.2 6.8L18.6 12L14.2 17.2" stroke={ink} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
          <Line x1={20} y1={5.6} x2={20} y2={18.4} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
        </>
      );

    case 'pace-timer':
      return (
        <>
          <Circle cx={12} cy={13.2} r={7.2} fill={ink} fillOpacity={0.14} stroke={ink} strokeWidth={sw} />
          <Line x1={9.6} y1={3.2} x2={14.4} y2={3.2} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Line x1={12} y1={3.2} x2={12} y2={6} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Line x1={17.2} y1={7.8} x2={19} y2={6} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Path d="M12 9.4V13.4L14.8 15" stroke={ink} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        </>
      );

    case 'play-auto':
      return (
        <Polygon
          points="7,5 19.2,12 7,19"
          fill={ink}
          fillOpacity={0.92}
          stroke={ink}
          strokeWidth={1.6}
          strokeLinejoin="round"
        />
      );

    case 'pause-auto':
      return (
        <>
          <Rect x={6.4} y={5} width={4.1} height={14} rx={1.3} fill={ink} />
          <Rect x={13.5} y={5} width={4.1} height={14} rx={1.3} fill={ink} />
        </>
      );

    case 'replay':
      return (
        <>
          <Path
            d="M5.4 12A6.6 6.6 0 1 0 7.4 7.3L4.4 9.6"
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M4.2 5.4V9.8H8.6"
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case 'chevron-left':
      return (
        <Path
          d="M14.8 5.8L8.6 12L14.8 18.2"
          stroke={ink}
          strokeWidth={sw + 0.25}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );

    case 'chevron-right':
      return (
        <Path
          d="M9.2 5.8L15.4 12L9.2 18.2"
          stroke={ink}
          strokeWidth={sw + 0.25}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );

    case 'warning':
      return (
        <>
          <Path
            d="M12 3.8L21 19.2H3L12 3.8Z"
            fill={ink}
            fillOpacity={0.2}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Line x1={12} y1={9.4} x2={12} y2={13.6} stroke={ink} strokeWidth={2} strokeLinecap="round" />
          <Polygon points="12,15.5 13.3,16.8 12,18.1 10.7,16.8" fill={ink} />
        </>
      );

    case 'verified':
      return (
        <>
          <Path
            d="M12 3L19.2 6V11.6C19.2 16 16.1 19.3 12 21C7.9 19.3 4.8 16 4.8 11.6V6L12 3Z"
            fill={ink}
            fillOpacity={0.2}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Path
            d="M8.6 12.1L11 14.5L15.6 9.5"
            stroke={ink}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case 'check':
      return (
        <Path
          d="M5 12.6L9.8 17.4L19 7.2"
          stroke={ink}
          strokeWidth={sw + 0.4}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );

    case 'invite-link':
      return (
        <>
          <Path
            d="M9.8 14.2L14.2 9.8"
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <Path
            d="M10.4 7.6L12.6 5.4A3.8 3.8 0 0 1 18 10.8L15.8 13"
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <Path
            d="M13.6 16.4L11.4 18.6A3.8 3.8 0 0 1 6 13.2L8.2 11"
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
          />
        </>
      );

    case 'play-games':
      return (
        <>
          <Path
            d="M12 3.4L19.4 6.2V12C19.4 16.2 16.2 19.4 12 20.8C7.8 19.4 4.6 16.2 4.6 12V6.2L12 3.4Z"
            fill={ink}
            fillOpacity={0.2}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Polygon points="10.2,8.8 15.8,12 10.2,15.2" fill={ink} />
        </>
      );

    case 'trick-winner':
      return (
        <Path
          d={TRUMP_STAR_24}
          fill={ink}
          fillOpacity={0.94}
          stroke={ink}
          strokeWidth={1}
          strokeLinejoin="round"
        />
      );

    case 'reaction-nice':
      return (
        <>
          <G transform="rotate(-10 10.2 13.5)">
            <Rect
              x={4.6}
              y={6.6}
              width={10.2}
              height={13.6}
              rx={1.9}
              fill={ink}
              fillOpacity={0.2}
              stroke={ink}
              strokeWidth={sw}
            />
          </G>
          <Polygon points="17.8,3.2 19,6.2 22,7.4 19,8.6 17.8,11.6 16.6,8.6 13.6,7.4 16.6,6.2" fill={ink} />
          <Polygon points="18.8,13.6 19.6,15.6 21.6,16.4 19.6,17.2 18.8,19.2 18,17.2 16,16.4 18,15.6" fill={ink} />
        </>
      );

    case 'reaction-schmear':
      return (
        <>
          <Rect
            x={4.4}
            y={5}
            width={11.4}
            height={14.6}
            rx={2}
            fill={ink}
            fillOpacity={0.18}
            stroke={ink}
            strokeWidth={sw}
          />
          <Path
            d="M7.2 15.2C9.6 11.4 13.2 10.6 19.8 11.2"
            stroke={ink}
            strokeWidth={2}
            strokeLinecap="round"
          />
          <Polygon points="17.8,4 19.2,6.8 22,8.2 19.2,9.6 17.8,12.4 16.4,9.6 13.6,8.2 16.4,6.8" fill={ink} />
        </>
      );

    case 'reaction-trump':
      return (
        <>
          <Path
            d="M3.6 17.2L2.6 7.4L7.8 11L12 5L16.2 11L21.4 7.4L20.4 17.2H3.6Z"
            fill={ink}
            fillOpacity={0.24}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <G transform="translate(12, 13.2) scale(0.72)">
            <Path d={MINI_CLUB} fill={ink} />
          </G>
          <Line x1={4} y1={19.8} x2={20} y2={19.8} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
        </>
      );

    case 'reaction-ouch':
      return (
        <>
          <Rect
            x={5.2}
            y={3.6}
            width={13.6}
            height={16.8}
            rx={2.2}
            fill={ink}
            fillOpacity={0.16}
            stroke={ink}
            strokeWidth={sw}
          />
          <Path
            d="M12.6 4.2L9.8 10.4L14.2 11.6L11.2 19.8"
            stroke={ink}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case 'reaction-oops':
      return (
        <>
          <G transform="rotate(-18 11 12.6)">
            <Rect
              x={5.8}
              y={5.4}
              width={10.4}
              height={14.2}
              rx={1.9}
              fill={ink}
              fillOpacity={0.18}
              stroke={ink}
              strokeWidth={sw}
            />
          </G>
          <Path
            d="M14.2 4.6A6.5 6.5 0 0 1 20 11"
            stroke={ink}
            strokeWidth={1.7}
            strokeLinecap="round"
          />
          <Path d="M17.8 9.2L20.1 11.4L21.6 8.6" stroke={ink} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
        </>
      );

    case 'reaction-cheers':
      return (
        <>
          {/* Authentic German Maßkrug / Wisconsin supper-club beer stein */}
          <Path
            d="M5 7.4C5 5.4 6.5 4.2 8.2 4.2C9.2 3.2 11.2 3.2 12.2 4.2C13.6 3.5 15.8 4.4 15.8 6.8V18.2C15.8 19.4 14.8 20.4 13.6 20.4H7.2C6 20.4 5 19.4 5 18.2V7.4Z"
            fill={ink}
            fillOpacity={0.2}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Path
            d="M15.8 9.6H18.4C19.4 9.6 20.2 10.4 20.2 11.4V15.4C20.2 16.4 19.4 17.2 18.4 17.2H15.8"
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Line x1={5.2} y1={8.4} x2={15.6} y2={8.4} stroke={ink} strokeWidth={1.6} strokeLinecap="round" />
          <Line x1={8.6} y1={11.2} x2={8.6} y2={17.6} stroke={ink} strokeWidth={1.5} strokeLinecap="round" />
          <Line x1={12.2} y1={11.2} x2={12.2} y2={17.6} stroke={ink} strokeWidth={1.5} strokeLinecap="round" />
        </>
      );

    case 'reaction-hurry':
      return (
        <>
          <Line x1={6.2} y1={3.8} x2={17.8} y2={3.8} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Line x1={6.2} y1={20.2} x2={17.8} y2={20.2} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Path
            d="M7.2 3.8V7.2C7.2 9.4 9.4 11 12 12C14.6 11 16.8 9.4 16.8 7.2V3.8M7.2 20.2V16.8C7.2 14.6 9.4 13 12 12C14.6 13 16.8 14.6 16.8 16.8V20.2"
            fill={ink}
            fillOpacity={0.16}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Polygon points="12,14.8 13.6,16.8 12,18.8 10.4,16.8" fill={ink} />
        </>
      );

    case 'reaction-gg':
      return (
        <>
          <G transform="rotate(-14 8.6 12.6)">
            <Rect
              x={3.6}
              y={5.6}
              width={9.6}
              height={13.2}
              rx={1.9}
              fill={ink}
              fillOpacity={0.14}
              stroke={ink}
              strokeWidth={sw}
            />
          </G>
          <G transform="rotate(14 15.4 12.6)">
            <Rect
              x={10.8}
              y={5.6}
              width={9.6}
              height={13.2}
              rx={1.9}
              fill={ink}
              fillOpacity={0.2}
              stroke={ink}
              strokeWidth={sw}
            />
          </G>
          <Polygon points="12,8.4 14.6,12 12,15.6 9.4,12" fill={ink} />
        </>
      );

    case 'history':
      return (
        <>
          <Path
            d="M4.5 12A7.5 7.5 0 1 0 7 6.4L4.5 8.8"
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M4.5 4.8V8.8H8.5"
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M12 8.2V12.2L15 14"
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );

    case 'eye':
      return (
        <>
          <Path
            d="M2.8 12C4.8 7.9 8.2 5.8 12 5.8C15.8 5.8 19.2 7.9 21.2 12C19.2 16.1 15.8 18.2 12 18.2C8.2 18.2 4.8 16.1 2.8 12Z"
            fill={ink}
            fillOpacity={0.14}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Circle cx={12} cy={12} r={2.8} stroke={ink} strokeWidth={sw} />
        </>
      );

    case 'eye-off':
      return (
        <>
          <Path
            d="M3 12C4.9 8.1 8.2 6 12 6C13.6 6 15.1 6.4 16.5 7.1M21 12C19.4 15.2 16.7 17.2 13.6 17.8M9.4 17.5C7.1 16.7 5.1 15.1 3.6 12.9"
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Line x1={4.2} y1={4.2} x2={19.8} y2={19.8} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
        </>
      );

    case 'target':
      return (
        <>
          <Circle cx={12} cy={12} r={8.2} stroke={ink} strokeWidth={sw} />
          <Circle cx={12} cy={12} r={4.4} stroke={ink} strokeWidth={sw} />
          <Circle cx={12} cy={12} r={1.6} fill={ink} />
        </>
      );

    case 'trash':
      return (
        <>
          <Path
            d="M4.5 7H19.5M9.5 4.2H14.5M7 7L7.9 19.2A1.5 1.5 0 0 0 9.4 20.5H14.6A1.5 1.5 0 0 0 16.1 19.2L17 7"
            stroke={ink}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Line x1={10.2} y1={10.6} x2={10.4} y2={16.8} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Line x1={13.8} y1={10.6} x2={13.6} y2={16.8} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
        </>
      );

    // Official unaltered Google "G" mark (colors from theme tokens matching exact Google Identity palette)
    case 'provider-google':
      return (
        <>
          <Path
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            fill={theme.brandGoogleMarkBlue}
          />
          <Path
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            fill={theme.brandGoogleMarkGreen}
          />
          <Path
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            fill={theme.brandGoogleMarkYellow}
          />
          <Path
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            fill={theme.brandGoogleMarkRed}
          />
        </>
      );

    // Official unaltered Apple mark (pure white on dark surfaces, pure black on light surfaces)
    case 'provider-apple':
      return (
        <Path
          d="M17.05 20.28c-.98.95-2.05.88-3.08.4-1.09-.5-2.08-.48-3.24 0-1.44.62-2.2.44-3.06-.4C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z"
          fill={theme.brandAppleMark}
        />
      );

    case 'provider-keycloak':
      return (
        <>
          <Path
            d="M12 2.8L20 7.4V16.6L12 21.2L4 16.6V7.4L12 2.8Z"
            fill={ink}
            fillOpacity={0.18}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Circle cx={12} cy={10.2} r={2.5} stroke={ink} strokeWidth={sw} />
          <Line x1={12} y1={12.7} x2={12} y2={17.2} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
          <Line x1={12} y1={15.2} x2={14.5} y2={15.2} stroke={ink} strokeWidth={sw} strokeLinecap="round" />
        </>
      );

    case 'close':
      return (
        <>
          <Line x1={6.5} y1={6.5} x2={17.5} y2={17.5} stroke={ink} strokeWidth={sw + 0.25} strokeLinecap="round" />
          <Line x1={17.5} y1={6.5} x2={6.5} y2={17.5} stroke={ink} strokeWidth={sw + 0.25} strokeLinecap="round" />
        </>
      );

    case 'home':
      return (
        <>
          <Path
            d="M4 10.6L12 4L20 10.6V19A1.6 1.6 0 0 1 18.4 20.6H5.6A1.6 1.6 0 0 1 4 19V10.6Z"
            fill={ink}
            fillOpacity={0.16}
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <Path
            d="M9.6 20.6V14.2A1 1 0 0 1 10.6 13.2H13.4A1 1 0 0 1 14.4 14.2V20.6"
            stroke={ink}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
        </>
      );

    case 'chevron-down':
      return (
        <Path
          d="M6.5 9.5L12 15L17.5 9.5"
          stroke={ink}
          strokeWidth={sw + 0.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );

    case 'play-cards':
      return (
        <>
          <G transform="rotate(-12 9 13)">
            <Rect
              x={4.2}
              y={5}
              width={9.6}
              height={14}
              rx={1.8}
              fill={ink}
              fillOpacity={0.14}
              stroke={ink}
              strokeWidth={sw}
            />
          </G>
          <G transform="rotate(8 14.5 12.5)">
            <Rect
              x={9.4}
              y={4.4}
              width={10.2}
              height={14.6}
              rx={1.8}
              fill={ink}
              fillOpacity={0.22}
              stroke={ink}
              strokeWidth={sw}
            />
            <Path
              d="M14.5 8.4L16.7 11.7L14.5 15L12.3 11.7Z"
              fill={ink}
            />
          </G>
        </>
      );
  }
}

export const SheepsheadIcon = React.memo(function SheepsheadIcon({
  name,
  size = 16,
  tone = 'primary',
  color,
  strokeWidth = 1.85,
  decorative = true,
  accessibilityLabel,
}: SheepsheadIconProps) {
  const { theme } = useTheme();
  const ink = color ?? resolveIconToneColor(tone, theme);
  const label = accessibilityLabel ?? SHEEPSHEAD_ICON_METADATA[name].defaultLabel;

  if (decorative) {
    return (
      <Svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden
        accessible={false}
        focusable={false}
      >
        {renderGlyph(name, ink, strokeWidth, theme)}
      </Svg>
    );
  }

  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      role="img"
      aria-label={label}
      accessibilityLabel={label}
      focusable={false}
    >
      {renderGlyph(name, ink, strokeWidth, theme)}
    </Svg>
  );
});
