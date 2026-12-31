import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { Button, Card, ErrorBanner } from '@/components/ui';
import { getErrorMessage } from '@/lib/api';
import { useSession } from '@/lib/session';
import { usePalette } from '@/lib/theme';

/**
 * Permanent account deletion, confirmed inline (Alert.alert does nothing on
 * web). Reachable with or without a household, since an account exists either
 * way.
 */
export function DeleteAccount({ surface }: { surface?: 'brand' | 'canvas' }) {
  const p = usePalette();
  const { deleteAccount } = useSession();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!confirming) {
    return <Button title="Delete account" variant="ghost" surface={surface} onPress={() => setConfirming(true)} />;
  }

  const confirm = async () => {
    setDeleting(true);
    setError(null);
    try {
      await deleteAccount(); // The auth gate routes to sign-in.
    } catch (err) {
      setError(getErrorMessage(err));
      setDeleting(false);
    }
  };

  return (
    <Card style={styles.card}>
      <Text style={[styles.title, { color: p.text }]}>Delete your account?</Text>
      <Text style={[styles.body, { color: p.textMuted }]}>
        This permanently removes your sign-in, access tokens and linked store accounts. A household
        with no one else in it is deleted with its carts, saved recipes and dietary profile. A shared
        household stays for the others. This cannot be undone.
      </Text>
      <ErrorBanner message={error} />
      <Button title="Delete permanently" variant="danger" onPress={confirm} loading={deleting} />
      <Button title="Keep my account" variant="secondary" onPress={() => setConfirming(false)} disabled={deleting} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10 },
  title: { fontSize: 17, fontWeight: '800' },
  body: { fontSize: 14, lineHeight: 20 },
});
