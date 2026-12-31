/**
 * Generated dish art: generate → judge → cache. One engine, every kitchen.
 *
 * The core (`generateJudgeUpload`) is restaurant-agnostic — it takes a dish
 * descriptor + a style key and returns a cached URL or nothing. Two entry
 * points feed it:
 *   · ensureRecipeArt      — shelf-minted kitchens, keyed by the recipe row,
 *                            remembered in recipes.art_url (kicked at ingest).
 *   · ensureKitchenDishArt — the static trio (Столовая / greenhouse / La
 *                            Milpa), keyed by (kitchenId, dishId), remembered
 *                            by the bucket itself (no table).
 *
 * Every failure path degrades to the app's designed fallback tile — bad art
 * is invisible, never broken.
 */

import { and, eq } from 'drizzle-orm';

import { getHouseholdContext } from '../core/households.js';
import { consumeUsage } from '../core/usage.js';
import { getDb, schema } from '../db/client.js';
import { env } from '../env.js';
import type { GeneratedImage } from './gemini.js';
import { generateDishImage } from './gemini.js';
import type { ArtVerdict } from './judge.js';
import { judgeDishArt, judgeHeroArt } from './judge.js';
import { dishArtPrompt, heroArtPrompt, resolveLock } from './prompts.js';
import { listKitchenArt, uploadArt } from './storage.js';

export type EnsureArtStatus = 'ok' | 'exists' | 'failed' | 'unconfigured';

export interface EnsureArtResult {
  status: EnsureArtStatus;
  artUrl: string | null;
  reasons?: string[];
}

/** Skip the retry when the first attempt ate the clock — the whole
 * invocation lives inside Vercel's 30s budget. */
const RETRY_BUDGET_MS = 16_000;
const MAX_ATTEMPTS = 2;
/** Anything smaller is an API dud, not a dish tile. */
const MIN_IMAGE_BYTES = 10_000;

export function artConfigured(): boolean {
  return Boolean(env().GEMINI_API_KEY && env().SUPABASE_SERVICE_ROLE_KEY);
}

interface Descriptor {
  title: string;
  sub?: string | null;
  description?: string | null;
}

/** The shared engine: prompt → generate → judge → upload, with one reroll.
 * Restaurant-agnostic — the caller supplies the prompt and the judge. Returns
 * 'ok' + url or 'failed' + reasons; callers own the bookkeeping. */
