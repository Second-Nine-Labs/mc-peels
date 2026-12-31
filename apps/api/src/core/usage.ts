/**
 * Caps on the actions that cost AI money, so no account can run up the bill.
 *
 * Each attempt is counted before the model is called, because a failed
 * generation still costs money. Three windows: per person per day, per person
 * per 30 days, and everyone together per day (the backstop against many
 * throwaway accounts).
 */

import { and, eq, gte, sql } from 'drizzle-orm';
import { getDb, schema } from '../db/client.js';
import { rateLimited } from './errors.js';

export type UsageKind = 'recipe' | 'cart' | 'image' | 'kitchen';

interface Limit {
  day: number;
  month: number;
  everyoneDay: number;
  /** "You've reached today's limit for <noun>." */
  noun: string;
}

export const USAGE_LIMITS: Record<UsageKind, Limit> = {
  recipe: { day: 20, month: 100, everyoneDay: 300, noun: 'saving recipes' },
  cart: { day: 30, month: 200, everyoneDay: 600, noun: 'building carts' },
  image: { day: 30, month: 150, everyoneDay: 400, noun: 'new pictures' },
  kitchen: { day: 5, month: 20, everyoneDay: 60, noun: 'new kitchens' },
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Count one action against the caps, or throw 429 without counting it. */
export async function consumeUsage(userId: string, kind: UsageKind): Promise<void> {
  const limit = USAGE_LIMITS[kind];
  const events = schema.usageEvents;
  const dayAgo = new Date(Date.now() - DAY_MS);
  const monthAgo = new Date(Date.now() - 30 * DAY_MS);

  await getDb().transaction(async (tx) => {
    // Serialize one person's requests so a burst cannot slip past the count.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${userId}:${kind}`}))`);

    const [mine] = await tx
      .select({
        day: sql<number>`count(*) filter (where ${events.createdAt} >= ${dayAgo.toISOString()})::int`,
        month: sql<number>`count(*)::int`,
      })
      .from(events)
      .where(and(eq(events.userId, userId), eq(events.kind, kind), gte(events.createdAt, monthAgo)));

    if ((mine?.month ?? 0) >= limit.month) {
      throw rateLimited(`You've reached this month's limit for ${limit.noun}.`);
    }
    if ((mine?.day ?? 0) >= limit.day) {
      throw rateLimited(`You've reached today's limit for ${limit.noun}. Try again tomorrow.`);
    }

    const [all] = await tx
      .select({ day: sql<number>`count(*)::int` })
      .from(events)
      .where(and(eq(events.kind, kind), gte(events.createdAt, dayAgo)));
    if ((all?.day ?? 0) >= limit.everyoneDay) {
      console.error(`Global daily cap reached for ${kind}`);
      throw rateLimited('MC Peels is very busy today. Please try again tomorrow.');
    }

    await tx.insert(events).values({ userId, kind });
  });
}
