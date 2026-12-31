import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import {
  type AppRouteChunkKey,
  cancelPendingNavigation,
  dismissToRoute,
  prefetchRoute,
  pushRoute,
  replaceRoute,
  useWarmRoutes,
} from '../../utils/appNavigation';
import { triggerLightHaptic } from '../../utils/haptics';
import {
  PRIMARY_NAV_TABS,
  type PrimaryNavTab,
  resolvePrimaryNavTransition,
} from '../../utils/primaryNav';
import { SheepsheadIcon } from './SheepsheadIcon';

export interface PrimaryBottomNavProps {
  activeTab: PrimaryNavTab;
  onActiveTabPress?: () => void;
  topSlot?: React.ReactNode;
  testID?: string;
}

const PRIMARY_TAB_TO_CHUNK: Record<PrimaryNavTab, AppRouteChunkKey> = {
  home: 'home',
  learn: 'training',
  history: 'history',
  settings: 'settings',
};

export const PrimaryBottomNav = React.memo(function PrimaryBottomNav({
  activeTab,
  onActiveTabPress,
  topSlot,
  testID = 'primary-bottom-nav',
}: PrimaryBottomNavProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);

  const activeChunk = PRIMARY_TAB_TO_CHUNK[activeTab];
  const siblingChunks = PRIMARY_NAV_TABS.filter((entry) => entry.id !== activeTab).map(
    (entry) => PRIMARY_TAB_TO_CHUNK[entry.id],
  );
  useWarmRoutes([activeChunk], siblingChunks);

  return (
    <View style={styles.bottomDock}>
      <View style={styles.bottomDockInner}>
        {topSlot}
        <View
          role="navigation"
          aria-label="Primary navigation"
          accessibilityLabel="Primary navigation"
          testID={testID}
          style={styles.bottomNavBar}
        >
          {PRIMARY_NAV_TABS.map((tab) => {
            const isActive = tab.id === activeTab;
            const preloadTarget = () => {
              if (Platform.OS === 'web' && !isActive) {
                prefetchRoute(tab.route);
              }
            };
            return (
              <Pressable
                key={tab.id}
                testID={`bottom-nav-tab-${tab.id}`}
                onPressIn={preloadTarget}
                onHoverIn={Platform.OS === 'web' ? preloadTarget : undefined}
                onPress={() => {
                  triggerLightHaptic();
                  const transition = resolvePrimaryNavTransition(activeTab, tab.id);
                  if (transition.action === 'stay') {
                    cancelPendingNavigation();
                    onActiveTabPress?.();
                    return;
                  }
                  if (transition.action === 'push') {
                    pushRoute(transition.href);
                  } else if (transition.action === 'dismissTo') {
                    dismissToRoute(transition.href);
                  } else {
                    replaceRoute(transition.href);
                  }
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: isActive }}
                aria-current={isActive ? 'page' : undefined}
                accessibilityLabel={tab.label}
                style={({ pressed }) => [styles.bottomNavTab, pressed && styles.tabPressed]}
              >
                <SheepsheadIcon
                  name={tab.icon}
                  size={20}
                  color={isActive ? THEME.accentEmeraldText : THEME.textSecondary}
                  decorative
                />
                <Text
                  style={[styles.bottomNavLabel, isActive && styles.bottomNavLabelActive]}
                  numberOfLines={1}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
});

const createStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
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
    tabPressed: {
      opacity: 0.88,
      transform: [{ scale: 0.99 }],
    },
  });
