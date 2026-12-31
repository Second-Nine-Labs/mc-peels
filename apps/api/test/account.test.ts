/**
 * Runs against a real Postgres when TEST_DATABASE_URL is set (an empty, local,
 * throwaway database with the schema applied). Skipped otherwise.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('account deletion', () => {
  const calls: Array<{ method: string; url: string; body: string }> = [];
  let authStatus = 200;

  beforeEach(() => {
    calls.length = 0;
    authStatus = 200;
    Object.assign(process.env, {
      DATABASE_URL: url,
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
      ANTHROPIC_API_KEY: 'test',
      INSTACART_API_KEY: 'test',
    });
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      const body = typeof init.body === 'string' ? init.body : '';
      calls.push({ method: init.method ?? 'GET', url: input, body });
      if (input.includes('/object/list/')) {
        const { search } = JSON.parse(body) as { search: string };
        return new Response(JSON.stringify([{ name: `${search}1.png` }]));
      }
      return new Response('{}', { status: input.includes('/auth/') ? authStatus : 200 });
    });
  });

  afterAll(() => vi.unstubAllGlobals());

  async function seed() {
    const { getDb, schema } = await import('../src/db/client.js');
    const db = getDb();
    const leaver = crypto.randomUUID();
    const stayer = crypto.randomUUID();
    const house = async (members: Array<[string, 'owner' | 'member']>) => {
      const [h] = await db
        .insert(schema.households)
        .values({ name: 'h', postalCode: '00000', createdBy: leaver })
        .returning();
      for (const [userId, role] of members) {
        await db.insert(schema.householdMembers).values({ householdId: h!.id, userId, role });
      }
      const [request] = await db
        .insert(schema.requests)
        .values({ householdId: h!.id, requestedByUserId: leaver, rawText: 'x', channel: 'app' })
        .returning();
      await db.insert(schema.carts).values({
        householdId: h!.id,
        requestId: request!.id,
        title: 't',
        instacartUrl: 'https://example.com',
        createdByUserId: leaver,
      });
      return h!.id;
    };
    const solo = await house([[leaver, 'owner']]);
    const shared = await house([
      [leaver, 'owner'],
      [stayer, 'member'],
    ]);
    await db.insert(schema.apiTokens).values({ userId: leaver, name: 'n', tokenHash: leaver });
    await db.insert(schema.apiTokens).values({ userId: stayer, name: 'n', tokenHash: stayer });
    return { db, schema, leaver, stayer, solo, shared };
  }

  it('deletes a solo household, keeps a shared one, and scrubs the leaver', async () => {
    const { deleteAccount, DELETED_USER_ID } = await import('../src/core/account.js');
    const { eq } = await import('drizzle-orm');
    const { db, schema, leaver, stayer, solo, shared } = await seed();

    await deleteAccount(leaver);

    const households = await db.select().from(schema.households);
    expect(households.map((h) => h.id)).not.toContain(solo);
    expect(households.find((h) => h.id === shared)?.createdBy).toBe(DELETED_USER_ID);

    const members = await db
      .select()
      .from(schema.householdMembers)
      .where(eq(schema.householdMembers.householdId, shared));
    expect(members.map((m) => [m.userId, m.role])).toEqual([[stayer, 'owner']]);

    const carts = await db.select().from(schema.carts).where(eq(schema.carts.householdId, shared));
    expect(carts[0]?.createdByUserId).toBe(DELETED_USER_ID);

    const tokens = await db.select().from(schema.apiTokens);
    expect(tokens.map((t) => t.userId)).toContain(stayer);
    expect(tokens.map((t) => t.userId)).not.toContain(leaver);

    const removed = calls.filter((c) => c.method === 'DELETE' && c.url.includes('/storage/'));
    expect(removed.map((c) => c.body).join()).toContain(`heroes/${solo}/`);
    expect(removed.map((c) => c.body).join()).not.toContain(shared);
    expect(calls.at(-1)?.url).toBe(`https://example.supabase.co/auth/v1/admin/users/${leaver}`);
  });

  it('can be retried when removing the sign-in fails', async () => {
    const { deleteAccount } = await import('../src/core/account.js');
    const { leaver } = await seed();

    authStatus = 500;
    await expect(deleteAccount(leaver)).rejects.toMatchObject({ status: 502 });

    authStatus = 404;
    await expect(deleteAccount(leaver)).resolves.toBeUndefined();
  });
});
