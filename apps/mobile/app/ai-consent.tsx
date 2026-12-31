import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { DeleteAccount } from '@/components/DeleteAccount';
import { Button, Card, DisplayTitle, ErrorBanner } from '@/components/ui';
import { openLegal } from '@/lib/legal';
import { useSession } from '@/lib/session';
import { usePalette } from '@/lib/theme';

/**
 * Asks before any personal data reaches a third-party AI (App Store guideline
 * 5.1.2(i)). The auth gate holds a signed-in user here until they agree.
 */
export default function AiConsentScreen() {
  const p = usePalette();
  const { acceptAiConsent, signOut } = useSession();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const agree = async () => {
    setSaving(true);
    setError(null);
    try {
      await acceptAiConsent(); // The auth gate routes onward.
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save that. Try again.');
      setSaving(false);
    }
  };

  const point = (title: string, body: string) => (
    <View style={styles.point}>
      <Text style={[styles.pointTitle, { color: p.text }]}>{title}</Text>
      <Text style={[styles.body, { color: p.textMuted }]}>{body}</Text>
    </View>
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: p.background }]}>
      <ScrollView contentContainerStyle={styles.container}>
        <DisplayTitle text="Before we start" emphasis="start" size={34} />
        <Text style={[styles.intro, { color: p.onBgMuted }]}>
          MC Peels uses outside AI services to do its job. Here is what they receive.
        </Text>
        <Card elevated style={styles.card}>
          {point(
            'Anthropic (Claude)',
            'What you ask for, your household dietary profile (allergens, excluded ingredients, preferred brands and notes), the contents of recipe links you save, and dish names and generated pictures.',
          )}
          {point('Google (Gemini)', 'Dish names and descriptions, to draw artwork.')}
          <Text style={[styles.body, { color: p.textMuted }]}>
            Your email address and password are not sent to either one.
          </Text>
          <Button title="Read the privacy policy" variant="ghost" surface="canvas" onPress={() => openLegal('privacy')} />
          <ErrorBanner message={error} />
          <Button title="I agree" onPress={agree} loading={saving} />
          <Button title="Not now, sign out" variant="secondary" onPress={signOut} disabled={saving} />
        </Card>
        <DeleteAccount />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
    gap: 16,
    maxWidth: 480,
    width: '100%',
    alignSelf: 'center',
  },
  intro: { fontSize: 16, lineHeight: 23 },
  card: { gap: 14, padding: 22 },
  point: { gap: 4 },
  pointTitle: { fontSize: 16, fontWeight: '800' },
  body: { fontSize: 14, lineHeight: 20 },
});
