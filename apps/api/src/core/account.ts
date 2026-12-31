/**
 * Permanent account deletion.
 *
 * A household someone else still belongs to survives: the leaver's membership
 * goes, ownership passes on if needed, and their id is scrubbed from what they
 * added. A household where they were the only member is deleted outright, and
 * every household-scoped table cascades from it.
 *
 * Order matters. Database first, then images, then the sign-in itself. If the
 * last step fails the user can still sign in and try again, and every step is
 * safe to repeat.
 */

import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { removeArt } from '../art/storage.js';
import { deleteAuthUser } from '../auth/admin.js';
import { getDb, schema } from '../db/client.js';
import { env } from '../env.js';
import { internalError } from './errors.js';

/** Stands in for a deleted user on rows their household keeps. */
export const DELETED_USER_ID = '00000000-0000-0000-0000-000000000000';

interface DeletedArt {
  householdIds: string[];
  recipeIds: string[];
}

/** Remove one user's rows in a single transaction. */
export async function deleteUserData(userId: string): Promise<DeletedArt> {
  return getDb().transaction(async (tx) => {
    const art: DeletedArt = { householdIds: [], recipeIds: [] };

    const memberships = await tx
      .select({ householdId: schema.householdMembers.householdId })
      .from(schema.householdMembers)
      .where(eq(schema.householdMembers.userId, userId));

    // Lock in a stable order. The lock also holds off a concurrent join, whose
    // foreign-key check needs the household row.
    const ids = memberships.map((m) => m.householdId).sort();
    if (ids.length > 0) {
      await tx
        .select({ id: schema.households.id })
        .from(schema.households)
        .where(inArray(schema.households.id, ids))
        .orderBy(asc(schema.households.id))
        .for('update');
    }

    for (const householdId of ids) {
      const others = await tx
        .select()
        .from(schema.householdMembers)
        .where(
          and(
            eq(schema.householdMembers.householdId, householdId),
            ne(schema.householdMembers.userId, userId),
          ),
        )
        .orderBy(asc(schema.householdMembers.createdAt));

      if (others.length === 0) {
        const recipes = await tx
          .select({ id: schema.recipes.id })
          .from(schema.recipes)
          .where(eq(schema.recipes.householdId, householdId));
        art.householdIds.push(householdId);
        art.recipeIds.push(...recipes.map((r) => r.id));
        await tx.delete(schema.households).where(eq(schema.households.id, householdId));
      } else if (!others.some((m) => m.role === 'owner')) {
        await tx
          .update(schema.householdMembers)
          .set({ role: 'owner' })
          .where(eq(schema.householdMembers.id, others[0]!.id));
      }
    }

    // Scrub by user id, not by membership, so nothing is missed in a household
    // they are no longer listed in.
    await tx.delete(schema.householdMembers).where(eq(schema.householdMembers.userId, userId));
    await tx.delete(schema.householdInvites).where(eq(schema.householdInvites.createdBy, userId));
    await tx
      .update(schema.households)
      .set({ createdBy: DELETED_USER_ID })
      .where(eq(schema.households.createdBy, userId));
    await tx
      .update(schema.requests)
      .set({ requestedByUserId: DELETED_USER_ID })
      .where(eq(schema.requests.requestedByUserId, userId));
    await tx
      .update(schema.carts)
      .set({ createdByUserId: DELETED_USER_ID })
      .where(eq(schema.carts.createdByUserId, userId));
    await tx
      .update(schema.recipes)
      .set({ addedByUserId: DELETED_USER_ID })
      .where(eq(schema.recipes.addedByUserId, userId));

    // Every credential that acts as this user.
    for (const table of [
      schema.apiTokens,
      schema.oauthCodes,
      schema.oauthAccessTokens,
      schema.oauthRefreshTokens,
      schema.ssoHandoffNonces,
      schema.providerConnections,
      schema.usageEvents,
    ]) {
      await tx.delete(table).where(eq(table.userId, userId));
    }

    return art;
  });
}

export async function deleteAccount(userId: string): Promise<void> {
  // Refuse before touching anything if the last step could never succeed.
  if (!env().SUPABASE_SERVICE_ROLE_KEY) {
    throw internalError('Account deletion is not available right now.');
  }

  const art = await deleteUserData(userId);

  // Generated images are best effort: a storage hiccup must not strand the
  // account half-deleted.
  const removals = [
    ...art.recipeIds.map((id) => removeArt('recipes', `${id}-`)),
    ...art.householdIds.map((id) => removeArt(`heroes/${id}`)),
  ];
  for (const result of await Promise.allSettled(removals)) {
    if (result.status === 'rejected') console.error('Account art cleanup failed:', result.reason);
  }

  await deleteAuthUser(userId);
}
