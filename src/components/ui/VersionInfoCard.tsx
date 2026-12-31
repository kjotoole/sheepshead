import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatVersionLabel } from '../../engine/apiVersion';
import { useAppCompatibility } from '../../state/AppCompatibilityContext';
import type { ThemePalette } from '../../theme/colors';
import { useThemedStyles } from '../../theme/ThemeContext';
import { FONT_FAMILY } from '../../theme/typography';
import { getPrefetchPressProps, pushRoute } from '../../utils/appNavigation';
import { triggerLightHaptic } from '../../utils/haptics';

function formatShortServerLabel(
  status: string,
  version: string | null,
  build: string | null,
): string {
  if (status === 'online' && version) {
    return `Server ${formatVersionLabel({ version, build })}`;
  }
  if (status === 'checking') {
    return 'Server checking…';
  }
  if (status === 'unconfigured') {
    return 'Server local only';
  }
  return 'Server offline';
}

export function VersionInfoCard() {
  const styles = useThemedStyles(createStyles);
  const {
    clientVersion,
    clientBuild,
    clientApiVersion,
    serverVersion,
    serverBuild,
    serverApiVersion,
    serverStatus,
    isCheckingVersion,
    recheckVersion,
  } = useAppCompatibility();

  const clientLabel = formatVersionLabel({
    version: clientVersion,
    build: clientBuild,
    platform: Platform.OS,
    apiVersion: clientApiVersion,
  });

  const serverLabel =
    serverStatus === 'online' && serverVersion
      ? formatVersionLabel({
          version: serverVersion,
          build: serverBuild,
          apiVersion: serverApiVersion,
        })
      : serverStatus === 'checking'
        ? 'Checking…'
        : serverStatus === 'unconfigured'
          ? 'Local only (no server configured)'
          : 'Offline (unreachable)';

  const badgeLabel =
    serverStatus === 'online'
      ? 'Online'
      : serverStatus === 'checking'
        ? 'Checking'
        : serverStatus === 'unconfigured'
          ? 'Local'
          : 'Offline';

  return (
    <View style={styles.card} testID="version-info-card">
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <Text style={styles.cardTitle}>About &amp; Version</Text>
          <View
            style={[
              styles.statusBadge,
              serverStatus === 'online' && styles.statusBadgeOnline,
            ]}
          >
            <View
              style={[
                styles.statusDot,
                serverStatus === 'online' && styles.statusDotOnline,
              ]}
            />
            <Text
              style={[
                styles.statusText,
                serverStatus === 'online' && styles.statusTextOnline,
              ]}
            >
              {badgeLabel}
            </Text>
          </View>
        </View>
        <Pressable
          onPress={() => {
            triggerLightHaptic();
            recheckVersion().catch(() => {});
          }}
          disabled={isCheckingVersion}
          accessibilityRole="button"
          accessibilityLabel="Refresh server version"
          style={({ pressed }) => [
            styles.refreshBtn,
            pressed && styles.pressed,
            isCheckingVersion && styles.refreshBtnDisabled,
          ]}
        >
          <Text style={styles.refreshText}>
            {isCheckingVersion ? 'Checking…' : 'Refresh'}
          </Text>
        </Pressable>
      </View>

      <View style={styles.rowsWrap}>
        <View style={styles.versionRow}>
          <Text style={styles.rowLabel}>Client</Text>
          <Text style={styles.rowValue} testID="client-version-value" selectable>
            {clientLabel}
          </Text>
        </View>
        <View style={styles.versionRow}>
          <Text style={styles.rowLabel}>Server</Text>
          <Text
            style={[
              styles.rowValue,
              serverStatus !== 'online' && styles.rowValueMuted,
            ]}
            testID="server-version-value"
            selectable
          >
            {serverLabel}
          </Text>
        </View>
      </View>
    </View>
  );
}

export function VersionFooter() {
  const styles = useThemedStyles(createStyles);
  const {
    clientVersion,
    clientBuild,
    serverVersion,
    serverBuild,
    serverStatus,
  } = useAppCompatibility();

  const clientShort = `Client ${formatVersionLabel({
    version: clientVersion,
    build: clientBuild,
  })}`;
  const serverShort = formatShortServerLabel(serverStatus, serverVersion, serverBuild);
  const fullText = `${clientShort} · ${serverShort}`;

  return (
    <Pressable
      {...getPrefetchPressProps('/settings?tab=rules')}
      onPress={() => {
        triggerLightHaptic();
        pushRoute('/settings?tab=rules');
      }}
      testID="lobby-version-footer"
      accessibilityRole="button"
      accessibilityLabel={`${fullText}. Open settings for version details`}
      style={({ pressed }) => [styles.footerBtn, pressed && styles.pressed]}
    >
      <Text style={styles.footerText}>{fullText}</Text>
    </Pressable>
  );
}

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  card: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 14,
    padding: 15,
    marginTop: 14,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  cardTitle: {
    color: THEME.textPrimary,
    fontSize: 16,
    fontWeight: '800',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
  },
  statusBadgeOnline: {
    borderColor: THEME.accentEmerald,
    backgroundColor: THEME.accentEmeraldSubtle,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: THEME.textMuted,
  },
  statusDotOnline: {
    backgroundColor: THEME.accentEmeraldText,
  },
  statusText: {
    color: THEME.textMuted,
    fontSize: 11.5,
    fontWeight: '800',
  },
  statusTextOnline: {
    color: THEME.accentEmeraldText,
  },
  refreshBtn: {
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  refreshBtnDisabled: {
    opacity: 0.65,
  },
  refreshText: {
    color: THEME.textPrimary,
    fontSize: 12.5,
    fontWeight: '700',
  },
  rowsWrap: {
    gap: 6,
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  versionRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  rowLabel: {
    color: THEME.textMuted,
    fontSize: 12.5,
    fontWeight: '700',
    minWidth: 52,
  },
  rowValue: {
    color: THEME.textPrimary,
    fontFamily: FONT_FAMILY.mono,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  rowValueMuted: {
    color: THEME.textSecondary,
    fontWeight: '600',
  },
  footerBtn: {
    marginTop: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  footerText: {
    color: THEME.textMuted,
    fontSize: 12.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.78,
  },
});
