import { router } from 'expo-router';
import React, { useEffect } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { triggerLightHaptic } from '../../utils/haptics';
import {
  PRIMARY_NAV_TABS,
  type PrimaryNavTab,
  resolvePrimaryNavTransition,
} from '../../utils/primaryNav';
import { createPrimaryRoutePreloader } from '../../utils/primaryRoutePreload';
import { SheepsheadIcon } from './SheepsheadIcon';

export interface PrimaryBottomNavProps {
  activeTab: PrimaryNavTab;
  onActiveTabPress?: () => void;
  topSlot?: React.ReactNode;
  testID?: string;
}

const primaryRoutePreloader = createPrimaryRoutePreloader({
  home: () => import('../../app/index'),
  learn: () => import('../../app/training'),
  history: () => import('../../app/history'),
  settings: () => import('../../app/settings'),
});

let latestNavToken = 0;

function scheduleIdleStep(run: () => void): () => void {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(() => run(), { timeout: 1500 });
    return () => {
      if (typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(id);
      }
    };
  }
  const timer = setTimeout(run, 600);
  return () => clearTimeout(timer);
}

export const PrimaryBottomNav = React.memo(function PrimaryBottomNav({
  activeTab,
  onActiveTabPress,
  topSlot,
  testID = 'primary-bottom-nav',
}: PrimaryBottomNavProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);

  useEffect(() => {
    if (Platform.OS !== 'web') {
      return undefined;
    }
    return primaryRoutePreloader.warmSiblingTabs(activeTab, scheduleIdleStep);
  }, [activeTab]);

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
                void primaryRoutePreloader.preloadTab(tab.id);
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
                    latestNavToken += 1;
                    onActiveTabPress?.();
                    return;
                  }
                  const performTransition = () => {
                    if (transition.action === 'push') {
                      router.push(transition.href, { inTransition: true });
                    } else if (transition.action === 'dismissTo') {
                      router.dismissTo(transition.href, { inTransition: true });
                    } else {
                      router.replace(transition.href, { inTransition: true });
                    }
                  };
                  latestNavToken += 1;
                  const token = latestNavToken;
                  if (Platform.OS === 'web' && !primaryRoutePreloader.isTabLoaded(tab.id)) {
                    void primaryRoutePreloader.preloadTab(tab.id).then(() => {
                      if (token === latestNavToken) {
                        performTransition();
                      }
                    });
                    return;
                  }
                  performTransition();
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
