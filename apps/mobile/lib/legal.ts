import * as Linking from 'expo-linking';
import { Platform } from 'react-native';

/** Bump when what we send, or who we send it to, changes: everyone is asked again. */
export const AI_CONSENT_VERSION = 1;

const WEB_ORIGIN = 'https://mc-peels.secondninelabs.com';

export type LegalPage = 'privacy' | 'terms' | 'support';

/** The policy pages are static files on the web app, so native opens them there. */
export function openLegal(page: LegalPage) {
  const origin = Platform.OS === 'web' ? window.location.origin : WEB_ORIGIN;
  void Linking.openURL(`${origin}/${page}`);
}
