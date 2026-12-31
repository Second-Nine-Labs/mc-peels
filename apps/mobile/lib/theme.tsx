/**
 * The palette, and the preference that selects it.
 *
 * `usePalette()` keeps its original zero-argument signature deliberately — 19
 * files call it, and making the theme state-driven should not cost 19 diffs.
 *
 * Reading the preference through React state rather than `useColorScheme()`
 * also addresses a class of bug seen on web, where a mounted tab kept the light
 * canvas while the tab bar went dark: `useColorScheme()` subscribes to
 * `matchMedia`, and with `experiments.reactCompiler` on, a memoized subtree can
 * miss that change. Context propagates through the normal render path, so every
 * consumer re-renders together.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useColorScheme } from 'react-native';

export interface Palette {
  /** The page ground behind everything. */
  background: string;
  /** The surface for lists and settings; currently the same as `background`. */
  canvas: string;
  card: string;
  text: string;
  textMuted: string;
  /** Text sitting directly on the (bold) background, not on a card. */
  onBg: string;
  onBgMuted: string;
  border: string;
  tint: string;
  tintSoft: string;
  onTint: string;
  /** Tint darkened until it clears AA as *text* on `tintSoft`. */
  tintInk: string;
  /** Primary action button. */
  primary: string;
  onPrimary: string;
  /** Warm accent, reserved for the big "go" moments. */
  accent: string;
  accentSoft: string;
  onAccent: string;
  /**
   * The accent's legible-on-light counterpart. `accent` is a fill colour; as
   * *text* on a light surface it measures 1.42:1 and disappears. Same trade the
   * review already made for dark-mode fills, applied to light-mode ink.
   */
  accentInk: string;
  danger: string;
  dangerSoft: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  chip: string;
}

// A quiet shell: the kitchens bring the color, so everything around them stays
// neutral, like a gallery wall. Light is warm paper, dark is warm charcoal.
export const lightPalette: Palette = {
  background: '#F4EEE3',
  canvas: '#F4EEE3',
  card: '#FFFCF6',
  text: '#261F19',
  textMuted: '#6F6255',
  onBg: '#261F19',
  onBgMuted: '#6F6255',
  border: '#E0D6C6',
  tint: '#8C4A2F',
  tintSoft: '#F1E1D6',
  onTint: '#FFF8EE',
  tintInk: '#7A3F27',
  primary: '#8C4A2F',
  onPrimary: '#FFF8EE',
  accent: '#8C4A2F',
  accentSoft: '#F1E1D6',
  onAccent: '#FFF8EE',
  accentInk: '#7A3F27',
  danger: '#B93532',
  dangerSoft: '#F8E3DF',
  success: '#2F6B3F',
  successSoft: '#E3EFE0',
  warning: '#8A5A00',
  warningSoft: '#F6E8C8',
  chip: '#EDE5D7',
};

export const darkPalette: Palette = {
  background: '#171310',
  canvas: '#171310',
  card: '#221C18',
  text: '#F3E9DC',
  textMuted: '#A8998A',
  onBg: '#F3E9DC',
  onBgMuted: '#A8998A',
  border: '#3A312B',
  tint: '#D8A24A',
  tintSoft: '#33291B',
  onTint: '#1C150D',
  tintInk: '#D8A24A',
  primary: '#D8A24A',
  onPrimary: '#1C150D',
  accent: '#D8A24A',
  accentSoft: '#33291B',
  onAccent: '#1C150D',
  accentInk: '#D8A24A',
  danger: '#F28B82',
  dangerSoft: '#3A1F1B',
  success: '#8FCB8F',
  successSoft: '#1F2C1C',
  warning: '#E9B44C',
  warningSoft: '#33270F',
  chip: '#2C2521',
};

// ---------------------------------------------------------------------------
// Surfaces

/**
 * Which surface a piece of content is sitting on.
 *
 * `brand` is the page ground; `canvas` is the neutral page; `card` is a
 * raised sheet on either of them.
 */
export type Surface = 'brand' | 'canvas' | 'card';

/**
 * The text triple that belongs to a surface — body, muted, and the emphasis
 * colour a display title tints one word with.
 *
 * Pairing these deliberately, rather than letting call sites pick a background
 * and a colour independently, is the whole point. Review §5 #1 (cream text on a
 * cream card) was not a wrong colour: it was a surface and its text drifting
 * apart, because the two were chosen in different places. Anything that changes
 * its surface should change its text in the same expression.
 */
export function onSurface(p: Palette, surface: Surface) {
  return surface === 'brand'
    ? { text: p.onBg, muted: p.onBgMuted, emphasis: p.accent }
    : { text: p.text, muted: p.textMuted, emphasis: p.accentInk };
}

// ---------------------------------------------------------------------------
// Theme preference

/** What the user chose. 'system' follows the OS and is the default. */
export type ThemeMode = 'system' | 'light' | 'dark';

/** What that choice resolves to right now. */
export type ResolvedScheme = 'light' | 'dark';

const STORAGE_KEY = 'mcpeels.theme-mode';

interface ThemeContextValue {
  mode: ThemeMode;
  setMode: (next: ThemeMode) => void;
  scheme: ResolvedScheme;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function isThemeMode(value: string | null): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

/**
 * Holds the theme preference and persists it.
 *
 * Children are withheld until the stored preference has been read, so a user
 * who chose Light never sees a dark frame first. The gap is one AsyncStorage
 * read; `fallback` covers it if a caller wants a splash rather than nothing.
 */
export function ThemeProvider({
  children,
  fallback = null,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const system = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>('system');
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((stored) => {
        if (cancelled) return;
        if (isThemeMode(stored)) setModeState(stored);
      })
      .catch(() => {
        // A failed read just means the default: follow the system.
      })
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    // Update state first so the UI turns immediately; the write is incidental.
    setModeState(next);
    AsyncStorage.setItem(STORAGE_KEY, next).catch(() => {
      // Preference is lost on restart, but the session still honours it.
    });
  }, []);

  const scheme: ResolvedScheme =
    mode === 'system' ? (system === 'dark' ? 'dark' : 'light') : mode;

  const value = useMemo(() => ({ mode, setMode, scheme }), [mode, setMode, scheme]);

  if (!hydrated) return <>{fallback}</>;
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/**
 * The preference and its setter — for the Household control and anything that
 * needs to drive chrome (status bar, root background) from the same value.
 */
export function useThemeMode(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useThemeMode must be used inside <ThemeProvider>');
  }
  return ctx;
}

/**
 * The active palette. Signature unchanged from the OS-bound version.
 *
 * Falls back to the system scheme when rendered outside the provider, so
 * previews and tests that mount a screen in isolation still get real colors
 * instead of throwing.
 */
export function usePalette(): Palette {
  const ctx = useContext(ThemeContext);
  const system = useColorScheme();
  const scheme = ctx?.scheme ?? (system === 'dark' ? 'dark' : 'light');
  return scheme === 'dark' ? darkPalette : lightPalette;
}
