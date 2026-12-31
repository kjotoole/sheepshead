import { Platform, StyleSheet } from 'react-native';
import type { ThemePalette } from '../../theme/colors';

/**
 * Shared arena, felt oval, trick box, ticker, coach slot, and human zone styles
 * reused across Solo (play.tsx), OnlineTableView, and AcademyTableView.
 */
export const createTableArenaStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
    safe: {
      flex: 1,
      backgroundColor: THEME.bgDeep,
    },
    loadingWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
      padding: 24,
    },
    loadingText: {
      color: THEME.textSecondary,
      fontSize: 14,
      fontWeight: '700',
    },
    arena: {
      flex: 1,
      position: 'relative',
      backgroundColor: THEME.bgFelt,
      justifyContent: 'space-between',
      paddingTop: 8,
      paddingBottom: 8,
      overflow: 'hidden',
      ...(Platform.OS === 'web'
        ? ({ touchAction: 'none', overscrollBehavior: 'none' } as any)
        : {}),
    },
    arenaShort: {
      paddingTop: 5,
      paddingBottom: 5,
    },
    arenaMobile: {
      paddingTop: 3,
      paddingBottom: 3,
    },
    opponentsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: 8,
      paddingHorizontal: 10,
      zIndex: 20,
    },
    opponentsRowMobile: {
      flexWrap: 'nowrap',
      gap: 4,
      paddingHorizontal: 5,
    },
    feltCenter: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 4,
    },
    feltCenterShort: {
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    feltCenterMobile: {
      paddingHorizontal: 4,
      paddingVertical: 2,
    },
    feltCenterInner: {
      width: '100%',
      alignItems: 'center',
      position: 'relative',
    },
    feltOval: {
      width: '100%',
      maxWidth: 880,
      backgroundColor: THEME.bgFeltLight,
      borderRadius: 20,
      borderWidth: 2,
      borderColor: THEME.feltBorder,
      paddingHorizontal: 14,
      paddingTop: 6,
      paddingBottom: 10,
      justifyContent: 'flex-start',
      alignItems: 'center',
      overflow: 'hidden',
    },
    feltBody: {
      flex: 1,
      width: '100%',
      justifyContent: 'center',
      alignItems: 'center',
    },
    feltOvalShort: {
      paddingHorizontal: 10,
      paddingTop: 5,
      paddingBottom: 8,
      borderRadius: 16,
    },
    feltOvalMobile: {
      paddingHorizontal: 6,
      paddingTop: 4,
      paddingBottom: 4,
      borderRadius: 14,
    },
    feltOvalLandscape: {
      paddingVertical: 6,
    },
    feltOvalCompactPrompt: {
      paddingVertical: 10,
    },
    feltOvalCompactPromptMobile: {
      paddingVertical: 8,
    },
    feltOvalTrickOver: {
      borderColor: THEME.borderGold,
    },
    feltTapOverlay: {
      borderRadius: 18,
    },
    feltTapOverlayPressed: {
      backgroundColor: THEME.goldSubtle,
    },
    feltLabel: {
      color: THEME.goldLight,
      fontSize: 12.5,
      fontWeight: '900',
      letterSpacing: 1.0,
    },
    trickBox: {
      flex: 1,
      width: '100%',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 3,
    },
    trickHeader: {
      height: 28,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      flexWrap: 'nowrap',
      gap: 8,
    },
    trickHeaderMobile: {
      gap: 5,
    },
    headerPillCompact: {
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    trickPtsPill: {
      backgroundColor: THEME.bgDeep,
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: 999,
    },
    trickPtsText: {
      color: THEME.accentEmeraldText,
      fontSize: 12.5,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    lastTrickPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: THEME.bgDeep,
      borderWidth: 1,
      borderColor: THEME.borderGold,
      paddingHorizontal: 8,
      paddingVertical: 2.5,
      borderRadius: 999,
    },
    lastTrickPillText: {
      color: THEME.goldLight,
      fontSize: 12,
      fontWeight: '800',
    },
    trickCardsArea: {
      width: '100%',
      justifyContent: 'center',
      alignItems: 'center',
      paddingTop: 8,
    },
    trickCardsAreaTwoRow: {
      paddingTop: 0,
    },
    trickFooterSlot: {
      width: '100%',
      justifyContent: 'center',
      alignItems: 'center',
      overflow: 'hidden',
    },
    tapAdvanceBtn: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderGold,
      paddingHorizontal: 12,
      paddingVertical: 4.5,
      borderRadius: 999,
    },
    tapAdvanceBtnHidden: {
      opacity: 0,
    },
    tapAdvanceBtnPressed: {
      opacity: 0.78,
    },
    tapAdvanceText: {
      color: THEME.goldLight,
      fontSize: 13,
      fontWeight: '800',
    },
    tickerSlot: {
      height: 28,
      width: '100%',
      alignItems: 'center',
      justifyContent: 'center',
    },
    tickerSlotMobile: {
      height: 26,
    },
    tickerAnchor: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      alignItems: 'center',
      zIndex: 20,
    },
    ticker: {
      backgroundColor: THEME.overlaySurface,
      paddingHorizontal: 12,
      paddingVertical: 3.5,
      borderRadius: 13,
      maxWidth: '96%',
      alignSelf: 'center',
    },
    tickerMobile: {
      paddingHorizontal: 10,
      paddingVertical: 3,
    },
    tickerText: {
      color: THEME.textSecondary,
      fontSize: 13,
      lineHeight: 17,
      fontWeight: '600',
      textAlign: 'center',
    },
    tickerTextMobile: {
      fontSize: 12,
      lineHeight: 16,
    },
    tickerHighlight: {
      color: THEME.goldLight,
    },
    tickerWarn: {
      color: THEME.dangerText,
    },
    coachSlot: {
      width: '100%',
      justifyContent: 'center',
      alignItems: 'center',
      overflow: 'hidden',
    },
    humanZone: {
      paddingHorizontal: 10,
      paddingTop: 2,
      alignItems: 'center',
    },
    humanZoneShort: {
      paddingHorizontal: 8,
      paddingTop: 0,
    },
    humanZoneMobile: {
      paddingHorizontal: 6,
      paddingTop: 0,
      paddingBottom: 2,
    },
    humanZoneLandscape: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
      paddingHorizontal: 12,
      paddingBottom: 2,
    },
    humanHeaderRow: {
      width: '100%',
      maxWidth: 820,
      height: 68,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 2,
      paddingHorizontal: 4,
      gap: 6,
    },
    humanHeaderRowTight: {
      height: 48,
      marginBottom: 0,
    },
    yourTurnPill: {
      backgroundColor: THEME.turnActiveSubtle,
      borderWidth: 1,
      borderColor: THEME.turnActiveBorder,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    yourTurnPillMobile: {
      paddingHorizontal: 9,
      paddingVertical: 3.5,
      flexShrink: 0,
    },
    yourTurnText: {
      color: THEME.turnActiveText,
      fontSize: 12.5,
      fontWeight: '900',
      letterSpacing: 0.4,
    },
    handHint: {
      color: THEME.textSecondary,
      fontSize: 12.5,
      fontWeight: '600',
      flexShrink: 1,
      textAlign: 'right',
    },
  });
