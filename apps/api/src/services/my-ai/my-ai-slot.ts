import { sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';

/**
 * My AI — one piece of expensive work at a time, per ACCOUNT.
 *
 * ── WHY A LOCK AND NOT A COUNT ──────────────────────────────────────────────
 *
 * Both of My AI's generating flows used to ask "is anything already running?"
 * and then act on the answer. That is a read, and a read cannot stop the
 * request racing it: two taps arriving together both see nothing in flight,
 * both pay, and both start. Under READ COMMITTED a conditional insert would
 * not save it either, because neither transaction can see the other's
 * uncommitted row.
 *
 * So the whole section is serialised per account, and the question is asked
 * again INSIDE it, where the answer is finally true. A duplicate tap is
 * refused BEFORE it reaches the money, which is what makes it cost nothing.
 *
 * ── THE SCOPE IS THE CUSTOMER, NOT THE COMPANION ────────────────────────────
 *
 * Companions share one wallet and one provider bill, so "one at a time" has
 * to mean one per customer. Keyed per companion, somebody with four of them
 * could run four renders at once and be charged four times for a button they
 * tapped once.
 *
 * ── DEADLOCK ────────────────────────────────────────────────────────────────
 *
 * The key is this account and this flow, and it is taken FIRST, before the
 * wallet's own locks. Nothing acquires these in the other order, so there is
 * no cycle to deadlock on. Same idiom as `paid-action-service` and
 * `conversation-opening-service`.
 *
 * Everything `run` does shares the transaction, so a failure anywhere inside
 * it rolls the charge back too: Credits can never stay on hold against work
 * that was never recorded.
 *
 * ── A RETRY IS NOT A DUPLICATE ──────────────────────────────────────────────
 *
 * The lock stops two taps OVERLAPPING. It cannot help once the first request
 * has finished: there is nothing in flight to collide with, and asking for a
 * second photograph of her in the same dress is a legitimate thing to want.
 *
 * That is what `replay` is for. It runs FIRST, under the same lock, and when
 * it finds the work this key already did it is returned as-is -- before the
 * busy check, because a retry arriving while the original is still rendering
 * must be answered with that render, not refused as a collision with itself.
 */
export async function inAccountSlot<T>(
  db: Db,
  input: {
    /** What is being serialised — photographs and companions queue apart. */
    key: 'my-ai-photo' | 'my-ai-companion';
    userId: string;
    /**
     * The work this request's key already did, or null if it is new. Asked
     * before `busy`, so a retry is answered rather than refused.
     */
    replay?: (tx: Db) => Promise<T | null>;
    /** Asked again under the lock. True means somebody else has the slot. */
    busy: (tx: Db) => Promise<boolean>;
    run: (tx: Db) => Promise<T>;
  },
): Promise<{ busy: true } | { busy: false; value: T; replayed: boolean }> {
  return db.transaction(async (outer) => {
    const tx = outer as unknown as Db;
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${input.key}:${input.userId}`}, 0))`,
    );
    if (input.replay) {
      const already = await input.replay(tx);
      if (already !== null) return { busy: false, value: already, replayed: true } as const;
    }
    if (await input.busy(tx)) return { busy: true } as const;
    return { busy: false, value: await input.run(tx), replayed: false } as const;
  });
}
