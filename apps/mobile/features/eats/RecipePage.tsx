/**
 * One dish, full screen, in its kitchen's colors: the picture large enough to
 * cook against, ingredients, method, the way back to whoever made it, and one
 * button to shop.
 */

import { useEffect } from 'react';
import { BackHandler, Image, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { artFor } from './art';
import type { KitchenCostume } from './costume';
import { formatIngredient, formatMinutes } from './recipe-format';
import type { Dish } from './types';

interface RecipePageProps {
  costume: KitchenCostume;
  dish: Dish;
  inPlan: boolean;
  /** Dishes the shop button will buy: this one plus anything already planned. */
  shopCount: number;
  building: boolean;
  error: string | null;
  onShop: () => void;
  onToggle: () => void;
  onClose: () => void;
}

const SERIF = 'Georgia';

export function RecipePage({
  costume,
  dish,
  inPlan,
  shopCount,
  building,
  error,
  onShop,
  onToggle,
  onClose,
}: RecipePageProps) {
  const { restaurant, tokens: t, voice } = costume;
  const art = artFor(restaurant, dish);
  const sourceUrl = dish.sourceUrl && /^https?:\/\//i.test(dish.sourceUrl) ? dish.sourceUrl : null;
  const isVideo = sourceUrl ? /tiktok|instagram|youtu/i.test(sourceUrl) : false;
  const sourceLabel = dish.creator
    ? isVideo
      ? `Watch ${dish.creator} make it`
      : `See the original by ${dish.creator}`
    : isVideo
      ? 'Watch the original video'
      : 'See the original recipe';

  // Android's back button closes the recipe before it leaves the kitchen.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose]);

  return (
    <SafeAreaView
      style={[styles.safe, { backgroundColor: t.paper }]}
      edges={['top', 'bottom']}
      accessibilityViewIsModal
    >
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.column}>
          {art ? <Image source={art} resizeMode="cover" style={styles.picture} /> : null}
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            style={[styles.back, art ? styles.backOnPicture : { borderColor: t.inkSoft }]}
          >
            <Text style={[styles.backText, { color: art ? '#FFFFFF' : t.ink }]}>{voice.back}</Text>
          </Pressable>

          <View style={styles.body}>
            <Text accessibilityRole="header" style={[styles.title, { color: t.ink }]}>
              {dish.name}
            </Text>
            {dish.sub ? <Text style={[styles.sub, { color: t.inkSoft }]}>{dish.sub}</Text> : null}
            <Text style={[styles.meta, { color: t.inkSoft }]}>
              {formatMinutes(dish.minutes)} · serves {dish.serves}
            </Text>
            <Text style={[styles.description, { color: t.ink }]}>{dish.description}</Text>

            {sourceUrl ? (
              <Pressable
                accessibilityRole="link"
                onPress={() => void Linking.openURL(sourceUrl).catch(() => {})}
                hitSlop={8}
              >
                <Text style={[styles.source, { color: t.accent }]}>{sourceLabel} ›</Text>
              </Pressable>
            ) : dish.note ? (
              <Text style={[styles.note, { color: t.ink }]}>“{dish.note}”</Text>
            ) : null}

            {dish.reconstructed ? (
              <Text style={[styles.footnote, { color: t.inkSoft }]}>
                The post didn&rsquo;t spell out the whole recipe, so parts were worked out. Check it
                before you cook.
              </Text>
            ) : null}

            <Text accessibilityRole="header" style={[styles.heading, { color: t.ink }]}>
              Ingredients
            </Text>
            {dish.ingredients.map((ingredient, index) => (
              <View key={`${ingredient.name}-${index}`} style={[styles.row, { borderBottomColor: t.card }]}>
                <Text style={[styles.line, { color: t.ink }]}>{formatIngredient(ingredient)}</Text>
              </View>
            ))}

            {dish.steps?.length ? (
              <>
                <Text accessibilityRole="header" style={[styles.heading, { color: t.ink }]}>
                  Method
                </Text>
                {dish.steps.map((step, index) => (
                  <View key={index} style={[styles.row, { borderBottomColor: t.card }]}>
                    <Text style={[styles.stepNumber, { color: t.accent }]}>{index + 1}</Text>
                    <Text style={[styles.line, { color: t.ink }]}>{step}</Text>
                  </View>
                ))}
              </>
            ) : null}

            <Text style={[styles.footnote, { color: t.inkSoft }]}>{voice.footnote}</Text>
          </View>
        </View>
      </ScrollView>

      {/* On paper, not the order ground: in some looks accent and order match. */}
      <View style={[styles.shopBar, { backgroundColor: t.paper, borderTopColor: t.card }]}>
        <View style={styles.shopInner}>
          {error ? (
            <Text style={[styles.error, { color: t.onAccent, backgroundColor: t.accent }]}>{error}</Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={onShop}
            disabled={building}
            style={({ pressed }) => [
              styles.shop,
              { backgroundColor: t.accent, opacity: pressed || building ? 0.85 : 1 },
            ]}
          >
            <Text style={[styles.shopText, { color: t.onAccent }]}>
              {building
                ? voice.launching
                : shopCount > 1
                  ? `Shop ${shopCount} dishes`
                  : 'Shop the ingredients'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: inPlan }}
            onPress={onToggle}
            hitSlop={8}
          >
            <Text style={[styles.plan, { color: t.ink }]}>{inPlan ? voice.remove : voice.add}</Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { paddingBottom: 28 },
  column: { width: '100%', maxWidth: 660, alignSelf: 'center' },
  picture: { width: '100%', aspectRatio: 1 },
  back: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginLeft: 16,
    marginTop: 12,
  },
  backOnPicture: {
    position: 'absolute',
    top: 0,
    left: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    borderColor: 'transparent',
  },
  backText: { fontSize: 13, fontWeight: '700' },
  body: { paddingHorizontal: 20, paddingTop: 18 },
  title: { fontFamily: SERIF, fontSize: 30, lineHeight: 36 },
  // Right-to-left names stay under the English title instead of drifting away.
  sub: { fontSize: 16, marginTop: 4, textAlign: 'left' },
  meta: { fontSize: 14, marginTop: 8 },
  description: { fontSize: 15, lineHeight: 22, marginTop: 12 },
  source: { fontSize: 15, fontWeight: '700', marginTop: 14 },
  note: { fontFamily: SERIF, fontStyle: 'italic', fontSize: 15, lineHeight: 21, marginTop: 14 },
  heading: { fontFamily: SERIF, fontSize: 21, marginTop: 28, marginBottom: 6 },
  row: { flexDirection: 'row', gap: 14, paddingVertical: 10, borderBottomWidth: 1 },
  stepNumber: { fontFamily: SERIF, fontSize: 20, minWidth: 22 },
  line: { flex: 1, fontSize: 15, lineHeight: 22 },
  footnote: { fontSize: 12, lineHeight: 17, marginTop: 22 },
  shopBar: { paddingHorizontal: 20, paddingVertical: 12, borderTopWidth: 1 },
  shopInner: { width: '100%', maxWidth: 620, alignSelf: 'center', gap: 10, alignItems: 'center' },
  shop: { alignSelf: 'stretch', borderRadius: 16, minHeight: 52, alignItems: 'center', justifyContent: 'center' },
  shopText: { fontSize: 16, fontWeight: '800' },
  plan: { fontSize: 13, fontWeight: '700' },
  error: { alignSelf: 'stretch', padding: 10, borderRadius: 8, fontSize: 13, fontWeight: '600' },
});
