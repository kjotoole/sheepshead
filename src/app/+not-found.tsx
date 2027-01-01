import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChessButton } from '../components/ui/ChessButton';
import { Heading } from '../components/ui/Heading';
import { SheepsheadIcon } from '../components/ui/SheepsheadIcon';
import type { ThemePalette } from '../theme/colors';
import { useThemedStyles } from '../theme/ThemeContext';
import { replaceRoute } from '../utils/appNavigation';
import { usePageTitle } from '../utils/usePageTitle';

export default function NotFoundScreen() {
  usePageTitle('Page Not Found | The Sheepshead Fold');
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const canGoBack = router.canGoBack();

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View role="main" style={styles.card}>
        <View style={styles.iconBadge}>
          <SheepsheadIcon name="deck" size={28} tone="gold" decorative />
        </View>
        <Text style={styles.kicker}>PAGE NOT FOUND</Text>
        <Heading level={1} style={styles.title}>
          We couldn&apos;t find that page
        </Heading>
        <Text style={styles.body}>
          The link may be outdated or no longer available. Your saved match and settings are safe.
        </Text>
        <View style={styles.actions}>
          <ChessButton
            title="Back to Lobby"
            variant="primary"
            size="md"
            onPress={() => replaceRoute('/')}
          />
          {canGoBack ? (
            <ChessButton
              title="Go Back"
              variant="secondary"
              size="md"
              onPress={() => router.back()}
            />
          ) : null}
        </View>
      </View>
    </SafeAreaView>
  );
}

const createStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
    safe: {
      flex: 1,
      backgroundColor: THEME.bgDeep,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 20,
    },
    card: {
      width: '100%',
      maxWidth: 420,
      backgroundColor: THEME.bgCard,
      borderWidth: 1.5,
      borderColor: THEME.borderStrong,
      borderRadius: 16,
      padding: 24,
      alignItems: 'center',
      gap: 12,
    },
    iconBadge: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: THEME.bgCardElevated,
      borderWidth: 1,
      borderColor: THEME.borderDefault,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 2,
    },
    kicker: {
      color: THEME.gold,
      fontSize: 11,
      fontWeight: '900',
      letterSpacing: 1.0,
    },
    title: {
      color: THEME.textPrimary,
      fontSize: 20,
      fontWeight: '900',
      textAlign: 'center',
    },
    body: {
      color: THEME.textSecondary,
      fontSize: 13.5,
      lineHeight: 20,
      textAlign: 'center',
    },
    actions: {
      width: '100%',
      gap: 9,
      marginTop: 6,
    },
  });
