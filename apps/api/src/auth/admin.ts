/** Supabase Auth admin calls — service-role key, server-side only. */

import { upstreamError } from '../core/errors.js';
import { env } from '../env.js';

/** Delete the sign-in itself. A user who is already gone counts as success. */
export async function deleteAuthUser(userId: string): Promise<void> {
  const key = env().SUPABASE_SERVICE_ROLE_KEY!;
  const base = env().SUPABASE_URL.replace(/\/$/, '');
  const response = await fetch(`${base}/auth/v1/admin/users/${userId}`, {
    method: 'DELETE',
    headers: { apikey: key, authorization: `Bearer ${key}` },
  });
  if (!response.ok && response.status !== 404) {
    console.error('Auth user delete failed:', response.status);
    throw upstreamError('We could not finish deleting your account. Please try again.');
  }
}
