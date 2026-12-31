/**
 * Runs against a real Postgres when TEST_DATABASE_URL is set (see
 * account.test.ts). Skipped otherwise.
 */
import { describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('usage limits', () => {
  async function setup() {
    Object.assign(process.env, {
      DATABASE_URL: url,
      SUPABASE_URL: 'https://example.supabase.co',
      ANTHROPIC_API_KEY: 'test',
      INSTACART_API_KEY: 'test',
    });
    const { getDb, schema } = await import('../src/db/client.js');
    const usage = await import('../src/core/usage.js');
    await getDb().delete(schema.usageEvents);
    return { db: getDb(), schema, ...usage };
  }

  const refused = { code: 'rate_limited', status: 429 };

  it('stops at the daily cap, even for a burst, without counting refusals', async () => {
    const { db, schema, consumeUsage, USAGE_LIMITS } = await setup();
    const user = crypto.randomUUID();
    const cap = USAGE_LIMITS.kitchen.day;

    const results = await Promise.allSettled(
      Array.from({ length: cap + 4 }, () => consumeUsage(user, 'kitchen')),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(cap);
    expect(await db.select().from(schema.usageEvents)).toHaveLength(cap);
    await expect(consumeUsage(user, 'kitchen')).rejects.toMatchObject(refused);
    // Other people and other kinds are unaffected.
    await consumeUsage(crypto.randomUUID(), 'kitchen');
    await consumeUsage(user, 'cart');
  });

  it('holds the 30-day cap after the day has passed, then frees up', async () => {
    const { db, schema, consumeUsage, USAGE_LIMITS } = await setup();
    const user = crypto.randomUUID();
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
    const seed = (n: number, age: number) =>
      db.insert(schema.usageEvents).values(
        Array.from({ length: n }, () => ({ userId: user, kind: 'kitchen', createdAt: daysAgo(age) })),
      );

    await seed(USAGE_LIMITS.kitchen.month, 3);
    await expect(consumeUsage(user, 'kitchen')).rejects.toThrow(/this month/);
    await db.delete(schema.usageEvents);
    await seed(USAGE_LIMITS.kitchen.month, 31);
    await consumeUsage(user, 'kitchen');
  });

  it('has a backstop across all users', async () => {
    const { db, schema, consumeUsage, USAGE_LIMITS } = await setup();
    await db.insert(schema.usageEvents).values(
      Array.from({ length: USAGE_LIMITS.kitchen.everyoneDay }, () => ({
        userId: crypto.randomUUID(),
        kind: 'kitchen',
      })),
    );
    await expect(consumeUsage(crypto.randomUUID(), 'kitchen')).rejects.toMatchObject(refused);
  });
});
