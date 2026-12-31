import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ONLINE_REACTIONS, type OnlineReactionId } from '../../engine/online';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import {
  getReactionIconName,
  getReactionIconTone,
} from '../../utils/sheepsheadIcons';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';

export interface FloatingTableChatProps {
  open: boolean;
  isMobile: boolean;
  onToggle: () => void;
  onClose: () => void;
  onSelectReaction: (reactionId: OnlineReactionId) => void;
}

/**
 * Zero-resize floating reactions popover for online multiplayer tables.
 * Uses absolute positioning so opening, selecting, or closing never alters
 * the layout flow, feltOval height, or hand position.
 */
export const FloatingTableChat = React.memo(function FloatingTableChat({
  open,
  isMobile,
  onToggle,
  onClose,
  onSelectReaction,
}: FloatingTableChatProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);

  const btnSize = isMobile ? 38 : 42;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {open && (
        <Pressable
          style={styles.dismissBackdrop}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close table reactions"
        />
      )}

      <View
        style={[styles.anchor, isMobile && styles.anchorMobile]}
        pointerEvents="box-none"
      >
        {open && (
          <View
            testID="floating-chat-popover"
            style={[styles.popover, isMobile && styles.popoverMobile]}
          >
            <View style={styles.popoverHeader}>
              <Text style={styles.popoverTitle}>Table Chat</Text>
              <Pressable
                onPress={onClose}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Close reactions menu"
                style={styles.popoverClose}
              >
                <Text style={styles.popoverCloseText}>✕</Text>
              </Pressable>
            </View>
            <View style={styles.grid}>
              {ONLINE_REACTIONS.map((rx) => (
                <Pressable
                  key={rx.id}
                  onPress={() => onSelectReaction(rx.id)}
                  style={({ pressed }) => [styles.chip, pressed && styles.chipPressed]}
                  accessibilityRole="button"
                  accessibilityLabel={`Send reaction ${rx.label}`}
                >
                  <SheepsheadIcon
                    name={getReactionIconName(rx.id)}
                    size={16}
                    tone={getReactionIconTone(rx.id)}
                    decorative
                  />
                  <Text style={styles.chipLabel} numberOfLines={1}>
                    {rx.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        <Pressable
          testID="floating-chat-toggle"
          onPress={onToggle}
          accessibilityRole="button"
          accessibilityLabel="Table reactions"
          accessibilityState={{ expanded: open }}
          style={({ pressed }) => [
            styles.toggleBtn,
            { width: btnSize, height: btnSize },
            open && styles.toggleBtnOpen,
            pressed && styles.toggleBtnPressed,
          ]}
        >
          <SheepsheadIcon
            name="table-talk"
            size={isMobile ? 18 : 20}
            color={open ? THEME.accentEmeraldText : THEME.textPrimary}
            decorative
          />
        </Pressable>
      </View>
    </View>
  );
});

const createStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
    dismissBackdrop: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 40,
    },
    anchor: {
      position: 'absolute',
      right: 8,
      bottom: 8,
      zIndex: 50,
      alignItems: 'flex-end',
    },
    anchorMobile: {
      right: 4,
      bottom: 4,
    },
    popover: {
      position: 'absolute',
      right: 0,
      bottom: 50,
      width: 248,
      backgroundColor: THEME.bgCardElevated,
      borderWidth: 1.5,
      borderColor: THEME.borderStrong,
      borderRadius: 14,
      padding: 10,
      gap: 8,
      shadowColor: THEME.shadowColor,
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.4,
      shadowRadius: 16,
      elevation: 10,
    },
    popoverMobile: {
      bottom: 44,
      width: 236,
    },
    popoverHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 2,
    },
    popoverTitle: {
      color: THEME.textSecondary,
      fontSize: 12,
      fontWeight: '900',
      letterSpacing: 0.6,
      textTransform: 'uppercase',
    },
    popoverClose: {
      width: 26,
      height: 26,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderSubtle,
    },
    popoverCloseText: {
      color: THEME.textSecondary,
      fontSize: 12,
      fontWeight: '800',
    },
    grid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    chip: {
      width: '48%',
      flexGrow: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 10,
      paddingHorizontal: 8,
      minHeight: 36,
    },
    chipPressed: {
      opacity: 0.78,
      borderColor: THEME.accentEmeraldBorder,
    },
    chipLabel: {
      color: THEME.textPrimary,
      fontSize: 12.5,
      fontWeight: '700',
      flexShrink: 1,
    },
    toggleBtn: {
      borderRadius: 999,
      backgroundColor: THEME.bgCardElevated,
      borderWidth: 1.5,
      borderColor: THEME.borderStrong,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: THEME.shadowColor,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.32,
      shadowRadius: 8,
      elevation: 6,
    },
    toggleBtnOpen: {
      backgroundColor: THEME.accentEmeraldSubtleStrong,
      borderColor: THEME.accentEmerald,
    },
    toggleBtnPressed: {
      opacity: 0.8,
    },
  });