async function runGeneration(
  prompt: string,
  judge: (image: GeneratedImage) => Promise<ArtVerdict>,
  storagePathBase: string,
): Promise<{ status: 'ok' | 'failed'; artUrl: string | null; reasons: string[] }> {
  const started = Date.now();
  const reasons: string[] = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const image = await generateDishImage(prompt);
      if (image.bytes.length < MIN_IMAGE_BYTES) {
        reasons.push(`attempt ${attempt}: image suspiciously small (${image.bytes.length} bytes)`);
      } else {
        const verdict = await judge(image);
        if (verdict.pass) {
          const extension = image.mimeType === 'image/jpeg' ? 'jpg' : 'png';
          // Timestamped path: rerolls mint a fresh CDN URL instead of fighting caches.
          const artUrl = await uploadArt(
            `${storagePathBase}-${Date.now()}.${extension}`,
            image.bytes,
            image.mimeType,
          );
          return { status: 'ok', artUrl, reasons };
        }
        reasons.push(`attempt ${attempt}: ${verdict.reasons.join('; ') || 'judge failed it'}`);
      }
    } catch (error) {
      reasons.push(`attempt ${attempt}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (Date.now() - started > RETRY_BUDGET_MS) break;
  }
  return { status: 'failed', artUrl: null, reasons };
}

/** What a kitchen is rendered in — resolved once, used by prompt and judge. */
interface LookContext {
  mode?: 'light' | 'dark';
  look?: unknown;
}

/** Dish-tile entry point onto the shared engine: the style lock leads. */
function generateJudgeUpload(
  descriptor: Descriptor,
  styleKey: string,
  storagePathBase: string,
  ctx: LookContext = {},
): Promise<{ status: 'ok' | 'failed'; artUrl: string | null; reasons: string[] }> {
  const lock = resolveLock({ styleKey, ...ctx });
  return runGeneration(
    dishArtPrompt({ ...descriptor, styleKey, ...ctx }),
    (image) => judgeDishArt(image, { title: descriptor.title, description: descriptor.description }, lock.style),
    storagePathBase,
  );
}

/**
 * The kitchen's look + palette mode for a (household, cuisine), if it has a
 * generated identity. Absent for the static trio and for any cuisine minted
 * before looks existed — both correctly fall through to the house lock.
 */
async function lookContextFor(householdId: string, cuisine: string): Promise<LookContext> {
  const rows = await getDb()
    .select({
      palette: schema.kitchenIdentities.palette,
      look: schema.kitchenIdentities.look,
    })
    .from(schema.kitchenIdentities)
    .where(
      and(
        eq(schema.kitchenIdentities.householdId, householdId),
        eq(schema.kitchenIdentities.cuisine, cuisine),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return {};
  return { mode: row.palette?.mode, look: row.look ?? undefined };
}

// ---------------------------------------------------------------------------
// Shelf-minted kitchens — keyed by the recipe row.

export async function ensureRecipeArt(
  recipeId: string,
  opts: { chargeTo: string; force?: boolean },
): Promise<EnsureArtResult> {
  const rows = await getDb()
    .select()
    .from(schema.recipes)
    .where(eq(schema.recipes.id, recipeId))
    .limit(1);
  const recipe = rows[0];
  if (!recipe) return { status: 'failed', artUrl: null, reasons: ['recipe not found'] };
  if (recipe.artUrl && !opts.force) return { status: 'exists', artUrl: recipe.artUrl };
  if (!artConfigured()) return { status: 'unconfigured', artUrl: recipe.artUrl ?? null };

  await consumeUsage(opts.chargeTo, 'image');
  await setRecipeArt(recipeId, { artStatus: 'pending' });

  // Tiles read the kitchen's own look for the same reason the hero does: a
  // household whose kitchen minted an illustrated look would otherwise get an
  // illustrated backdrop behind default-photography tiles — the mismatch this
  // phase removed, reappearing one level down. One extra read on a path that
  // is already calling two model APIs.
  const ctx = await lookContextFor(recipe.householdId, recipe.cuisine);

  const result = await generateJudgeUpload(
    { title: recipe.title, sub: recipe.sub, description: recipe.description },
    recipe.cuisine,
    `recipes/${recipeId}`,
    ctx,
  );

  if (result.status === 'ok' && result.artUrl) {
    await setRecipeArt(recipeId, { artUrl: result.artUrl, artStatus: 'ok' });
    return { status: 'ok', artUrl: result.artUrl };
  }
  // Server-side detail stays server-side; the client only ever sees 'failed'.
  console.error(`Dish art failed for recipe ${recipeId}:`, result.reasons);
  await setRecipeArt(recipeId, { artStatus: 'failed' });
  return { status: 'failed', artUrl: null, reasons: result.reasons };
}

/** Membership-checked variant for the HTTP surface (mirrors deleteRecipe:
 * throws forbidden for non-members, null for unknown recipes). */
export async function ensureRecipeArtForUser(
  userId: string,
  recipeId: string,
  opts: { force?: boolean } = {},
): Promise<EnsureArtResult | null> {
  const rows = await getDb()
    .select()
    .from(schema.recipes)
    .where(eq(schema.recipes.id, recipeId))
    .limit(1);
  const recipe = rows[0];
  if (!recipe) return null;
  await getHouseholdContext(userId, recipe.householdId);
  return ensureRecipeArt(recipeId, { ...opts, chargeTo: userId });
}

async function setRecipeArt(
  recipeId: string,
  values: { artUrl?: string; artStatus: string },
): Promise<void> {
  await getDb()
    .update(schema.recipes)
    .set({ ...values, artUpdatedAt: new Date() })
    .where(eq(schema.recipes.id, recipeId));
}

// ---------------------------------------------------------------------------
// The static trio — keyed by (kitchenId, dishId); the bucket is the record.

/** Slugs only — these land in a storage path, so keep them traversal-safe. */
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

export function isArtSlug(value: string): boolean {
  return SLUG.test(value) && value.length <= 80;
}

/** Cached art for one kitchen: `{ dishId: url }`. Empty (never throws) when
 * art isn't configured, so the GET route always degrades cleanly. */
export async function kitchenArtMap(kitchenId: string): Promise<Record<string, string>> {
  if (!artConfigured()) return {};
  return listKitchenArt(kitchenId);
}

/**
 * Ensure art for one static-trio dish. The client supplies the descriptor
 * (the server has no static menu). Idempotent: skips generation when a tile
 * already exists unless `force` (the reroll).
 */
export async function ensureKitchenDishArt(
  kitchenId: string,
  dishId: string,
  descriptor: Descriptor,
  opts: { chargeTo: string; force?: boolean },
): Promise<EnsureArtResult> {
  if (!artConfigured()) return { status: 'unconfigured', artUrl: null };

  if (!opts.force) {
    const existing = (await listKitchenArt(kitchenId))[dishId];
    if (existing) return { status: 'exists', artUrl: existing };
  }

  await consumeUsage(opts.chargeTo, 'image');
  const result = await generateJudgeUpload(descriptor, kitchenId, `kitchens/${kitchenId}/${dishId}`);
  if (result.status === 'ok' && result.artUrl) {
    return { status: 'ok', artUrl: result.artUrl };
  }
  console.error(`Dish art failed for ${kitchenId}/${dishId}:`, result.reasons);
  return { status: 'failed', artUrl: null, reasons: result.reasons };
}

// ---------------------------------------------------------------------------
// Generated kitchens (Stage 3) — the atmospheric hero backdrop for a minted
// kitchen's identity. Keyed by (household, cuisine); the URL rides on the
// kitchen_identities row, so the client picks it up on the next fetch.

/** "sichuan-chongqing" → "Sichuan Chongqing" — a readable label for the prompt. */
function humanizeCuisine(cuisine: string): string {
  return cuisine
    .split('-')
    .map((word) => (word ? word[0]!.toUpperCase() + word.slice(1) : word))
    .join(' ');
}

async function setHero(
  householdId: string,
  cuisine: string,
  values: { heroUrl?: string; heroStatus: string },
): Promise<void> {
  await getDb()
    .update(schema.kitchenIdentities)
    .set({ ...values, heroUpdatedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(schema.kitchenIdentities.householdId, householdId),
        eq(schema.kitchenIdentities.cuisine, cuisine),
      ),
    );
}

/**
 * Ensure the hero backdrop for one generated kitchen. Reads the identity row
 * for its palette mode (light/dark medium) and tagline (mood), generates an
 * establishing shot, and writes the URL back. Idempotent: skips generation
 * when a hero already exists unless `force`.
 */
export async function ensureKitchenHero(
  householdId: string,
  cuisine: string,
  opts: { chargeTo: string; force?: boolean },
): Promise<EnsureArtResult> {
  if (!artConfigured()) return { status: 'unconfigured', artUrl: null };

  const rows = await getDb()
    .select()
    .from(schema.kitchenIdentities)
    .where(
      and(
        eq(schema.kitchenIdentities.householdId, householdId),
        eq(schema.kitchenIdentities.cuisine, cuisine),
      ),
    )
    .limit(1);
  const identity = rows[0];
  if (!identity) return { status: 'failed', artUrl: null, reasons: ['kitchen identity not found'] };
  if (identity.heroUrl && !opts.force) return { status: 'exists', artUrl: identity.heroUrl };

  await consumeUsage(opts.chargeTo, 'image');
  await setHero(householdId, cuisine, { heroStatus: 'pending' });

  const label = humanizeCuisine(cuisine);
  const mode = identity.palette.mode;
  // One lock feeds the prompt AND the judge, so the hero is generated in the
  // same medium the menu tiles use and graded against that medium — not
  // against an assumed photographic brief.
  const lock = resolveLock({ styleKey: cuisine, mode, look: identity.look });
  const result = await runGeneration(
    heroArtPrompt({
      cuisineLabel: label,
      styleKey: cuisine,
      mode,
      look: identity.look,
      mood: identity.tagline,
    }),
    (image) => judgeHeroArt(image, label, lock),
    `heroes/${householdId}/${cuisine}`,
  );

  if (result.status === 'ok' && result.artUrl) {
    await setHero(householdId, cuisine, { heroUrl: result.artUrl, heroStatus: 'ok' });
    return { status: 'ok', artUrl: result.artUrl };
  }
  console.error(`Kitchen hero failed for ${householdId}/${cuisine}:`, result.reasons);
  await setHero(householdId, cuisine, { heroStatus: 'failed' });
  return { status: 'failed', artUrl: null, reasons: result.reasons };
}
