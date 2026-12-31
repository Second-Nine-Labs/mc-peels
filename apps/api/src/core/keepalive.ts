import { getDb, schema } from '../db/client.js';

/** A few real table reads; "a few requests a day" is what counts as activity. */
export async function pingDatabase(reads = 5): Promise<void> {
  const db = getDb();
  for (let i = 0; i < reads; i++) {
    await db.select({ id: schema.households.id }).from(schema.households).limit(1);
  }
}
